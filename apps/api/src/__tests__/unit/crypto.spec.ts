import { describe, expect, it } from 'vitest';
import { CryptoService } from '../../common/crypto.service';

describe('CryptoService (unit)', () => {
  const crypto = new CryptoService();

  it('encrypts and decrypts proxy credentials with AES-256-GCM and detects tampering', () => {
    const secret = 'P@ssw0rd:UltraSecret!2026';
    const cipher = crypto.encrypt(secret);
    expect(cipher.startsWith('v1:')).toBe(true);
    expect(cipher).not.toContain(secret);
    expect(crypto.decrypt(cipher)).toBe(secret);

    // Tamper with ciphertext
    const parts = cipher.split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => crypto.decrypt(parts.join(':'))).toThrow();
  });

  it('generates deterministic credential fingerprints for deduplication', () => {
    const fp1 = crypto.credentialFingerprint('198.51.100.1', 8080, 'u1', 'p1');
    const fp2 = crypto.credentialFingerprint('198.51.100.1', 8080, 'u1', 'p1');
    const fp3 = crypto.credentialFingerprint('198.51.100.2', 8080, 'u1', 'p1');
    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fp3);
  });

  it('generates and verifies RFC 6238 TOTP MFA codes', () => {
    const secret = crypto.generateTotpSecret();
    const now = Date.now();
    const validCode = crypto.generateTotpCode(secret, now);
    expect(validCode).toMatch(/^\d{6}$/);
    expect(crypto.verifyTotpCode(secret, validCode, 1, now)).toBe(true);
    expect(crypto.verifyTotpCode(secret, '000000', 0, now + 600_000)).toBe(false);
  });

  it('computes RFC 7636 PKCE S256 challenge', () => {
    const challenge = crypto.pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});
