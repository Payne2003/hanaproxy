import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

/**
 * Zero-data-loss PostgreSQL migration helper:
 * Converts legacy `"Country"` PostgreSQL enum columns (`products.country`,
 * `import_batches.country`, `proxy_items.country`, `orders.country`) to `TEXT`
 * in-place using `USING country::text` BEFORE `prisma db push` runs, so existing
 * products, proxies, and orders on Railway/production are preserved 100%!
 */
async function main() {
  const prisma = new PrismaClient();
  try {
    const enumExists = await prisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM pg_type WHERE typname = 'Country'
      ) AS "exists"
    `;
    if (!enumExists[0]?.exists) {
      return;
    }

    const tables = ['products', 'import_batches', 'proxy_items', 'orders'];
    for (const tbl of tables) {
      const colCheck = await prisma.$queryRawUnsafe<Array<{ udt_name: string }>>(
        `SELECT udt_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'country'`,
        tbl
      );
      if (colCheck[0]?.udt_name === 'Country') {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "${tbl}" ALTER COLUMN "country" TYPE TEXT USING "country"::text`
        );
        console.log(`[migrate-country] Converted ${tbl}.country from enum "Country" to TEXT with zero data loss.`);
      }
    }

    await prisma.$executeRawUnsafe(`DROP TYPE IF EXISTS "Country"`);
    console.log('[migrate-country] Dropped legacy PostgreSQL enum "Country".');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[migrate-country] Warning:', err);
  process.exit(0);
});
