import 'dotenv/config';
import { QUEUE_NAMES } from '@hanaproxy/shared';
import { Job, Worker } from 'bullmq';
import { AuditService } from './common/audit.service';
import { CryptoService } from './common/crypto.service';
import { loadConfig } from './common/env';
import { PrismaService } from './common/prisma.service';
import { Proxy6Service } from './common/proxy6.service';
import { RedisService } from './common/redis.service';
import { StorageService } from './common/storage.service';
import { QueueProcessors } from './queues/queue.processors';
import { QueueService } from './queues/queue.service';

async function startWorker() {
  const cfg = loadConfig();
  const prisma = new PrismaService();
  await prisma.$connect();

  const redis = new RedisService();
  const crypto = new CryptoService();
  const storage = new StorageService();
  const proxy6 = new Proxy6Service(prisma, crypto, redis);
  const audit = new AuditService(prisma);
  const queues = new QueueService();
  const processors = new QueueProcessors(prisma, crypto, storage, redis, audit, queues, proxy6);

  const connection = { url: cfg.redisUrl, family: 0, maxRetriesPerRequest: null };
  const workers: Worker[] = [];

  const attachDeadLetterHandler = (worker: Worker, queueName: string) => {
    worker.on('failed', async (job: Job | undefined, err: Error) => {
      if (!job) return;
      const maxAttempts = job.opts.attempts ?? 1;
      if (job.attemptsMade >= maxAttempts) {
        try {
          await queues.enqueueFailedJobRecord({
            sourceQueue: queueName,
            sourceJobId: String(job.id ?? ''),
            jobName: job.name,
            errorMessage: err.message,
            failedAt: new Date().toISOString(),
            data: job.data
          });
        } catch (dlqErr) {
          console.error('[hanaproxy-worker] Failed to push to failed-jobs queue:', dlqErr);
        }
      }
    });
  };

  // 1. inventory-import (concurrency 2 to keep DB & IO smooth for huge TXT files)
  const importWorker = new Worker(
    QUEUE_NAMES.INVENTORY_IMPORT,
    async (job) => {
      await processors.processInventoryImport(String(job.data.batchId));
    },
    { connection, concurrency: 2 }
  );
  attachDeadLetterHandler(importWorker, QUEUE_NAMES.INVENTORY_IMPORT);
  workers.push(importWorker);

  // 2. inventory-reservation (post-reservation housekeeping)
  const reservationWorker = new Worker(
    QUEUE_NAMES.INVENTORY_RESERVATION,
    async (job) => {
      // Idempotent reservation acknowledgement hook
      const orderId = String(job.data.orderId ?? '');
      if (orderId) {
        await redis.invalidatePublicCatalogCache();
      }
    },
    { connection, concurrency: 10 }
  );
  attachDeadLetterHandler(reservationWorker, QUEUE_NAMES.INVENTORY_RESERVATION);
  workers.push(reservationWorker);

  // 3. order-delivery (concurrency 5, atomic PostgreSQL row-locked delivery)
  const deliveryWorker = new Worker(
    QUEUE_NAMES.ORDER_DELIVERY,
    async (job) => {
      await processors.processOrderDelivery(String(job.data.orderId), String(job.data.actorId));
    },
    { connection, concurrency: 5 }
  );
  attachDeadLetterHandler(deliveryWorker, QUEUE_NAMES.ORDER_DELIVERY);
  workers.push(deliveryWorker);

  // 4. reservation-expiration
  const expirationWorker = new Worker(
    QUEUE_NAMES.RESERVATION_EXPIRATION,
    async (job) => {
      await processors.processReservationExpiration(String(job.data.orderId));
    },
    { connection, concurrency: 5 }
  );
  attachDeadLetterHandler(expirationWorker, QUEUE_NAMES.RESERVATION_EXPIRATION);
  workers.push(expirationWorker);

  // 5. report-export
  const exportWorker = new Worker(
    QUEUE_NAMES.REPORT_EXPORT,
    async (job) => {
      await processors.processReportExport(String(job.data.exportJobId));
    },
    { connection, concurrency: 2 }
  );
  attachDeadLetterHandler(exportWorker, QUEUE_NAMES.REPORT_EXPORT);
  workers.push(exportWorker);

  // 6. notification
  const notificationWorker = new Worker(
    QUEUE_NAMES.NOTIFICATION,
    async (job) => {
      await processors.processNotification(job.data);
    },
    { connection, concurrency: 10 }
  );
  attachDeadLetterHandler(notificationWorker, QUEUE_NAMES.NOTIFICATION);
  workers.push(notificationWorker);

  // 7. failed-jobs (logs dead-letter event into AuditLog for admin observability)
  const failedJobsWorker = new Worker(
    QUEUE_NAMES.FAILED_JOBS,
    async (job) => {
      await audit.log({
        actorRole: 'SYSTEM_WORKER',
        action: 'QUEUE_JOB_DEAD_LETTERED',
        resourceType: 'BullMQJob',
        resourceId: String(job.data.sourceJobId ?? job.id),
        metadata: {
          sourceQueue: job.data.sourceQueue,
          jobName: job.data.jobName,
          errorMessage: job.data.errorMessage
        }
      });
    },
    { connection, concurrency: 2 }
  );
  workers.push(failedJobsWorker);

  // Transactional outbox poller (every 3s)
  const outboxTimer = setInterval(() => {
    processors.dispatchOutboxBatch().catch((err) => {
      console.error('[hanaproxy-worker] Outbox poll error:', err);
    });
  }, 3000);

  // Periodic sweep for expired reservations and expired proxies (every 60s)
  const sweepTimer = setInterval(() => {
    processors.sweepExpiredReservationsAndProxies().catch((err) => {
      console.error('[hanaproxy-worker] Sweep error:', err);
    });
  }, 60000);

  console.log(`[hanaproxy-worker] Started 7 BullMQ workers (${cfg.appEnv})`);

  const shutdown = async (signal: string) => {
    console.log(`[hanaproxy-worker] Received ${signal}, draining workers...`);
    clearInterval(outboxTimer);
    clearInterval(sweepTimer);
    await Promise.all(workers.map((w) => w.close()));
    await queues.onModuleDestroy();
    await redis.onModuleDestroy();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

startWorker().catch((err) => {
  console.error('[hanaproxy-worker] Fatal error:', err);
  process.exit(1);
});
