import { parseProxyLine } from '@hanaproxy/shared';
import { ImportBatchStatus, OrderStatus, OutboxStatus, ProxyStatus } from '@prisma/client';
import readline from 'node:readline';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { RedisService } from '../common/redis.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from './queue.service';

const BATCH_INSERT_SIZE = 500;

export class QueueProcessors {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly storage: StorageService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly queues: QueueService
  ) {}

  /**
   * Streams large TXT files line-by-line, encrypts credentials using AES-256-GCM,
   * deduplicates via HMAC fingerprint + unique constraint, and batch-inserts.
   */
  async processInventoryImport(batchId: string): Promise<void> {
    const batch = await this.prisma.importBatch.findUnique({ where: { id: batchId } });
    if (!batch) return;
    if (batch.status === ImportBatchStatus.COMPLETED) return;

    await this.prisma.importBatch.update({
      where: { id: batchId },
      data: { status: ImportBatchStatus.PROCESSING }
    });

    try {
      const stream = await this.storage.openPrivateReadStream(batch.storedFilePath);
      const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

      let lineNumber = 0;
      let totalLines = 0;
      let validLines = 0;
      let invalidCount = 0;
      let duplicateCount = 0;
      let importedCount = 0;
      const seenFingerprints = new Set<string>();
      const errorSamples: Array<{ line: number; reason: string }> = [];

      let buffer: Array<{
        country: typeof batch.country;
        host: string;
        port: number;
        ipVersion: number;
        usernameEncrypted: string;
        passwordEncrypted: string;
        credentialFingerprint: string;
        protocol: typeof batch.protocol;
        proxyType: typeof batch.proxyType;
        costPriceVnd: number;
        salePriceVnd: number;
        status: ProxyStatus;
        importBatchId: string;
        expiresAt: Date | null;
      }> = [];

      const flushBuffer = async () => {
        if (buffer.length === 0) return;
        const chunk = buffer;
        buffer = [];
        const result = await this.prisma.proxyItem.createMany({
          data: chunk,
          skipDuplicates: true
        });
        importedCount += result.count;
        duplicateCount += chunk.length - result.count;
      };

      for await (const rawLine of rl) {
        lineNumber++;
        if (!rawLine.trim()) continue;
        totalLines++;

        const parsed = parseProxyLine(rawLine, lineNumber);
        if (!parsed.ok) {
          invalidCount++;
          if (errorSamples.length < 50) {
            errorSamples.push({ line: lineNumber, reason: parsed.error });
          }
          continue;
        }

        validLines++;
        const { host, port, ipVersion, username, password } = parsed.data;
        const fingerprint = this.crypto.credentialFingerprint(host, port, username, password);
        if (seenFingerprints.has(fingerprint)) {
          duplicateCount++;
          continue;
        }
        seenFingerprints.add(fingerprint);

        buffer.push({
          country: batch.country,
          host,
          port,
          ipVersion,
          usernameEncrypted: this.crypto.encrypt(username),
          passwordEncrypted: this.crypto.encrypt(password),
          credentialFingerprint: fingerprint,
          protocol: batch.protocol,
          proxyType: batch.proxyType,
          costPriceVnd: batch.costPriceVnd,
          salePriceVnd: batch.salePriceVnd,
          status: ProxyStatus.AVAILABLE,
          importBatchId: batch.id,
          expiresAt: batch.expiresAt
        });

        if (buffer.length >= BATCH_INSERT_SIZE) {
          await flushBuffer();
        }
      }

      await flushBuffer();

      await this.prisma.importBatch.update({
        where: { id: batchId },
        data: {
          status: ImportBatchStatus.COMPLETED,
          totalLines,
          validLines,
          importedCount,
          duplicateCount,
          invalidCount,
          errorSummary: errorSamples,
          completedAt: new Date()
        }
      });

      await this.redis.invalidatePublicCatalogCache();
      await this.audit.log({
        actorId: batch.uploadedById,
        actorRole: 'SUPER_ADMIN',
        action: 'INVENTORY_IMPORT_COMPLETED',
        resourceType: 'ImportBatch',
        resourceId: batch.id,
        metadata: {
          country: batch.country,
          totalLines,
          importedCount,
          duplicateCount,
          invalidCount
        }
      });
    } catch (error) {
      await this.prisma.importBatch.update({
        where: { id: batchId },
        data: {
          status: ImportBatchStatus.FAILED,
          errorSummary: [{ line: 0, reason: error instanceof Error ? error.message : 'IMPORT_ERROR' }],
          completedAt: new Date()
        }
      });
      throw error;
    }
  }

  /**
   * Idempotently delivers reserved proxies to the customer inside an atomic PostgreSQL transaction.
   * Safe against retries and concurrent admin clicks.
   */
  async processOrderDelivery(orderId: string, actorId: string): Promise<{ deliveredCount: number; alreadyCompleted: boolean }> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const orders = await tx.$queryRaw<Array<{ id: string; status: string; customer_id: string; order_code: string; quantity: number }>>`
        SELECT id, status, customer_id, order_code, quantity
        FROM orders
        WHERE id = ${orderId}
        FOR UPDATE
      `;

      const order = orders[0];
      if (!order) {
        throw new Error(`ORDER_NOT_FOUND:${orderId}`);
      }

      if (order.status === OrderStatus.COMPLETED) {
        return { deliveredCount: 0, alreadyCompleted: true, customerId: order.customer_id, orderCode: order.order_code };
      }

      if (order.status !== OrderStatus.DELIVERING && order.status !== OrderStatus.PAID) {
        throw new Error(`INVALID_ORDER_STATE_FOR_DELIVERY:${order.status}`);
      }

      const reservedProxies = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM proxy_items
        WHERE reserved_order_id = ${orderId}
          AND status = 'RESERVED'
        FOR UPDATE
      `;

      if (reservedProxies.length !== order.quantity) {
        throw new Error(
          `RESERVED_PROXY_MISMATCH:expected=${order.quantity},actual=${reservedProxies.length}`
        );
      }

      const now = new Date();
      const updated = await tx.proxyItem.updateMany({
        where: {
          id: { in: reservedProxies.map((p) => p.id) },
          status: ProxyStatus.RESERVED,
          reservedOrderId: orderId
        },
        data: {
          status: ProxyStatus.DELIVERED,
          ownerId: order.customer_id,
          deliveredAt: now,
          reservedUntil: null
        }
      });

      if (updated.count !== order.quantity) {
        throw new Error(`ATOMIC_DELIVERY_COUNT_MISMATCH:${updated.count}`);
      }

      await tx.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.COMPLETED,
          deliveredAt: now
        }
      });

      await tx.outboxEvent.upsert({
        where: { idempotencyKey: `notify-delivery-${orderId}` },
        update: {},
        create: {
          aggregateType: 'Order',
          aggregateId: orderId,
          eventType: 'ORDER_DELIVERED_NOTIFICATION',
          idempotencyKey: `notify-delivery-${orderId}`,
          payload: {
            userId: order.customer_id,
            title: `Đơn hàng ${order.order_code} đã được giao`,
            message: `${order.quantity} proxy đã được cấp vào mục Proxy của tôi.`,
            type: 'SUCCESS'
          }
        }
      });

      return {
        deliveredCount: updated.count,
        alreadyCompleted: false,
        customerId: order.customer_id,
        orderCode: order.order_code
      };
    });

    if (!outcome.alreadyCompleted) {
      await this.redis.invalidatePublicCatalogCache();
      await this.audit.log({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: 'ORDER_DELIVERED',
        resourceType: 'Order',
        resourceId: orderId,
        metadata: {
          orderCode: outcome.orderCode,
          deliveredCount: outcome.deliveredCount
        }
      });
    }

    return { deliveredCount: outcome.deliveredCount, alreadyCompleted: outcome.alreadyCompleted };
  }

  /**
   * Releases an unpaid reservation once its reservation window expires.
   * Never touches PAYMENT_REPORTED, PAID, DELIVERING, or COMPLETED orders.
   */
  async processReservationExpiration(orderId: string): Promise<boolean> {
    const expired = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          reservation_expires_at: Date;
          order_code: string;
          fulfillment_mode: string;
          product_id: string | null;
          quantity: number;
        }>
      >`
        SELECT id, status, reservation_expires_at, order_code, fulfillment_mode, product_id, quantity
        FROM orders
        WHERE id = ${orderId}
        FOR UPDATE
      `;
      const order = rows[0];
      if (!order) return false;
      if (order.status !== OrderStatus.PENDING_PAYMENT) return false;
      if (order.reservation_expires_at.getTime() > Date.now()) return false;

      if (order.fulfillment_mode === 'MANUAL' && order.product_id) {
        await tx.product.update({
          where: { id: order.product_id },
          data: { manualStockCapacity: { increment: order.quantity } }
        });
      } else {
        await tx.proxyItem.updateMany({
          where: {
            reservedOrderId: orderId,
            status: ProxyStatus.RESERVED
          },
          data: {
            status: ProxyStatus.AVAILABLE,
            reservedOrderId: null,
            reservedUntil: null
          }
        });
      }

      await tx.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.EXPIRED,
          cancelledAt: new Date(),
          cancelReason: 'RESERVATION_TIMEOUT'
        }
      });

      return true;
    });

    if (expired) {
      await this.redis.invalidatePublicCatalogCache();
    }
    return expired;
  }

  async sweepExpiredReservationsAndProxies(): Promise<{ expiredOrders: number; expiredProxies: number }> {
    const staleOrders = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING_PAYMENT,
        reservationExpiresAt: { lt: new Date() }
      },
      select: { id: true },
      take: 200
    });

    let expiredOrders = 0;
    for (const o of staleOrders) {
      const done = await this.processReservationExpiration(o.id);
      if (done) expiredOrders++;
    }

    const expiredProxiesRes = await this.prisma.proxyItem.updateMany({
      where: {
        status: { in: [ProxyStatus.AVAILABLE, ProxyStatus.DELIVERED] },
        expiresAt: { lt: new Date() }
      },
      data: {
        status: ProxyStatus.EXPIRED
      }
    });

    if (expiredOrders > 0 || expiredProxiesRes.count > 0) {
      await this.redis.invalidatePublicCatalogCache();
    }

    return { expiredOrders, expiredProxies: expiredProxiesRes.count };
  }

  async processReportExport(exportJobId: string): Promise<void> {
    const job = await this.prisma.exportJob.findUnique({ where: { id: exportJobId } });
    if (!job || job.status === 'COMPLETED') return;

    await this.prisma.exportJob.update({
      where: { id: exportJobId },
      data: { status: 'PROCESSING' }
    });

    try {
      const orders = await this.prisma.order.findMany({
        where: { status: OrderStatus.COMPLETED },
        include: { customer: { select: { email: true, fullName: true } } },
        orderBy: { deliveredAt: 'desc' },
        take: 10000
      });

      const header = 'OrderCode,Country,Protocol,Type,Quantity,RevenueVND,CostVND,GrossProfitVND,CustomerEmail,DeliveredAt';
      const lines = orders.map((o) => {
        const profit = o.totalAmountVnd - o.totalCostVnd;
        return [
          o.orderCode,
          o.country,
          o.protocol,
          o.proxyType,
          o.quantity,
          o.totalAmountVnd,
          o.totalCostVnd,
          profit,
          `"${o.customer.email.replace(/"/g, '""')}"`,
          o.deliveredAt ? o.deliveredAt.toISOString() : ''
        ].join(',');
      });

      const relPath = await this.storage.saveExportFile(
        [header, ...lines].join('\n'),
        'revenue_report',
        'csv'
      );

      await this.prisma.exportJob.update({
        where: { id: exportJobId },
        data: {
          status: 'COMPLETED',
          filePath: relPath,
          completedAt: new Date()
        }
      });
    } catch (err) {
      await this.prisma.exportJob.update({
        where: { id: exportJobId },
        data: {
          status: 'FAILED',
          errorMessage: err instanceof Error ? err.message : 'EXPORT_FAILED',
          completedAt: new Date()
        }
      });
      throw err;
    }
  }

  async processNotification(payload: {
    userId: string;
    title: string;
    message: string;
    type?: string;
  }): Promise<void> {
    await this.prisma.notification.create({
      data: {
        userId: payload.userId,
        title: payload.title,
        message: payload.message,
        type: payload.type || 'INFO'
      }
    });
  }

  /**
   * Dispatches pending transactional outbox events to BullMQ queues reliably.
   */
  async dispatchOutboxBatch(): Promise<number> {
    const events = await this.prisma.outboxEvent.findMany({
      where: { status: OutboxStatus.PENDING },
      orderBy: { createdAt: 'asc' },
      take: 50
    });

    let processed = 0;
    for (const evt of events) {
      try {
        const payload = evt.payload as Record<string, unknown>;
        if (evt.eventType === 'RESERVATION_CREATED') {
          const delayMs = Number(payload.delayMs ?? 30 * 60 * 1000);
          await this.queues.enqueueReservationEvent(evt.aggregateId);
          await this.queues.enqueueReservationExpiration(evt.aggregateId, delayMs);
        } else if (evt.eventType === 'ORDER_DELIVERY_REQUESTED') {
          await this.queues.enqueueOrderDelivery(evt.aggregateId, String(payload.actorId ?? 'system'));
        } else if (evt.eventType === 'ORDER_DELIVERED_NOTIFICATION') {
          await this.queues.enqueueNotification({
            userId: String(payload.userId),
            title: String(payload.title),
            message: String(payload.message),
            type: String(payload.type ?? 'INFO'),
            dedupeKey: evt.idempotencyKey
          });
        }

        await this.prisma.outboxEvent.update({
          where: { id: evt.id },
          data: { status: OutboxStatus.PROCESSED, processedAt: new Date() }
        });
        processed++;
      } catch (error) {
        await this.prisma.outboxEvent.update({
          where: { id: evt.id },
          data: {
            attempts: { increment: 1 },
            status: evt.attempts + 1 >= 5 ? OutboxStatus.FAILED : OutboxStatus.PENDING,
            lastError: error instanceof Error ? error.message : 'OUTBOX_DISPATCH_ERROR'
          }
        });
      }
    }

    return processed;
  }
}
