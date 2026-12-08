import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

export interface AuditEntry {
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

const REDACTED_KEYS = new Set([
  'password',
  'passwordEncrypted',
  'usernameEncrypted',
  'mfaSecret',
  'mfaSecretEncrypted',
  'token',
  'tokenHash',
  'secret',
  'authorization',
  'cookie'
]);

function sanitizeMetadata(input?: Record<string, unknown>): Prisma.InputJsonValue {
  if (!input) return {};
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (REDACTED_KEYS.has(k) || k.toLowerCase().includes('password') || k.toLowerCase().includes('secret')) {
      result[k] = '[REDACTED]';
    } else if (v !== undefined) {
      result[k] = v;
    }
  }
  return result as Prisma.InputJsonValue;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry): Promise<void> {
    const validActorId = entry.actorId && UUID_REGEX.test(entry.actorId) ? entry.actorId : null;
    await this.prisma.auditLog.create({
      data: {
        actorId: validActorId,
        actorRole: entry.actorRole ?? null,
        action: entry.action,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId ?? null,
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent ? entry.userAgent.slice(0, 250) : null,
        metadata: sanitizeMetadata(entry.metadata)
      }
    });
  }
}
