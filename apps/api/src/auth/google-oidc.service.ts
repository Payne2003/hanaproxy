import { BadRequestException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { CryptoService } from '../common/crypto.service';
import { loadConfig } from '../common/env';
import { RedisService } from '../common/redis.service';

export interface VerifiedGoogleIdentity {
  googleSub: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  avatarUrl: string | null;
}

interface StoredOAuthTransaction {
  nonce: string;
  codeVerifier: string;
  redirectTo: string;
}

const OAUTH_STATE_TTL_SECONDS = 600;

@Injectable()
export class GoogleOidcService {
  private readonly cfg = loadConfig();
  private jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

  constructor(
    private readonly crypto: CryptoService,
    private readonly redis: RedisService
  ) {}

  isConfigured(): boolean {
    return Boolean(this.cfg.googleClientId && this.cfg.googleClientSecret);
  }

  private getJwks() {
    if (!this.jwks) {
      this.jwks = createRemoteJWKSet(new URL(this.cfg.googleJwksUri));
    }
    return this.jwks;
  }

  async createAuthorizationUrl(redirectTo = '/customer/dashboard'): Promise<{ url: string; state: string }> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'GOOGLE_OAUTH_NOT_CONFIGURED: Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET trên máy chủ.'
      );
    }

    const safeRedirect = redirectTo.startsWith('/') && !redirectTo.startsWith('//')
      ? redirectTo
      : '/customer/dashboard';

    const state = this.crypto.randomToken(24);
    const nonce = this.crypto.randomToken(24);
    const codeVerifier = this.crypto.randomToken(48);
    const codeChallenge = this.crypto.pkceChallenge(codeVerifier);

    const tx: StoredOAuthTransaction = {
      nonce,
      codeVerifier,
      redirectTo: safeRedirect
    };

    await this.redis.client.set(
      `oauth:state:${state}`,
      JSON.stringify(tx),
      'EX',
      OAUTH_STATE_TTL_SECONDS
    );

    const params = new URLSearchParams({
      client_id: this.cfg.googleClientId,
      redirect_uri: this.cfg.googleRedirectUri,
      response_type: 'code',
      // Minimal scopes strictly per Section 04
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account'
    });

    return {
      url: `${this.cfg.googleAuthEndpoint}?${params.toString()}`,
      state
    };
  }

  async verifyCallback(code: string, state: string): Promise<{ identity: VerifiedGoogleIdentity; redirectTo: string }> {
    if (!code || !state) {
      throw new BadRequestException('MISSING_OAUTH_CODE_OR_STATE');
    }

    const key = `oauth:state:${state}`;
    const rawTx = await this.redis.client.get(key);
    if (!rawTx) {
      throw new UnauthorizedException('INVALID_OR_EXPIRED_OAUTH_STATE');
    }
    // Single-use state prevents replay
    await this.redis.client.del(key);

    const tx = JSON.parse(rawTx) as StoredOAuthTransaction;

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: this.cfg.googleClientId,
      client_secret: this.cfg.googleClientSecret,
      redirect_uri: this.cfg.googleRedirectUri,
      code_verifier: tx.codeVerifier
    });

    const tokenResp = await fetch(this.cfg.googleTokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });

    if (!tokenResp.ok) {
      throw new UnauthorizedException('GOOGLE_TOKEN_EXCHANGE_FAILED');
    }

    const tokenJson = (await tokenResp.json()) as { id_token?: string };
    if (!tokenJson.id_token) {
      throw new UnauthorizedException('MISSING_ID_TOKEN');
    }

    const identity = await this.verifyIdToken(tokenJson.id_token, tx.nonce);
    return { identity, redirectTo: tx.redirectTo };
  }

  async verifyIdToken(idToken: string, expectedNonce: string): Promise<VerifiedGoogleIdentity> {
    const allowedIssuers = Array.from(
      new Set([this.cfg.googleOidcIssuer, 'https://accounts.google.com', 'accounts.google.com'])
    );

    const { payload } = await jwtVerify(idToken, this.getJwks(), {
      issuer: allowedIssuers,
      audience: this.cfg.googleClientId
    });

    if (!payload.sub || typeof payload.sub !== 'string') {
      throw new UnauthorizedException('INVALID_GOOGLE_SUBJECT');
    }
    if (payload.nonce !== expectedNonce) {
      throw new UnauthorizedException('INVALID_OIDC_NONCE');
    }
    if (payload.email_verified !== true || typeof payload.email !== 'string') {
      throw new UnauthorizedException('GOOGLE_EMAIL_NOT_VERIFIED');
    }

    const email = payload.email.trim().toLowerCase();
    const fullName =
      typeof payload.name === 'string' && payload.name.trim().length > 0
        ? payload.name.trim()
        : email.split('@')[0];
    const avatarUrl =
      typeof payload.picture === 'string' && payload.picture.startsWith('https://')
        ? payload.picture
        : null;

    return {
      googleSub: payload.sub,
      email,
      emailVerified: true,
      fullName,
      avatarUrl
    };
  }
}
