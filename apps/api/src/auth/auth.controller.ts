import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards
} from '@nestjs/common';
import { AccountStatus, UserRole } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { loadConfig } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import {
  AuthGuard,
  CsrfGuard,
  CurrentAuth,
  RateLimit,
  RateLimitGuard
} from './auth.guards';
import {
  AuthService,
  AuthenticatedContext,
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME
} from './auth.service';
import { GoogleOidcService } from './google-oidc.service';

const mfaCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Mã xác thực phải gồm 6 chữ số')
});

@Controller('api/auth')
export class AuthController {
  private readonly cfg = loadConfig();

  constructor(
    private readonly googleOidc: GoogleOidcService,
    private readonly authService: AuthService,
    private readonly prisma: PrismaService
  ) {}

  private setSessionCookies(
    reply: FastifyReply,
    rawSessionToken: string,
    csrfToken: string,
    expiresAt: Date
  ) {
    reply.setCookie(SESSION_COOKIE_NAME, rawSessionToken, {
      httpOnly: true,
      secure: this.cfg.cookieSecure,
      sameSite: 'lax',
      path: '/',
      expires: expiresAt
    });
    reply.setCookie(CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: false,
      secure: this.cfg.cookieSecure,
      sameSite: 'lax',
      path: '/',
      expires: expiresAt
    });
  }

  private clearSessionCookies(reply: FastifyReply) {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    reply.clearCookie(CSRF_COOKIE_NAME, { path: '/' });
  }

  @Get('providers')
  getProviders() {
    return {
      googleEnabled: this.googleOidc.isConfigured(),
      scopes: ['openid', 'email', 'profile'],
      appEnv: this.cfg.appEnv
    };
  }

  @Get('google/start')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'oauth-start', max: 30, windowSeconds: 60 })
  async startGoogleAuth(
    @Query('redirect') redirect: string | undefined,
    @Res() reply: FastifyReply
  ) {
    const { url } = await this.googleOidc.createAuthorizationUrl(redirect);
    return reply.redirect(url, 302);
  }

  @Get('google/callback')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'oauth-callback', max: 30, windowSeconds: 60 })
  async handleGoogleCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') oauthError: string | undefined,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply
  ) {
    if (oauthError) {
      return reply.redirect(`${this.cfg.appUrl}/login?error=${encodeURIComponent(oauthError)}`, 302);
    }

    try {
      const { identity, redirectTo } = await this.googleOidc.verifyCallback(
        code ?? '',
        state ?? ''
      );
      const result = await this.authService.signInWithVerifiedGoogleIdentity(identity, {
        ipAddress: req.ip,
        userAgent: String(req.headers['user-agent'] ?? '')
      });

      this.setSessionCookies(reply, result.rawSessionToken, result.csrfToken, result.expiresAt);

      if (result.user.role === UserRole.SUPER_ADMIN) {
        const dest = redirectTo.startsWith('/admin') ? redirectTo : '/admin/dashboard';
        return reply.redirect(
          `${this.cfg.appUrl}/login?mfa=required&next=${encodeURIComponent(dest)}`,
          302
        );
      }

      const customerDest = redirectTo.startsWith('/customer')
        ? redirectTo
        : '/customer/dashboard';
      return reply.redirect(`${this.cfg.appUrl}${customerDest}`, 302);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAUTH_FAILED';
      return reply.redirect(`${this.cfg.appUrl}/login?error=${encodeURIComponent(msg)}`, 302);
    }
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentAuth() auth: AuthenticatedContext, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('Cache-Control', 'no-store, private');
    return {
      user: {
        id: auth.user.id,
        email: auth.user.email,
        emailVerified: auth.user.emailVerified,
        fullName: auth.user.fullName,
        avatarUrl: auth.user.avatarUrl,
        role: auth.user.role,
        status: auth.user.status,
        mfaEnabled: auth.user.mfaEnabled,
        createdAt: auth.user.createdAt,
        lastLoginAt: auth.user.lastLoginAt
      },
      session: {
        id: auth.sessionId,
        csrfToken: auth.csrfToken,
        mfaVerified: auth.mfaVerified,
        reauthValid: auth.reauthValid
      }
    };
  }

  @Post('logout')
  @UseGuards(AuthGuard, CsrfGuard)
  async logout(
    @CurrentAuth() auth: AuthenticatedContext,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    await this.authService.revokeSession(auth.sessionId, auth.user.id);
    this.clearSessionCookies(reply);
    return { ok: true };
  }

  @Get('sessions')
  @UseGuards(AuthGuard)
  async sessions(
    @CurrentAuth() auth: AuthenticatedContext,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    reply.header('Cache-Control', 'no-store, private');
    const list = await this.authService.listUserSessions(auth.user.id);
    return {
      currentSessionId: auth.sessionId,
      sessions: list
    };
  }

  @Delete('sessions/:id')
  @UseGuards(AuthGuard, CsrfGuard)
  async revokeSession(@Param('id') id: string, @CurrentAuth() auth: AuthenticatedContext) {
    await this.authService.revokeSession(id, auth.user.id);
    return { ok: true };
  }

  @Post('sessions/revoke-others')
  @UseGuards(AuthGuard, CsrfGuard)
  async revokeOthers(@CurrentAuth() auth: AuthenticatedContext) {
    const revokedCount = await this.authService.revokeOtherSessions(auth.sessionId, auth.user.id);
    return { ok: true, revokedCount };
  }

  @Post('mfa/setup')
  @UseGuards(AuthGuard, CsrfGuard)
  async setupMfa(@CurrentAuth() auth: AuthenticatedContext) {
    return this.authService.setupSuperAdminMfa(auth.user);
  }

  @Post('mfa/verify')
  @UseGuards(AuthGuard, CsrfGuard, RateLimitGuard)
  @RateLimit({ bucket: 'mfa-verify', max: 10, windowSeconds: 300 })
  async verifyMfa(@Body() body: unknown, @CurrentAuth() auth: AuthenticatedContext) {
    const parsed = mfaCodeSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_MFA_CODE');
    }
    await this.authService.verifySuperAdminMfa(auth.user, auth.sessionId, parsed.data.code, false);
    return { ok: true, mfaVerified: true };
  }

  @Post('mfa/reauth')
  @UseGuards(AuthGuard, CsrfGuard, RateLimitGuard)
  @RateLimit({ bucket: 'mfa-reauth', max: 10, windowSeconds: 300 })
  async reauthMfa(@Body() body: unknown, @CurrentAuth() auth: AuthenticatedContext) {
    const parsed = mfaCodeSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_MFA_CODE');
    }
    await this.authService.verifySuperAdminMfa(auth.user, auth.sessionId, parsed.data.code, true);
    return { ok: true, reauthValid: true };
  }

  /**
   * Strictly non-production test harness endpoint guarded by TEST_AUTH_SECRET.
   * Disabled completely in production (returns 404). Never exposed in UI.
   */
  @Post('test-session')
  async createTestSession(
    @Headers('x-test-auth-secret') secret: string | undefined,
    @Body()
    body: {
      email?: string;
      fullName?: string;
      googleSub?: string;
      role?: UserRole;
      mfaVerified?: boolean;
    },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    if (this.cfg.appEnv === 'production' || !this.cfg.testAuthSecret) {
      throw new NotFoundException();
    }
    if (!secret || secret !== this.cfg.testAuthSecret) {
      throw new UnauthorizedException('INVALID_TEST_SECRET');
    }
    const email = (body.email ?? '').trim().toLowerCase();
    if (!email) {
      throw new BadRequestException('EMAIL_REQUIRED');
    }

    const googleSub = body.googleSub || `test-sub-${email}`;
    const desiredRole = body.role === UserRole.SUPER_ADMIN ? UserRole.SUPER_ADMIN : UserRole.CUSTOMER;

    let user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      user = await this.prisma.user.create({
        data: {
          email,
          googleSub,
          emailVerified: true,
          fullName: body.fullName || email.split('@')[0],
          role: desiredRole,
          status: AccountStatus.ACTIVE,
          lastLoginAt: new Date()
        }
      });
    } else {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: new Date()
        }
      });
    }

    const session = await this.authService.createSession(user.id, {
      ipAddress: req.ip,
      userAgent: String(req.headers['user-agent'] ?? 'test-harness'),
      mfaVerified: Boolean(body.mfaVerified)
    });

    this.setSessionCookies(reply, session.rawSessionToken, session.csrfToken, session.expiresAt);
    return {
      user: { id: user.id, email: user.email, role: user.role },
      csrfToken: session.csrfToken,
      sessionId: session.sessionId
    };
  }
}
