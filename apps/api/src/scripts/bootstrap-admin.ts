import 'dotenv/config';
import { AccountStatus, PrismaClient, UserRole } from '@prisma/client';

/**
 * Server-side Super Admin Bootstrap CLI (Section 05).
 * Usage:
 *   pnpm bootstrap:admin -- --email=admin@yourdomain.com [--google-sub=1234567890]
 *
 * Never accepts input from frontend; must be run directly on the server.
 */
async function main() {
  const args = process.argv.slice(2);
  let email = (process.env.SUPER_ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  let googleSub: string | undefined;

  for (const arg of args) {
    if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length).trim().toLowerCase();
    } else if (arg.startsWith('--google-sub=')) {
      googleSub = arg.slice('--google-sub='.length).trim();
    }
  }

  if (!email || !email.includes('@')) {
    console.error('Usage: pnpm bootstrap:admin -- --email=admin@example.com [--google-sub=...]');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    await prisma.superAdminBootstrap.upsert({
      where: { email },
      update: {
        ...(googleSub ? { googleSub } : {})
      },
      create: {
        email,
        googleSub: googleSub ?? null
      }
    });

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      await prisma.user.update({
        where: { id: existingUser.id },
        data: {
          role: UserRole.SUPER_ADMIN,
          status: AccountStatus.ACTIVE
        }
      });
    }

    await prisma.auditLog.create({
      data: {
        actorRole: 'SERVER_CLI',
        action: 'SUPER_ADMIN_BOOTSTRAPPED',
        resourceType: 'SuperAdminBootstrap',
        metadata: { email, hasGoogleSub: Boolean(googleSub) }
      }
    });

    console.log(`[bootstrap-admin] Authorized Super Admin identity: ${email}`);
    console.log('[bootstrap-admin] Sign in via Google OAuth and complete TOTP MFA enrollment to access /admin/dashboard.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[bootstrap-admin] Failed:', err);
  process.exit(1);
});
