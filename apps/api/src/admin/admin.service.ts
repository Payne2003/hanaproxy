import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional
} from '@nestjs/common';
import { COUNTRY_CODES, isValidCountryCode, parseProxyLine } from '@hanaproxy/shared';
import {
  AccountStatus,
  ImportBatchStatus,
  OrderStatus,
  PaymentSubmissionStatus,
  ProxyProtocol,
  ProxyStatus,
  ProxyType,
  TicketStatus,
  UserRole
} from '@prisma/client';
import os from 'node:os';
import { AuthService, AuthenticatedContext } from '../auth/auth.service';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { Proxy6Service } from '../common/proxy6.service';
import { RedisService } from '../common/redis.service';
import { StorageService } from '../common/storage.service';
import { PublicService } from '../public/public.service';
import { QueueService } from '../queues/queue.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly authService: AuthService,
    private readonly publicService: PublicService,
    private readonly queues: QueueService,
    @Optional() private readonly proxy6?: Proxy6Service
  ) {}

  async getDashboard() {
    const [
      totalCustomers,
      completedAgg,
      orderCountsRaw,
      inventoryByCountryRaw,
      expiredProxies,
      queueStats,
      readiness,
      paymentStatus,
      proxy6Status
    ] = await Promise.all([
      this.prisma.user.count({ where: { role: UserRole.CUSTOMER } }),
      this.prisma.order.aggregate({
        where: { status: OrderStatus.COMPLETED },
        _sum: { totalAmountVnd: true, totalCostVnd: true },
        _count: { _all: true }
      }),
      this.prisma.order.groupBy({
        by: ['status'],
        _count: { _all: true }
      }),
      this.prisma.proxyItem.groupBy({
        by: ['country', 'status'],
        _count: { _all: true }
      }),
      this.prisma.proxyItem.count({ where: { status: ProxyStatus.EXPIRED } }),
      this.queues.getAllQueueStats(),
      this.publicService.checkReadiness(),
      this.publicService.getPaymentConfigStatus(),
      this.proxy6
        ? this.proxy6.getAccountStatus()
        : Promise.resolve({
            configured: false,
            source: 'none' as const,
            maskedKey: null,
            connected: false,
            userId: null,
            balance: null,
            currency: null,
            error: null
          })
    ]);

    const orderCounts: Record<string, number> = {};
    for (const row of orderCountsRaw) {
      orderCounts[row.status] = row._count._all;
    }

    const countrySet = new Set<string>(COUNTRY_CODES);
    for (const r of inventoryByCountryRaw) {
      countrySet.add(r.country.toUpperCase());
    }

    const inventoryByCountry = Array.from(countrySet).map((code) => {
      const rows = inventoryByCountryRaw.filter((r) => r.country === code);
      const get = (st: ProxyStatus) => rows.find((r) => r.status === st)?._count._all ?? 0;
      return {
        country: code,
        available: get(ProxyStatus.AVAILABLE),
        reserved: get(ProxyStatus.RESERVED),
        delivered: get(ProxyStatus.DELIVERED),
        expired: get(ProxyStatus.EXPIRED),
        disabled: get(ProxyStatus.DISABLED)
      };
    });

    const totalRevenueVnd = completedAgg._sum.totalAmountVnd ?? 0;
    const totalCostVnd = completedAgg._sum.totalCostVnd ?? 0;
    const grossProfitVnd = totalRevenueVnd - totalCostVnd;
    const totalAvailableInventory = inventoryByCountry.reduce((s, c) => s + c.available, 0);

    const mem = process.memoryUsage();
    return {
      kpis: {
        totalCustomers,
        totalRevenueVnd,
        totalCostVnd,
        grossProfitVnd,
        totalAvailableInventory,
        pendingPaymentOrders: orderCounts[OrderStatus.PENDING_PAYMENT] ?? 0,
        pendingConfirmationOrders: orderCounts[OrderStatus.PAYMENT_REPORTED] ?? 0,
        pendingDeliveryOrders:
          (orderCounts[OrderStatus.PAID] ?? 0) + (orderCounts[OrderStatus.DELIVERING] ?? 0),
        completedOrders: orderCounts[OrderStatus.COMPLETED] ?? 0,
        expiredProxies
      },
      inventoryByCountry,
      queues: queueStats,
      paymentConfigured: paymentStatus.configured,
      proxy6Status,
      serverHealth: {
        ...readiness,
        memoryRssMb: Math.round(mem.rss / 1024 / 1024),
        heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
        loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
        nodeVersion: process.version
      }
    };
  }

  // ===== PRODUCTS =====
  async listProducts() {
    return this.prisma.product.findMany({
      orderBy: [{ country: 'asc' }, { salePriceVnd: 'asc' }]
    });
  }

  async createProduct(
    auth: AuthenticatedContext,
    data: {
      country: string;
      name: string;
      slug: string;
      protocol: ProxyProtocol;
      proxyType: ProxyType;
      durationDays: number;
      costPriceVnd: number;
      salePriceVnd: number;
      manualStockCapacity?: number;
      proxy6Enabled?: boolean;
      proxy6Version?: number;
      description: string;
      features?: string[];
      isActive?: boolean;
    }
  ) {
    const normalizedCountry = data.country.trim().toUpperCase();
    if (!isValidCountryCode(normalizedCountry)) {
      throw new BadRequestException('INVALID_COUNTRY');
    }

    const normalizedSlug = data.slug.toLowerCase();
    const duplicate = await this.prisma.product.findUnique({ where: { slug: normalizedSlug } });
    if (duplicate) {
      throw new ConflictException(
        `Mã slug "${normalizedSlug}" đã tồn tại. Vui lòng nhập slug khác (ví dụ: ${normalizedSlug}-2).`
      );
    }

    const p6Ver = [3, 4, 6].includes(data.proxy6Version ?? 4) ? (data.proxy6Version ?? 4) : 4;

    const created = await this.prisma.product.create({
      data: {
        country: normalizedCountry,
        name: data.name,
        slug: normalizedSlug,
        protocol: data.protocol,
        proxyType: data.proxyType,
        durationDays: data.durationDays,
        costPriceVnd: data.costPriceVnd,
        salePriceVnd: data.salePriceVnd,
        manualStockCapacity: data.manualStockCapacity ?? 0,
        proxy6Enabled: data.proxy6Enabled ?? false,
        proxy6Version: p6Ver,
        description: data.description,
        features: data.features ?? [],
        isActive: data.isActive ?? true
      }
    });
    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_PRODUCT_CREATED',
      resourceType: 'Product',
      resourceId: created.id,
      metadata: {
        country: created.country,
        salePriceVnd: created.salePriceVnd,
        manualStockCapacity: created.manualStockCapacity,
        proxy6Enabled: created.proxy6Enabled,
        proxy6Version: created.proxy6Version
      }
    });
    return created;
  }

  async updateProduct(
    auth: AuthenticatedContext,
    id: string,
    data: Partial<{
      country: string;
      name: string;
      protocol: ProxyProtocol;
      proxyType: ProxyType;
      durationDays: number;
      costPriceVnd: number;
      salePriceVnd: number;
      manualStockCapacity: number;
      proxy6Enabled: boolean;
      proxy6Version: number;
      description: string;
      features: string[];
      isActive: boolean;
    }>
  ) {
    const existing = await this.prisma.product.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('PRODUCT_NOT_FOUND');

    const patchData = {
      ...data,
      ...(data.country ? { country: data.country.trim().toUpperCase() } : {}),
      ...(data.proxy6Version !== undefined
        ? { proxy6Version: [3, 4, 6].includes(data.proxy6Version) ? data.proxy6Version : 4 }
        : {})
    };

    const updated = await this.prisma.product.update({
      where: { id },
      data: patchData
    });
    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_PRODUCT_UPDATED',
      resourceType: 'Product',
      resourceId: id,
      metadata: {
        beforePrice: existing.salePriceVnd,
        afterPrice: updated.salePriceVnd,
        beforeManualStock: existing.manualStockCapacity,
        afterManualStock: updated.manualStockCapacity,
        proxy6Enabled: updated.proxy6Enabled,
        proxy6Version: updated.proxy6Version,
        isActive: updated.isActive
      }
    });
    return updated;
  }

  async deleteProduct(auth: AuthenticatedContext, id: string) {
    const existing = await this.prisma.product.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('PRODUCT_NOT_FOUND');

    const activeOrders = await this.prisma.order.count({
      where: {
        productId: id,
        status: { in: [OrderStatus.PENDING_PAYMENT, OrderStatus.PAYMENT_REPORTED, OrderStatus.PAID, OrderStatus.DELIVERING] }
      }
    });
    if (activeOrders > 0) {
      throw new ConflictException(
        'Không thể xóa gói sản phẩm đang có đơn hàng chưa hoàn tất. Hãy Tạm khóa gói thay vì xóa.'
      );
    }

    await this.prisma.product.delete({ where: { id } });
    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_PRODUCT_DELETED',
      resourceType: 'Product',
      resourceId: id,
      metadata: { slug: existing.slug, country: existing.country, name: existing.name }
    });
    return { ok: true, id };
  }

  // ===== INVENTORY =====
  async listInventory(filters: {
    country?: string;
    status?: ProxyStatus;
    protocol?: ProxyProtocol;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(10, filters.pageSize ?? 50));
    const where = {
      ...(filters.country ? { country: filters.country.trim().toUpperCase() } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.protocol ? { protocol: filters.protocol } : {})
    };

    const [total, items] = await Promise.all([
      this.prisma.proxyItem.count({ where }),
      this.prisma.proxyItem.findMany({
        where,
        select: {
          id: true,
          country: true,
          host: true,
          port: true,
          ipVersion: true,
          protocol: true,
          proxyType: true,
          costPriceVnd: true,
          salePriceVnd: true,
          status: true,
          reservedOrderId: true,
          ownerId: true,
          deliveredAt: true,
          expiresAt: true,
          createdAt: true
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);

    return { total, page, pageSize, items };
  }

  async updateInventoryItem(
    auth: AuthenticatedContext,
    id: string,
    patch: { status?: ProxyStatus; costPriceVnd?: number; salePriceVnd?: number }
  ) {
    const item = await this.prisma.proxyItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('PROXY_NOT_FOUND');

    // Never allow reverting a DELIVERED or RESERVED proxy directly via ad-hoc patch
    if (
      patch.status &&
      (item.status === ProxyStatus.DELIVERED || item.status === ProxyStatus.RESERVED) &&
      patch.status === ProxyStatus.AVAILABLE
    ) {
      throw new ConflictException('CANNOT_REOPEN_ALLOCATED_PROXY');
    }

    const updated = await this.prisma.proxyItem.update({
      where: { id },
      data: {
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.costPriceVnd !== undefined ? { costPriceVnd: patch.costPriceVnd } : {}),
        ...(patch.salePriceVnd !== undefined ? { salePriceVnd: patch.salePriceVnd } : {})
      },
      select: {
        id: true,
        country: true,
        host: true,
        port: true,
        status: true,
        costPriceVnd: true,
        salePriceVnd: true
      }
    });
    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_INVENTORY_ITEM_UPDATED',
      resourceType: 'ProxyItem',
      resourceId: id,
      metadata: { beforeStatus: item.status, afterStatus: updated.status }
    });
    return updated;
  }

  // ===== TXT IMPORT =====
  async previewTxtImport(buffer: Buffer) {
    if (buffer.length === 0) throw new BadRequestException('EMPTY_TXT_FILE');
    if (buffer.includes(0x00)) throw new BadRequestException('INVALID_TEXT_ENCODING');

    const lines = buffer.toString('utf8').split(/\r?\n/);
    let totalNonEmpty = 0;
    let validCount = 0;
    let invalidCount = 0;
    let duplicateInFile = 0;

    const seenFingerprints = new Set<string>();
    const fingerprintsToCheck: string[] = [];
    const previewRows: Array<{
      lineNumber: number;
      host: string;
      port: number;
      ipVersion: number;
      usernameMasked: string;
    }> = [];
    const invalidSamples: Array<{ lineNumber: number; error: string }> = [];

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (!raw.trim()) continue;
      totalNonEmpty++;
      const parsed = parseProxyLine(raw, i + 1);
      if (!parsed.ok) {
        invalidCount++;
        if (invalidSamples.length < 30) {
          invalidSamples.push({ lineNumber: parsed.lineNumber, error: parsed.error });
        }
        continue;
      }

      validCount++;
      const fp = this.crypto.credentialFingerprint(
        parsed.data.host,
        parsed.data.port,
        parsed.data.username,
        parsed.data.password
      );
      if (seenFingerprints.has(fp)) {
        duplicateInFile++;
        continue;
      }
      seenFingerprints.add(fp);
      if (fingerprintsToCheck.length < 5000) {
        fingerprintsToCheck.push(fp);
      }
      if (previewRows.length < 25) {
        previewRows.push({
          lineNumber: parsed.data.lineNumber,
          host: parsed.data.host,
          port: parsed.data.port,
          ipVersion: parsed.data.ipVersion,
          usernameMasked:
            parsed.data.username.length > 3
              ? `${parsed.data.username.slice(0, 3)}***`
              : '***'
        });
      }
    }

    let duplicateInDb = 0;
    if (fingerprintsToCheck.length > 0) {
      duplicateInDb = await this.prisma.proxyItem.count({
        where: { credentialFingerprint: { in: fingerprintsToCheck } }
      });
    }

    return {
      totalLines: totalNonEmpty,
      validLines: validCount,
      invalidLines: invalidCount,
      duplicateInFile,
      duplicateInDb,
      estimatedNewImports: Math.max(0, seenFingerprints.size - duplicateInDb),
      previewRows,
      invalidSamples
    };
  }

  async createTxtImportBatch(
    auth: AuthenticatedContext,
    input: {
      buffer: Buffer;
      originalFileName: string;
      country: string;
      protocol: ProxyProtocol;
      proxyType: ProxyType;
      costPriceVnd: number;
      salePriceVnd: number;
      expiresAt?: Date | null;
    },
    meta: { ipAddress?: string; userAgent?: string }
  ) {
    if (input.costPriceVnd < 0 || input.salePriceVnd <= 0) {
      throw new BadRequestException('INVALID_PRICING');
    }
    const normalizedCountry = input.country.trim().toUpperCase();
    if (!isValidCountryCode(normalizedCountry)) {
      throw new BadRequestException('INVALID_COUNTRY');
    }

    const saved = await this.storage.savePrivateTxt(input.buffer, input.originalFileName);
    const batch = await this.prisma.importBatch.create({
      data: {
        uploadedById: auth.user.id,
        country: normalizedCountry,
        originalFileName: saved.sanitizedName,
        storedFilePath: saved.relativePath,
        protocol: input.protocol,
        proxyType: input.proxyType,
        costPriceVnd: input.costPriceVnd,
        salePriceVnd: input.salePriceVnd,
        expiresAt: input.expiresAt ?? null,
        status: ImportBatchStatus.PENDING
      }
    });

    await this.queues.enqueueInventoryImport(batch.id);
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_TXT_IMPORT_QUEUED',
      resourceType: 'ImportBatch',
      resourceId: batch.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        country: batch.country,
        originalFileName: batch.originalFileName,
        protocol: batch.protocol,
        proxyType: batch.proxyType
      }
    });

    return batch;
  }

  async listImportBatches() {
    return this.prisma.importBatch.findMany({
      include: {
        uploadedBy: { select: { id: true, email: true, fullName: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 100
    });
  }

  async getImportBatch(id: string) {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id },
      include: {
        uploadedBy: { select: { id: true, email: true, fullName: true } }
      }
    });
    if (!batch) throw new NotFoundException('IMPORT_BATCH_NOT_FOUND');
    return batch;
  }

  // ===== ORDERS, PAYMENTS & MANUAL / PROXY6 FULFILLMENT =====
  async listOrders(status?: OrderStatus) {
    return this.prisma.order.findMany({
      where: status ? { status } : undefined,
      include: {
        customer: { select: { id: true, email: true, fullName: true } },
        paymentSubmissions: {
          orderBy: { createdAt: 'desc' },
          take: 3
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 200
    });
  }

  async listPayments(status?: PaymentSubmissionStatus) {
    return this.prisma.paymentSubmission.findMany({
      where: status ? { status } : undefined,
      include: {
        order: {
          select: {
            id: true,
            orderCode: true,
            transferContent: true,
            country: true,
            quantity: true,
            totalAmountVnd: true,
            fulfillmentMode: true,
            proxy6Version: true,
            status: true,
            paymentSnapshot: true,
            createdAt: true
          }
        },
        customer: { select: { id: true, email: true, fullName: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 200
    });
  }

  /**
   * Super Admin confirms real bank receipt ("Xác nhận thanh toán").
   * - For PROXY6 orders: 1-click auto-fulfillment! Transitions PAYMENT_REPORTED -> DELIVERING
   *   and immediately dispatches BullMQ `order-delivery` job to buy & deliver from Proxy6.
   * - For INVENTORY / MANUAL orders: transitions PAYMENT_REPORTED -> PAID (or auto-delivers if autoDeliver=true).
   * Idempotent if already PAID / DELIVERING / COMPLETED.
   */
  async confirmOrderPayment(
    auth: AuthenticatedContext,
    orderId: string,
    reviewNote?: string,
    meta?: { ipAddress?: string; userAgent?: string; autoDeliver?: boolean }
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; status: string; order_code: string; fulfillment_mode: string }>
      >`
        SELECT id, status, order_code, fulfillment_mode FROM orders WHERE id = ${orderId} FOR UPDATE
      `;
      const order = rows[0];
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');

      if (
        order.status === OrderStatus.PAID ||
        order.status === OrderStatus.DELIVERING ||
        order.status === OrderStatus.COMPLETED
      ) {
        return {
          idempotent: true,
          autoDispatch: false,
          fulfillmentMode: order.fulfillment_mode,
          status: order.status as OrderStatus,
          orderCode: order.order_code
        };
      }
      if (order.status !== OrderStatus.PAYMENT_REPORTED) {
        throw new ConflictException(`CANNOT_CONFIRM_PAYMENT_IN_STATE:${order.status}`);
      }

      const now = new Date();
      // 1-click auto-buy & deliver for PROXY6 orders (and optional autoDeliver for INVENTORY)
      const shouldAutoDeliver =
        order.fulfillment_mode === 'PROXY6' ||
        (order.fulfillment_mode === 'INVENTORY' && Boolean(meta?.autoDeliver));
      const nextStatus = shouldAutoDeliver ? OrderStatus.DELIVERING : OrderStatus.PAID;

      await tx.order.update({
        where: { id: orderId },
        data: {
          status: nextStatus,
          paidAt: now,
          fulfillmentError: null
        }
      });

      await tx.paymentSubmission.updateMany({
        where: { orderId, status: PaymentSubmissionStatus.REPORTED },
        data: {
          status: PaymentSubmissionStatus.CONFIRMED,
          reviewedById: auth.user.id,
          reviewedAt: now,
          reviewNote: reviewNote?.trim().slice(0, 500) || 'Đã xác nhận nhận đủ tiền chuyển khoản'
        }
      });

      if (shouldAutoDeliver) {
        await tx.outboxEvent.upsert({
          where: { idempotencyKey: `deliver-${orderId}` },
          update: {},
          create: {
            aggregateType: 'Order',
            aggregateId: orderId,
            eventType: 'ORDER_DELIVERY_REQUESTED',
            idempotencyKey: `deliver-${orderId}`,
            payload: {
              orderId,
              actorId: auth.user.id
            }
          }
        });
      }

      return {
        idempotent: false,
        autoDispatch: shouldAutoDeliver,
        fulfillmentMode: order.fulfillment_mode,
        status: nextStatus,
        orderCode: order.order_code
      };
    });

    if (!result.idempotent) {
      if (result.autoDispatch) {
        try {
          await this.queues.enqueueOrderDelivery(orderId, auth.user.id);
        } catch {
          // Outbox poller guarantees reliable dispatch
        }
      }

      await this.audit.log({
        actorId: auth.user.id,
        actorRole: auth.user.role,
        action: 'ADMIN_PAYMENT_CONFIRMED',
        resourceType: 'Order',
        resourceId: orderId,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        metadata: {
          orderCode: result.orderCode,
          reviewNote,
          fulfillmentMode: result.fulfillmentMode,
          autoDeliverQueued: result.autoDispatch
        }
      });
    }

    return { ok: true, ...result };
  }

  async rejectOrderPayment(
    auth: AuthenticatedContext,
    orderId: string,
    input: { reason: string; cancelOrder?: boolean },
    meta?: { ipAddress?: string; userAgent?: string }
  ) {
    if (!input.reason.trim()) {
      throw new BadRequestException('REJECTION_REASON_REQUIRED');
    }

    const updatedOrder = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
      if (order.status !== OrderStatus.PAYMENT_REPORTED) {
        throw new ConflictException(`CANNOT_REJECT_PAYMENT_IN_STATE:${order.status}`);
      }

      const now = new Date();
      await tx.paymentSubmission.updateMany({
        where: { orderId, status: PaymentSubmissionStatus.REPORTED },
        data: {
          status: PaymentSubmissionStatus.REJECTED,
          reviewedById: auth.user.id,
          reviewedAt: now,
          reviewNote: input.reason.trim().slice(0, 500)
        }
      });

      if (input.cancelOrder) {
        if (order.fulfillmentMode === 'MANUAL') {
          if (order.productId) {
            await tx.product.update({
              where: { id: order.productId },
              data: { manualStockCapacity: { increment: order.quantity } }
            });
          }
        } else if (order.fulfillmentMode === 'INVENTORY') {
          await tx.proxyItem.updateMany({
            where: { reservedOrderId: orderId, status: ProxyStatus.RESERVED },
            data: { status: ProxyStatus.AVAILABLE, reservedOrderId: null, reservedUntil: null }
          });
        }
        return tx.order.update({
          where: { id: orderId },
          data: {
            status: OrderStatus.CANCELLED,
            cancelledAt: now,
            cancelReason: input.reason.trim().slice(0, 500)
          }
        });
      }

      return tx.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.PENDING_PAYMENT }
      });
    });

    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_PAYMENT_REJECTED',
      resourceType: 'Order',
      resourceId: orderId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: { reason: input.reason, cancelled: Boolean(input.cancelOrder) }
    });

    return { ok: true, status: updatedOrder.status };
  }

  /**
   * Super Admin clicks "Xác nhận giao Proxy".
   * - INVENTORY / PROXY6 orders (without proxyLines override): atomically transitions PAID -> DELIVERING,
   *   records Transactional Outbox event, and dispatches idempotent BullMQ `order-delivery` job.
   * - MANUAL orders (or PROXY6 manual fallback when proxyLines is supplied): parses & validates the exact
   *   `order.quantity` real proxy lines provided by Super Admin, encrypts credentials with AES-256-GCM,
   *   atomically inserts DELIVERED ProxyItems for the customer, and marks Order COMPLETED.
   */
  async confirmOrderDelivery(
    auth: AuthenticatedContext,
    orderId: string,
    input?: { proxyLines?: string; costPriceVnd?: number; expiresAt?: string },
    meta?: { ipAddress?: string; userAgent?: string }
  ) {
    const transition = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          order_code: string;
          customer_id: string;
          country: string;
          protocol: ProxyProtocol;
          proxy_type: ProxyType;
          quantity: number;
          unit_cost_vnd: number;
          unit_price_vnd: number;
          fulfillment_mode: string;
          product_id: string | null;
        }>
      >`
        SELECT id, status, order_code, customer_id, country, protocol, proxy_type,
               quantity, unit_cost_vnd, unit_price_vnd, fulfillment_mode, product_id
        FROM orders
        WHERE id = ${orderId}
        FOR UPDATE
      `;
      const order = rows[0];
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');

      if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.DELIVERING) {
        return {
          mode: order.fulfillment_mode,
          alreadyQueued: true,
          status: order.status as OrderStatus,
          orderCode: order.order_code,
          customerId: order.customer_id,
          deliveredCount: order.quantity
        };
      }

      if (order.status !== OrderStatus.PAID) {
        throw new ConflictException(`ORDER_MUST_BE_PAID_BEFORE_DELIVERY:${order.status}`);
      }

      const hasManualOverrideLines = Boolean(input?.proxyLines?.trim());
      if (order.fulfillment_mode === 'MANUAL' || (order.fulfillment_mode === 'PROXY6' && hasManualOverrideLines)) {
        const rawText = input?.proxyLines?.trim() ?? '';
        if (!rawText) {
          throw new BadRequestException('MANUAL_PROXY_LINES_REQUIRED');
        }

        const rawLines = rawText.split(/\r?\n/);
        const parsedItems: Array<{
          host: string;
          port: number;
          ipVersion: number;
          username: string;
          password: string;
          fingerprint: string;
        }> = [];
        const invalidErrors: string[] = [];
        const seenFingerprints = new Set<string>();

        for (let i = 0; i < rawLines.length; i++) {
          const line = rawLines[i].trim();
          if (!line) continue;
          const parsed = parseProxyLine(line, i + 1);
          if (!parsed.ok) {
            invalidErrors.push(`line ${parsed.lineNumber}: ${parsed.error}`);
            continue;
          }
          const fp = this.crypto.credentialFingerprint(
            parsed.data.host,
            parsed.data.port,
            parsed.data.username,
            parsed.data.password
          );
          if (seenFingerprints.has(fp)) {
            throw new BadRequestException('DUPLICATE_PROXY_LINES_IN_SUBMISSION');
          }
          seenFingerprints.add(fp);
          parsedItems.push({
            host: parsed.data.host,
            port: parsed.data.port,
            ipVersion: parsed.data.ipVersion,
            username: parsed.data.username,
            password: parsed.data.password,
            fingerprint: fp
          });
        }

        if (invalidErrors.length > 0) {
          throw new BadRequestException(`INVALID_PROXY_LINES: ${invalidErrors.slice(0, 5).join(', ')}`);
        }

        if (parsedItems.length !== order.quantity) {
          throw new BadRequestException(
            `PROXY_COUNT_MISMATCH: expected ${order.quantity}, got ${parsedItems.length}`
          );
        }

        const existingCount = await tx.proxyItem.count({
          where: { credentialFingerprint: { in: parsedItems.map((p) => p.fingerprint) } }
        });
        if (existingCount > 0) {
          throw new ConflictException('PROXY_ALREADY_EXISTS_IN_SYSTEM');
        }

        const now = new Date();
        let expiresAt: Date;
        if (input?.expiresAt && input.expiresAt.trim()) {
          const parsedDate = new Date(input.expiresAt.trim());
          if (Number.isNaN(parsedDate.getTime())) {
            throw new BadRequestException('INVALID_EXPIRATION_DATE');
          }
          expiresAt = parsedDate;
        } else {
          let durationDays = 30;
          if (order.product_id) {
            const product = await tx.product.findUnique({
              where: { id: order.product_id },
              select: { durationDays: true }
            });
            if (product?.durationDays) {
              durationDays = product.durationDays;
            }
          }
          expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
        }

        const unitCostVnd =
          typeof input?.costPriceVnd === 'number' &&
          Number.isInteger(input.costPriceVnd) &&
          input.costPriceVnd >= 0
            ? input.costPriceVnd
            : order.unit_cost_vnd;
        const totalCostVnd = unitCostVnd * order.quantity;

        await tx.proxyItem.createMany({
          data: parsedItems.map((item) => ({
            country: order.country,
            host: item.host,
            port: item.port,
            ipVersion: item.ipVersion,
            usernameEncrypted: this.crypto.encrypt(item.username),
            passwordEncrypted: this.crypto.encrypt(item.password),
            credentialFingerprint: item.fingerprint,
            protocol: order.protocol,
            proxyType: order.proxy_type,
            costPriceVnd: unitCostVnd,
            salePriceVnd: order.unit_price_vnd,
            status: ProxyStatus.DELIVERED,
            reservedOrderId: order.id,
            ownerId: order.customer_id,
            deliveredAt: now,
            expiresAt
          }))
        });

        await tx.order.update({
          where: { id: order.id },
          data: {
            status: OrderStatus.COMPLETED,
            deliveredAt: now,
            unitCostVnd,
            totalCostVnd
          }
        });

        await tx.outboxEvent.upsert({
          where: { idempotencyKey: `delivered-notif-${orderId}` },
          update: {},
          create: {
            aggregateType: 'Order',
            aggregateId: orderId,
            eventType: 'ORDER_DELIVERED_NOTIFICATION',
            idempotencyKey: `delivered-notif-${orderId}`,
            payload: {
              orderId,
              orderCode: order.order_code,
              customerId: order.customer_id,
              quantity: order.quantity
            }
          }
        });

        return {
          mode: 'MANUAL',
          alreadyQueued: false,
          status: OrderStatus.COMPLETED,
          orderCode: order.order_code,
          customerId: order.customer_id,
          deliveredCount: order.quantity
        };
      }

      await tx.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.DELIVERING }
      });

      await tx.outboxEvent.upsert({
        where: { idempotencyKey: `deliver-${orderId}` },
        update: {},
        create: {
          aggregateType: 'Order',
          aggregateId: orderId,
          eventType: 'ORDER_DELIVERY_REQUESTED',
          idempotencyKey: `deliver-${orderId}`,
          payload: {
            orderId,
            actorId: auth.user.id
          }
        }
      });

      return {
        mode: 'INVENTORY',
        alreadyQueued: false,
        status: OrderStatus.DELIVERING,
        orderCode: order.order_code,
        customerId: order.customer_id,
        deliveredCount: order.quantity
      };
    });

    if (!transition.alreadyQueued) {
      if (transition.mode === 'MANUAL') {
        await this.redis.invalidatePublicCatalogCache();
        try {
          await this.queues.enqueueNotification({
            userId: transition.customerId,
            title: `Đơn hàng ${transition.orderCode} đã được giao Proxy`,
            message: `Bạn đã nhận ${transition.deliveredCount} proxy. Mở mục Proxy của tôi để sao chép hoặc tải TXT.`,
            type: 'ORDER_DELIVERED',
            dedupeKey: `notif-delivered-${orderId}`
          });
        } catch {
          // Non-fatal; outbox event recorded
        }

        await this.audit.log({
          actorId: auth.user.id,
          actorRole: auth.user.role,
          action: 'ADMIN_MANUAL_DELIVERY_COMPLETED',
          resourceType: 'Order',
          resourceId: orderId,
          ipAddress: meta?.ipAddress,
          userAgent: meta?.userAgent,
          metadata: {
            orderCode: transition.orderCode,
            deliveredCount: transition.deliveredCount,
            fulfillmentMode: 'MANUAL'
          }
        });
      } else {
        try {
          await this.queues.enqueueOrderDelivery(orderId, auth.user.id);
        } catch {
          // Outbox poller ensures reliable dispatch
        }

        await this.audit.log({
          actorId: auth.user.id,
          actorRole: auth.user.role,
          action: 'ADMIN_DELIVERY_CONFIRMED',
          resourceType: 'Order',
          resourceId: orderId,
          ipAddress: meta?.ipAddress,
          userAgent: meta?.userAgent,
          metadata: { orderCode: transition.orderCode }
        });
      }
    }

    return {
      ok: true,
      status: transition.status,
      alreadyQueued: transition.alreadyQueued,
      deliveredCount: transition.mode === 'MANUAL' ? transition.deliveredCount : undefined
    };
  }

  // ===== CUSTOMERS (NO ROLE ESCALATION ALLOWED FROM FRONTEND) =====
  async listCustomers() {
    const users = await this.prisma.user.findMany({
      where: { role: UserRole.CUSTOMER },
      select: {
        id: true,
        email: true,
        emailVerified: true,
        fullName: true,
        avatarUrl: true,
        status: true,
        lastLoginAt: true,
        createdAt: true,
        _count: {
          select: {
            orders: true,
            ownedProxies: true
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 200
    });
    return users;
  }

  async updateCustomerStatus(
    auth: AuthenticatedContext,
    customerId: string,
    status: AccountStatus
  ) {
    const target = await this.prisma.user.findUnique({ where: { id: customerId } });
    if (!target) throw new NotFoundException('CUSTOMER_NOT_FOUND');
    if (target.role === UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('CANNOT_MODIFY_SUPER_ADMIN_HERE');
    }

    const updated = await this.prisma.user.update({
      where: { id: customerId },
      data: { status },
      select: { id: true, email: true, status: true, role: true }
    });

    if (status === AccountStatus.SUSPENDED) {
      await this.prisma.session.updateMany({
        where: { userId: customerId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
    }

    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_CUSTOMER_STATUS_UPDATED',
      resourceType: 'User',
      resourceId: customerId,
      metadata: { beforeStatus: target.status, afterStatus: status }
    });

    return updated;
  }

  // ===== REVENUE & EXPORTS =====
  async getRevenueReport() {
    const byCountryRaw = await this.prisma.order.groupBy({
      by: ['country'],
      where: { status: OrderStatus.COMPLETED },
      _sum: {
        totalAmountVnd: true,
        totalCostVnd: true,
        quantity: true
      },
      _count: { _all: true }
    });

    const countrySet = new Set<string>(COUNTRY_CODES);
    for (const r of byCountryRaw) {
      countrySet.add(r.country.toUpperCase());
    }

    const byCountry = Array.from(countrySet).map((code) => {
      const row = byCountryRaw.find((r) => r.country === code);
      const revenueVnd = row?._sum.totalAmountVnd ?? 0;
      const costVnd = row?._sum.totalCostVnd ?? 0;
      const grossProfitVnd = revenueVnd - costVnd;
      return {
        country: code,
        completedOrders: row?._count._all ?? 0,
        proxiesSold: row?._sum.quantity ?? 0,
        revenueVnd,
        costVnd,
        grossProfitVnd,
        marginPercent: revenueVnd > 0 ? Number(((grossProfitVnd / revenueVnd) * 100).toFixed(1)) : 0
      };
    });

    const totalRevenueVnd = byCountry.reduce((s, r) => s + r.revenueVnd, 0);
    const totalCostVnd = byCountry.reduce((s, r) => s + r.costVnd, 0);
    const totalGrossProfitVnd = totalRevenueVnd - totalCostVnd;

    const recentExports = await this.prisma.exportJob.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20
    });

    return {
      totals: {
        totalRevenueVnd,
        totalCostVnd,
        totalGrossProfitVnd,
        marginPercent:
          totalRevenueVnd > 0
            ? Number(((totalGrossProfitVnd / totalRevenueVnd) * 100).toFixed(1))
            : 0
      },
      byCountry,
      recentExports
    };
  }

  async requestRevenueExport(auth: AuthenticatedContext) {
    const exportJob = await this.prisma.exportJob.create({
      data: {
        requestedById: auth.user.id,
        exportType: 'REVENUE_CSV'
      }
    });
    await this.queues.enqueueReportExport(exportJob.id);
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_REVENUE_EXPORT_REQUESTED',
      resourceType: 'ExportJob',
      resourceId: exportJob.id
    });
    return exportJob;
  }

  async downloadExportFile(exportId: string) {
    const job = await this.prisma.exportJob.findUnique({ where: { id: exportId } });
    if (!job || job.status !== 'COMPLETED' || !job.filePath) {
      throw new NotFoundException('EXPORT_NOT_READY');
    }
    const buffer = await this.storage.readPrivateFile(job.filePath);
    return { buffer, filename: `buyproxy-${job.exportType.toLowerCase()}-${job.id.slice(0, 8)}.csv` };
  }

  // ===== SUPPORT =====
  async listSupportTickets() {
    return this.prisma.supportTicket.findMany({
      include: {
        messages: { orderBy: { createdAt: 'asc' } }
      },
      orderBy: { updatedAt: 'desc' },
      take: 100
    });
  }

  async replySupportTicket(auth: AuthenticatedContext, ticketId: string, body: string) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new NotFoundException('TICKET_NOT_FOUND');

    const msg = await this.prisma.supportMessage.create({
      data: {
        ticketId,
        senderId: auth.user.id,
        senderRole: 'SUPER_ADMIN',
        body: body.trim().slice(0, 4000)
      }
    });

    await this.prisma.supportTicket.update({
      where: { id: ticketId },
      data: { status: TicketStatus.IN_PROGRESS, updatedAt: new Date() }
    });

    return msg;
  }

  async updateTicketStatus(ticketId: string, status: TicketStatus) {
    return this.prisma.supportTicket.update({
      where: { id: ticketId },
      data: { status }
    });
  }

  // ===== PAYMENT & STATIC QR SETTINGS (REQUIRES STEP-UP MFA RE-AUTH) =====
  async getPaymentSettings() {
    return this.publicService.getPaymentConfigStatus();
  }

  async updatePaymentSettings(
    auth: AuthenticatedContext,
    input: {
      bankName: string;
      bankAccountNumber: string;
      bankAccountHolder: string;
      paymentInstructions: string;
      reservationTtlMinutes: number;
      mfaCode?: string;
    },
    meta: { ipAddress?: string; userAgent?: string }
  ) {
    if (!auth.reauthValid) {
      this.authService.assertInlineMfaCode(auth.user, input.mfaCode);
    }

    const before = await this.publicService.getOrCreatePaymentConfig();
    const updated = await this.prisma.paymentConfig.update({
      where: { id: 'default' },
      data: {
        bankName: input.bankName.trim().slice(0, 120),
        bankAccountNumber: input.bankAccountNumber.trim().slice(0, 60),
        bankAccountHolder: input.bankAccountHolder.trim().slice(0, 120),
        paymentInstructions: input.paymentInstructions.trim().slice(0, 1000),
        reservationTtlMinutes: Math.min(180, Math.max(5, input.reservationTtlMinutes)),
        updatedById: auth.user.id
      }
    });

    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_PAYMENT_SETTINGS_UPDATED',
      resourceType: 'PaymentConfig',
      resourceId: 'default',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        before: {
          bankName: before.bankName,
          bankAccountNumber: before.bankAccountNumber,
          bankAccountHolder: before.bankAccountHolder
        },
        after: {
          bankName: updated.bankName,
          bankAccountNumber: updated.bankAccountNumber,
          bankAccountHolder: updated.bankAccountHolder
        }
      }
    });

    return this.publicService.getPaymentConfigStatus();
  }

  async uploadPaymentQrImage(
    auth: AuthenticatedContext,
    buffer: Buffer,
    mfaCode: string | undefined,
    meta: { ipAddress?: string; userAgent?: string }
  ) {
    if (!auth.reauthValid) {
      this.authService.assertInlineMfaCode(auth.user, mfaCode);
    }

    const saved = await this.storage.saveValidatedImage('qr', buffer, 5 * 1024 * 1024);
    await this.publicService.getOrCreatePaymentConfig();
    await this.prisma.paymentConfig.update({
      where: { id: 'default' },
      data: {
        uploadedQrPath: saved.relativePath,
        uploadedQrMime: saved.mimeType,
        updatedById: auth.user.id
      }
    });

    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_PAYMENT_QR_REPLACED',
      resourceType: 'PaymentConfig',
      resourceId: 'default',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { mimeType: saved.mimeType }
    });

    return this.publicService.getPaymentConfigStatus();
  }

  // ===== PROXY6.NET SUPPLIER INTEGRATION (STEP-UP MFA PROTECTED) =====
  async getProxy6Settings() {
    if (!this.proxy6) {
      return {
        configured: false,
        source: 'none',
        maskedKey: null,
        connected: false,
        userId: null,
        balance: null,
        currency: null,
        error: 'PROXY6_SERVICE_NOT_REGISTERED'
      };
    }
    return this.proxy6.getAccountStatus();
  }

  async updateProxy6ApiKey(
    auth: AuthenticatedContext,
    input: { apiKey: string; mfaCode?: string },
    meta: { ipAddress?: string; userAgent?: string }
  ) {
    if (!auth.reauthValid) {
      this.authService.assertInlineMfaCode(auth.user, input.mfaCode);
    }
    if (!this.proxy6) {
      throw new BadRequestException('PROXY6_SERVICE_NOT_AVAILABLE');
    }

    const trimmed = input.apiKey.trim();
    await this.publicService.getOrCreatePaymentConfig();

    if (!trimmed) {
      await this.prisma.paymentConfig.update({
        where: { id: 'default' },
        data: {
          proxy6ApiKeyEncrypted: null,
          updatedById: auth.user.id
        }
      });
    } else {
      const check = await this.proxy6.getAccountStatus(trimmed);
      if (!check.connected) {
        throw new BadRequestException(
          `Không thể kết nối Proxy6 với API Key vừa nhập: ${check.error || 'Key không hợp lệ'}`
        );
      }

      await this.prisma.paymentConfig.update({
        where: { id: 'default' },
        data: {
          proxy6ApiKeyEncrypted: this.crypto.encrypt(trimmed),
          updatedById: auth.user.id
        }
      });
    }

    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: trimmed ? 'ADMIN_PROXY6_KEY_UPDATED' : 'ADMIN_PROXY6_KEY_CLEARED',
      resourceType: 'PaymentConfig',
      resourceId: 'default',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { cleared: !trimmed }
    });

    return this.proxy6.getAccountStatus();
  }

  async getProxy6Countries(versionRaw?: number) {
    const version: 3 | 4 | 6 = versionRaw === 3 ? 3 : versionRaw === 6 ? 6 : 4;
    if (!this.proxy6) {
      return { version, countries: [] };
    }
    const countries = await this.proxy6.getAvailableCountries(version);
    return { version, countries };
  }

  async getProxy6CountAndPrice(country: string, versionRaw?: number, periodDays = 30) {
    const version: 3 | 4 | 6 = versionRaw === 3 ? 3 : versionRaw === 6 ? 6 : 4;
    const upper = country.trim().toUpperCase();
    if (!isValidCountryCode(upper) || !this.proxy6) {
      return { country: upper, version, count: 0, priceSingle: null, currency: null };
    }
    const [count, quote] = await Promise.all([
      this.proxy6.getAvailableCount(upper, version),
      this.proxy6.getPriceQuote(1, periodDays, version).catch(() => null)
    ]);
    return {
      country: upper,
      version,
      count,
      priceSingle: quote?.priceSingle ?? null,
      currency: quote?.currency ?? null
    };
  }

  // ===== AUDIT & SECURITY =====
  async listAuditLogs(limit = 100) {
    return this.prisma.auditLog.findMany({
      include: {
        actor: { select: { id: true, email: true, fullName: true, role: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(200, Math.max(10, limit))
    });
  }

  async getSecurityOverview(auth: AuthenticatedContext) {
    const [activeSessions, recentSecurityEvents, adminCount] = await Promise.all([
      this.authService.listUserSessions(auth.user.id),
      this.prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              'AUTH_GOOGLE_LOGIN',
              'ADMIN_MFA_FAILED',
              'ADMIN_MFA_VERIFIED',
              'ADMIN_PAYMENT_SETTINGS_UPDATED',
              'ADMIN_PAYMENT_QR_REPLACED'
            ]
          }
        },
        orderBy: { createdAt: 'desc' },
        take: 30
      }),
      this.prisma.user.count({ where: { role: UserRole.SUPER_ADMIN } })
    ]);

    return {
      currentSessionId: auth.sessionId,
      mfaEnabled: auth.user.mfaEnabled,
      mfaVerified: auth.mfaVerified,
      reauthValid: auth.reauthValid,
      superAdminCount: adminCount,
      activeSessions,
      recentSecurityEvents
    };
  }
}
