import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException
} from '@nestjs/common';
import { AccountStatus, User, UserRole } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { loadConfig } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { VerifiedGoogleIdentity } from './google-oidc.service';

export const SESSION_COOKIE_NAME = 'hp_session';
export const CSRF_COOKIE_NAME = 'hp_csrf';

export interface AuthenticatedContext {
  user: User;
  sessionId: string;
  csrfToken: string;
  mfaVerified: boolean;
  reauthValid: boolean;
}

@Injectable()
export class AuthService {
  private readonly cfg = loadConfig();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService
  ) {}

  /**
   * Resolves or creates user from a backend-verified Google OIDC identity.
   * Uses Google `sub` as the stable identity key.
   * New Google accounts are ALWAYS assigned CUSTOMER unless explicitly
   * authorized via server-side SuperAdminBootstrap.
   */
  async signInWithVerifiedGoogleIdentity(
    identity: VerifiedGoogleIdentity,
    meta: { ipAddress?: string; userAgent?: string }
  ): Promise<{
    user: User;
    rawSessionToken: string;
    csrfToken: string;
    expiresAt: Date;
  }> {
    const email = identity.email.toLowerCase();

    // Check server-side bootstrap allowlist (never populated by frontend)
    const bootstrapRecord = await this.prisma.superAdminBootstrap.findFirst({
      where: {
        OR: [{ googleSub: identity.googleSub }, { email }]
      }
    });

    const envBootstrapMatches =
      Boolean(this.cfg.superAdminBootstrapEmail) &&
      this.cfg.superAdminBootstrapEmail === email;

    const isEligibleSuperAdmin = Boolean(bootstrapRecord || envBootstrapMatches);

    // 1. Lookup by stable googleSub first
    let user = await this.prisma.user.findUnique({
      where: { googleSub: identity.googleSub }
    });

    // 2. If not found by sub, check pre-bootstrapped record by email (only when googleSub is null)
    if (!user) {
      const byEmail = await this.prisma.user.findUnique({ where: { email } });
      if (byEmail) {
        if (byEmail.googleSub && byEmail.googleSub !== identity.googleSub) {
          throw new UnauthorizedException('GOOGLE_IDENTITY_MISMATCH');
        }
        user = await this.prisma.user.update({
          where: { id: byEmail.id },
          data: {
            googleSub: identity.googleSub,
            emailVerified: true,
            fullName: identity.fullName,
            avatarUrl: identity.avatarUrl,
            lastLoginAt: new Date(),
            role:
              byEmail.role === UserRole.SUPER_ADMIN || isEligibleSuperAdmin
                ? UserRole.SUPER_ADMIN
                : UserRole.CUSTOMER
          }
        });
      }
    }

    // 3. Create new account if none exists
    if (!user) {
      user = await this.prisma.user.create({
        data: {
          googleSub: identity.googleSub,
          email,
          emailVerified: true,
          fullName: identity.fullName,
          avatarUrl: identity.avatarUrl,
          role: isEligibleSuperAdmin ? UserRole.SUPER_ADMIN : UserRole.CUSTOMER,
          status: AccountStatus.ACTIVE,
          lastLoginAt: new Date()
        }
      });
    } else {
      const targetRole =
        user.role === UserRole.SUPER_ADMIN || isEligibleSuperAdmin
          ? UserRole.SUPER_ADMIN
          : UserRole.CUSTOMER;
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          email,
          emailVerified: true,
          fullName: identity.fullName,
          avatarUrl: identity.avatarUrl,
          role: targetRole,
          lastLoginAt: new Date()
        }
      });
    }

    if (bootstrapRecord && !bootstrapRecord.activatedAt) {
      await this.prisma.superAdminBootstrap.update({
        where: { id: bootstrapRecord.id },
        data: {
          googleSub: identity.googleSub,
          activatedAt: new Date()
        }
      });
    }

    if (user.status !== AccountStatus.ACTIVE) {
      throw new ForbiddenException('ACCOUNT_SUSPENDED');
    }

    const session = await this.createSession(user.id, meta);

    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_GOOGLE_LOGIN',
      resourceType: 'User',
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { role: user.role }
    });

    return {
      user,
      ...session
    };
  }

  async createSession(
    userId: string,
    meta: { ipAddress?: string; userAgent?: string; mfaVerified?: boolean }
  ): Promise<{ rawSessionToken: string; csrfToken: string; expiresAt: Date; sessionId: string }> {
    const rawSessionToken = this.crypto.randomToken(32);
    const tokenHash = this.crypto.hashToken(rawSessionToken);
    const csrfToken = this.crypto.randomToken(24);
    const expiresAt = new Date(Date.now() + this.cfg.sessionTtlHours * 3600 * 1000);

    const created = await this.prisma.session.create({
      data: {
        userId,
        tokenHash,
        csrfToken,
        mfaVerifiedAt: meta.mfaVerified ? new Date() : null,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ? meta.userAgent.slice(0, 250) : null,
        expiresAt
      }
    });

    return {
      sessionId: created.id,
      rawSessionToken,
      csrfToken,
      expiresAt
    };
  }

  async resolveSession(rawSessionToken?: string): Promise<AuthenticatedContext | null> {
    if (!rawSessionToken) return null;
    const tokenHash = this.crypto.hashToken(rawSessionToken);
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true }
    });

    if (!session) return null;
    if (session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    if (session.user.status !== AccountStatus.ACTIVE) {
      return null;
    }

    return {
      user: session.user,
      sessionId: session.id,
      csrfToken: session.csrfToken,
      mfaVerified: Boolean(session.mfaVerifiedAt),
      reauthValid: Boolean(session.reauthUntil && session.reauthUntil.getTime() > Date.now())
    };
  }

  async revokeSession(sessionId: string, userId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() }
    });
  }

  async revokeOtherSessions(currentSessionId: string, userId: string): Promise<number> {
    const res = await this.prisma.session.updateMany({
      where: {
        userId,
        id: { not: currentSessionId },
        revokedAt: null
      },
      data: { revokedAt: new Date() }
    });
    return res.count;
  }

  async listUserSessions(userId: string) {
    return this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() }
      },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        mfaVerifiedAt: true,
        createdAt: true,
        expiresAt: true
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  async setupSuperAdminMfa(user: User): Promise<{ secret: string; otpauthUrl: string }> {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('SUPER_ADMIN_ONLY');
    }
    const secret = this.crypto.generateTotpSecret();
    const encrypted = this.crypto.encrypt(secret);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        mfaSecretEncrypted: encrypted
      }
    });

    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: 'ADMIN_MFA_SETUP_INITIATED',
      resourceType: 'User',
      resourceId: user.id
    });

    return {
      secret,
      otpauthUrl: this.crypto.buildTotpUri(secret, user.email)
    };
  }

  async verifySuperAdminMfa(
    user: User,
    sessionId: string,
    code: string,
    markReauth = false
  ): Promise<void> {
    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('SUPER_ADMIN_ONLY');
    }
    if (!user.mfaSecretEncrypted) {
      throw new BadRequestException('MFA_NOT_ENROLLED');
    }
    const secret = this.crypto.decrypt(user.mfaSecretEncrypted);
    if (!this.crypto.verifyTotpCode(secret, code)) {
      await this.audit.log({
        actorId: user.id,
        actorRole: user.role,
        action: 'ADMIN_MFA_FAILED',
        resourceType: 'Session',
        resourceId: sessionId
      });
      throw new UnauthorizedException('INVALID_MFA_CODE');
    }

    const now = new Date();
    if (!user.mfaEnabled) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { mfaEnabled: true }
      });
    }

    await this.prisma.session.update({
      where: { id: sessionId },
      data: {
        mfaVerifiedAt: now,
        reauthUntil: markReauth ? new Date(now.getTime() + 5 * 60 * 1000) : undefined
      }
    });

    await this.audit.log({
      actorId: user.id,
      actorRole: user.role,
      action: markReauth ? 'ADMIN_MFA_REAUTH_VERIFIED' : 'ADMIN_MFA_VERIFIED',
      resourceType: 'Session',
      resourceId: sessionId
    });
  }

  assertInlineMfaCode(user: User, code?: string): void {
    if (user.role !== UserRole.SUPER_ADMIN || !user.mfaSecretEncrypted || !user.mfaEnabled) {
      throw new ForbiddenException('ADMIN_MFA_REQUIRED');
    }
    if (!code) {
      throw new ForbiddenException('MFA_REAUTH_CODE_REQUIRED');
    }
    const secret = this.crypto.decrypt(user.mfaSecretEncrypted);
    if (!this.crypto.verifyTotpCode(secret, code)) {
      throw new ForbiddenException('INVALID_MFA_REAUTH_CODE');
    }
  }
}
