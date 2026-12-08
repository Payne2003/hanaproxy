import { Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ALL_QUEUE_NAMES, QUEUE_NAMES } from '@hanaproxy/shared';
import { JobsOptions, Queue } from 'bullmq';
import { loadConfig } from '../common/env';

export interface QueueStats {
  name: string;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: boolean;
}

const MAX_QUEUE_BACKPRESSURE: Record<string, number> = {
  [QUEUE_NAMES.INVENTORY_IMPORT]: 200,
  [QUEUE_NAMES.INVENTORY_RESERVATION]: 5000,
  [QUEUE_NAMES.ORDER_DELIVERY]: 5000,
  [QUEUE_NAMES.RESERVATION_EXPIRATION]: 10000,
  [QUEUE_NAMES.REPORT_EXPORT]: 500,
  [QUEUE_NAMES.NOTIFICATION]: 10000,
  [QUEUE_NAMES.FAILED_JOBS]: 50000
};

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly queues = new Map<string, Queue>();
  private readonly connection: { url: string; family: number; maxRetriesPerRequest: null };

  constructor() {
    const cfg = loadConfig();
    this.connection = { url: cfg.redisUrl, family: 0, maxRetriesPerRequest: null };

    for (const name of ALL_QUEUE_NAMES) {
      this.queues.set(
        name,
        new Queue(name, {
          connection: this.connection,
          defaultJobOptions: {
            attempts: 5,
            backoff: {
              type: 'exponential',
              delay: 2000
            },
            removeOnComplete: {
              count: 1000,
              age: 24 * 3600
            },
            removeOnFail: {
              count: 2000,
              age: 7 * 24 * 3600
            }
          }
        })
      );
    }
  }

  getQueue(name: string): Queue {
    const queue = this.queues.get(name);
    if (!queue) {
      throw new Error(`UNKNOWN_QUEUE:${name}`);
    }
    return queue;
  }

  async addJob<T extends object>(
    queueName: string,
    jobName: string,
    data: T,
    opts?: JobsOptions
  ): Promise<string> {
    const queue = this.getQueue(queueName);
    const maxWaiting = MAX_QUEUE_BACKPRESSURE[queueName] ?? 5000;
    const waiting = await queue.getWaitingCount();
    if (waiting >= maxWaiting) {
      throw new ServiceUnavailableException(
        `QUEUE_BACKPRESSURE:${queueName}: Hệ thống hàng đợi đang tải cao, vui lòng thử lại sau.`
      );
    }

    const job = await queue.add(jobName, data, opts);
    return job.id ?? '';
  }

  async enqueueInventoryImport(batchId: string): Promise<string> {
    return this.addJob(
      QUEUE_NAMES.INVENTORY_IMPORT,
      'process-txt-import',
      { batchId },
      { jobId: `import-${batchId}` }
    );
  }

  async enqueueReservationEvent(orderId: string): Promise<string> {
    return this.addJob(
      QUEUE_NAMES.INVENTORY_RESERVATION,
      'reservation-created',
      { orderId },
      { jobId: `reserve-${orderId}` }
    );
  }

  async enqueueReservationExpiration(orderId: string, delayMs: number): Promise<string> {
    return this.addJob(
      QUEUE_NAMES.RESERVATION_EXPIRATION,
      'expire-reservation',
      { orderId },
      {
        jobId: `expire-${orderId}`,
        delay: Math.max(1000, delayMs)
      }
    );
  }

  async enqueueOrderDelivery(orderId: string, actorId: string): Promise<string> {
    return this.addJob(
      QUEUE_NAMES.ORDER_DELIVERY,
      'deliver-order',
      { orderId, actorId },
      { jobId: `deliver-${orderId}` }
    );
  }

  async enqueueReportExport(exportJobId: string): Promise<string> {
    return this.addJob(
      QUEUE_NAMES.REPORT_EXPORT,
      'generate-report',
      { exportJobId },
      { jobId: `export-${exportJobId}` }
    );
  }

  async enqueueNotification(payload: {
    userId: string;
    title: string;
    message: string;
    type?: string;
    dedupeKey?: string;
  }): Promise<string> {
    return this.addJob(QUEUE_NAMES.NOTIFICATION, 'create-notification', payload, {
      jobId: payload.dedupeKey
    });
  }

  async enqueueFailedJobRecord(payload: {
    sourceQueue: string;
    sourceJobId: string;
    jobName: string;
    errorMessage: string;
    failedAt: string;
    data: unknown;
  }): Promise<string> {
    return this.addJob(QUEUE_NAMES.FAILED_JOBS, 'dead-letter', payload, {
      attempts: 1
    });
  }

  async getAllQueueStats(): Promise<QueueStats[]> {
    const results: QueueStats[] = [];
    for (const name of ALL_QUEUE_NAMES) {
      const q = this.getQueue(name);
      const [counts, paused] = await Promise.all([
        q.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
        q.isPaused()
      ]);
      results.push({
        name,
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        completed: counts.completed ?? 0,
        failed: counts.failed ?? 0,
        delayed: counts.delayed ?? 0,
        paused
      });
    }
    return results;
  }

  async retryFailedJobs(queueName: string): Promise<number> {
    const queue = this.getQueue(queueName);
    const failed = await queue.getFailed(0, 100);
    let retried = 0;
    for (const job of failed) {
      await job.retry();
      retried++;
    }
    return retried;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(Array.from(this.queues.values()).map((q) => q.close()));
  }
}
