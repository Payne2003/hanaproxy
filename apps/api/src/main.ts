import { createApiApp } from './bootstrap';
import { loadConfig } from './common/env';

async function main() {
  const cfg = loadConfig();
  const app = await createApiApp();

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
