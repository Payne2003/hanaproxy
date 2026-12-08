import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CryptoService } from '../common/crypto.service';
import { RedisService } from '../common/redis.service';
import { AuthService, AuthenticatedContext, SESSION_COOKIE_NAME } from './auth.service';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export const RATE_LIMIT_KEY = 'rate_limit';
export interface RateLimitConfig {
  max: number;
  windowSeconds: number;
  bucket: string;
}
export const RateLimit = (config: RateLimitConfig) => SetMetadata(RATE_LIMIT_KEY, config);

export type AuthedRequest = FastifyRequest & {
  auth?: AuthenticatedContext;
};

export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedContext => {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.auth) {
      throw new UnauthorizedException('UNAUTHENTICATED');
    }
    return req.auth;
  }
);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const rawCookie = (req.cookies as Record<string, string | undefined> | undefined)?.[
      SESSION_COOKIE_NAME
    ];
    const auth = await this.authService.resolveSession(rawCookie);
    if (!auth) {
      throw new UnauthorizedException('UNAUTHENTICATED');
    }
    req.auth = auth;
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (!req.auth) {
      throw new UnauthorizedException('UNAUTHENTICATED');
    }
    if (!requiredRoles.includes(req.auth.user.role)) {
      throw new ForbiddenException('INSUFFICIENT_ROLE');
    }
    return true;
  }
}

@Injectable()
export class AdminMfaGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (!req.auth) {
      throw new UnauthorizedException('UNAUTHENTICATED');
    }
    if (req.auth.user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('SUPER_ADMIN_ONLY');
    }
    if (!req.auth.user.mfaEnabled) {
      throw new ForbiddenException('ADMIN_MFA_ENROLLMENT_REQUIRED');
    }
    if (!req.auth.mfaVerified) {
      throw new ForbiddenException('ADMIN_MFA_VERIFICATION_REQUIRED');
    }
    return true;
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly crypto: CryptoService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return true;
    }
    if (!req.auth) {
      throw new UnauthorizedException('UNAUTHENTICATED');
    }
    const headerToken = String(req.headers['x-csrf-token'] ?? '');
    if (!headerToken || !this.crypto.timingSafeEqual(headerToken, req.auth.csrfToken)) {
      throw new ForbiddenException('INVALID_CSRF_TOKEN');
    }
    return true;
  }
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const cfg = this.reflector.getAllAndOverride<RateLimitConfig>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    if (!cfg) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const reply = context.switchToHttp().getResponse<FastifyReply>();
    const ip =
      String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || 'unknown')
        .split(',')[0]
        .trim();
    const subject = req.auth?.user.id ?? ip;
    const result = await this.redis.checkRateLimit(
      `${cfg.bucket}:${subject}`,
      cfg.max,
      cfg.windowSeconds
    );

    reply.header('X-RateLimit-Remaining', String(result.remaining));
    reply.header('X-RateLimit-Reset', String(result.resetAtSeconds));

    if (!result.allowed) {
      throw new HttpException('RATE_LIMIT_EXCEEDED', HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
