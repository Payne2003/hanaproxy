import { createApiApp } from './bootstrap';
import { loadConfig } from './common/env';
import { PrismaService } from './common/prisma.service';

async function ensureSchemaColumns(prisma: PrismaService) {
  try {
    // 1. Convert legacy PostgreSQL enum "Country" -> TEXT in-place with zero data loss
    const enumExists = await prisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'Country') AS "exists"
    `;
    if (enumExists[0]?.exists) {
      for (const tbl of ['products', 'import_batches', 'proxy_items', 'orders']) {
        const colCheck = await prisma.$queryRawUnsafe<Array<{ udt_name: string }>>(
          `SELECT udt_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'country'`,
          tbl
        );
        if (colCheck[0]?.udt_name === 'Country') {
          await prisma.$executeRawUnsafe(
            `ALTER TABLE "${tbl}" ALTER COLUMN "country" TYPE TEXT USING "country"::text`
          );
        }
      }
      await prisma.$executeRawUnsafe(`DROP TYPE IF EXISTS "Country"`);
    }

    // 2. Ensure new additive columns exist even if Railway Pre-deploy was skipped
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "products" ADD COLUMN IF NOT EXISTS "manual_stock_capacity" INTEGER NOT NULL DEFAULT 100`
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "products" ADD COLUMN IF NOT EXISTS "proxy6_enabled" BOOLEAN NOT NULL DEFAULT false`
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "products" ADD COLUMN IF NOT EXISTS "proxy6_version" INTEGER NOT NULL DEFAULT 4`
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "proxy_items" ADD COLUMN IF NOT EXISTS "proxy6_proxy_id" TEXT`
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "orders" ADD COLUMN IF NOT EXISTS "fulfillment_mode" TEXT NOT NULL DEFAULT 'INVENTORY'`
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "orders" ADD COLUMN IF NOT EXISTS "proxy6_version" INTEGER`
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "orders" ADD COLUMN IF NOT EXISTS "proxy6_order_id" TEXT`
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "orders" ADD COLUMN IF NOT EXISTS "fulfillment_error" TEXT`
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE IF EXISTS "payment_configs" ADD COLUMN IF NOT EXISTS "proxy6_api_key_encrypted" TEXT`
    );
  } catch (err) {
    console.warn('[hanaproxy-api] Schema column check skipped:', err instanceof Error ? err.message : err);
  }
}

async function main() {
  const cfg = loadConfig();
  const app = await createApiApp();
  await ensureSchemaColumns(app.get(PrismaService));

  await app.listen(cfg.port, cfg.host);
  console.log(`[hanaproxy-api] Listening on http://${cfg.host}:${cfg.port} (${cfg.appEnv})`);

  const shutdown = async (signal: string) => {
    console.log(`[hanaproxy-api] Received ${signal}, shutting down gracefully...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[hanaproxy-api] Fatal startup error:', err);
  process.exit(1);
});
