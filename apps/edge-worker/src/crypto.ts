const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export class EdgeCryptoService {
  private aesCryptoKeyPromise: Promise<CryptoKey> | null = null;
  private aesHmacKeyPromise: Promise<CryptoKey> | null = null;
  private sessionHmacKeyPromise: Promise<CryptoKey> | null = null;

  constructor(
    private readonly encryptionKey: string,
    private readonly sessionSecret: string
  ) {}

  private async deriveRawAesBytes(): Promise<ArrayBuffer> {
    return crypto.subtle.digest('SHA-256', encoder.encode(this.encryptionKey));
  }

  private async getAesGcmKey(): Promise<CryptoKey> {
    if (!this.aesCryptoKeyPromise) {
      this.aesCryptoKeyPromise = (async () => {
        const raw = await this.deriveRawAesBytes();
        return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
      })();
    }
    return this.aesCryptoKeyPromise;
  }

  private async getAesHmacKey(): Promise<CryptoKey> {
    if (!this.aesHmacKeyPromise) {
      this.aesHmacKeyPromise = (async () => {
        const raw = await this.deriveRawAesBytes();
        return crypto.subtle.importKey(
          'raw',
          raw,
          { name: 'HMAC', hash: 'SHA-256' },
          false,
          ['sign']
        );
      })();
    }
    return this.aesHmacKeyPromise;
  }

  private async getSessionHmacKey(): Promise<CryptoKey> {
    if (!this.sessionHmacKeyPromise) {
      this.sessionHmacKeyPromise = crypto.subtle.importKey(
        'raw',
        encoder.encode(this.sessionSecret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
    }
    return this.sessionHmacKeyPromise;
  }

  /**
   * Produces `v1:<iv_b64>:<authTag_b64>:<ciphertext_b64>` — 100% binary-compatible
   * with Node.js `CryptoService` in `apps/api/src/common/crypto.service.ts`.
   */
  async encrypt(plaintext: string): Promise<string> {
    const key = await this.getAesGcmKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const combinedBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, tagLength: 128 },
      key,
      encoder.encode(plaintext)
    );
    const combined = new Uint8Array(combinedBuf);
    const encrypted = combined.subarray(0, combined.length - 16);
    const authTag = combined.subarray(combined.length - 16);
    return `v1:${bytesToBase64(iv)}:${bytesToBase64(authTag)}:${bytesToBase64(encrypted)}`;
  }

  async decrypt(ciphertext: string): Promise<string> {
    const parts = ciphertext.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      throw new Error('INVALID_CIPHERTEXT_FORMAT');
    }
    const iv = base64ToBytes(parts[1]);
    const authTag = base64ToBytes(parts[2]);
    const data = base64ToBytes(parts[3]);
    if (iv.length !== 12 || authTag.length !== 16) {
      throw new Error('INVALID_CIPHERTEXT_FORMAT');
    }
    const combined = new Uint8Array(data.length + authTag.length);
    combined.set(data, 0);
    combined.set(authTag, data.length);

    const key = await this.getAesGcmKey();
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), tagLength: 128 },
      key,
      toArrayBuffer(combined)
    );
    return decoder.decode(plainBuf);
  }

  async credentialFingerprint(
    host: string,
    port: number,
    username: string,
    password: string
  ): Promise<string> {
    const key = await this.getAesHmacKey();
    const sig = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(`${host.toLowerCase()}|${port}|${username}|${password}`)
    );
    return bytesToHex(new Uint8Array(sig));
  }

  async hashToken(rawToken: string): Promise<string> {
    const key = await this.getSessionHmacKey();
    const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(rawToken));
    return bytesToHex(new Uint8Array(sig));
  }

  randomToken(bytes = 32): string {
    const arr = crypto.getRandomValues(new Uint8Array(bytes));
    return bytesToBase64Url(arr);
  }

  async pkceChallenge(verifier: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
    return bytesToBase64Url(new Uint8Array(digest));
  }

  timingSafeEqual(a: string, b: string): boolean {
    const bufA = encoder.encode(a);
    const bufB = encoder.encode(b);
    if (bufA.length !== bufB.length) return false;
    let diff = 0;
    for (let i = 0; i < bufA.length; i++) {
      diff |= bufA[i] ^ bufB[i];
    }
    return diff === 0;
  }

  generateTotpSecret(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    return this.base32Encode(bytes);
  }

  buildTotpUri(secret: string, email: string, issuer = 'BuyProxy Admin'): string {
    const label = encodeURIComponent(`${issuer}:${email}`);
    const issuerParam = encodeURIComponent(issuer);
    return `otpauth://totp/${label}?secret=${secret}&issuer=${issuerParam}&algorithm=SHA1&digits=6&period=30`;
  }

  async generateTotpCode(secret: string, timestampMs = Date.now(), stepSeconds = 30): Promise<string> {
    const keyBytes = this.base32Decode(secret);
    const counter = Math.floor(timestampMs / 1000 / stepSeconds);
    const counterBuf = new ArrayBuffer(8);
    const view = new DataView(counterBuf);
    view.setBigUint64(0, BigInt(counter), false);

    const key = await crypto.subtle.importKey(
      'raw',
      toArrayBuffer(keyBytes),
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign']
    );
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBuf));
    const offset = sig[sig.length - 1] & 0x0f;
    const codeInt =
      ((sig[offset] & 0x7f) << 24) |
      ((sig[offset + 1] & 0xff) << 16) |
      ((sig[offset + 2] & 0xff) << 8) |
      (sig[offset + 3] & 0xff);
    return String(codeInt % 1_000_000).padStart(6, '0');
  }

  async verifyTotpCode(secret: string, code: string, window = 1, timestampMs = Date.now()): Promise<boolean> {
    const normalized = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(normalized)) return false;
    for (let drift = -window; drift <= window; drift++) {
      const expected = await this.generateTotpCode(secret, timestampMs + drift * 30_000);
      if (this.timingSafeEqual(expected, normalized)) {
        return true;
      }
    }
    return false;
  }

  private base32Encode(buf: Uint8Array): string {
    let bits = 0;
    let value = 0;
    let output = '';
    for (const byte of buf) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) {
      output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }
    return output;
  }

  private base32Decode(input: string): Uint8Array {
    const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];
    for (const ch of clean) {
      const idx = BASE32_ALPHABET.indexOf(ch);
      if (idx === -1) continue;
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        bytes.push((value >>> (bits - 8)) & 255);
        bits -= 8;
      }
    }
    return new Uint8Array(bytes);
  }
}
