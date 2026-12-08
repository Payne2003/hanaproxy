import 'reflect-metadata';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyMultipart from '@fastify/multipart';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { loadConfig } from './common/env';

export async function createApiApp(): Promise<NestFastifyApplication> {
  const cfg = loadConfig();

  const adapter = new FastifyAdapter({
    logger: false,
    trustProxy: true,
    bodyLimit: 26 * 1024 * 1024
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    logger: cfg.appEnv === 'test' ? ['error'] : ['log', 'warn', 'error']
  });

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  });

  await app.register(fastifyCors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      const allowed = new Set([cfg.appUrl, 'http://localhost:3000', 'http://127.0.0.1:3000']);
      if (allowed.has(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key', 'X-MFA-Code', 'X-Test-Auth-Secret']
  });

  await app.register(fastifyCookie, {
    secret: cfg.sessionSecret
  });

  await app.register(fastifyMultipart, {
    limits: {
      fileSize: 25 * 1024 * 1024,
      files: 1,
      fields: 20
    }
  });

  app.enableShutdownHooks();
  return app;
}
