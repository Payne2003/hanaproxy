import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional
} from '@nestjs/common';
import { formatProxyLine, isValidCountryCode } from '@hanaproxy/shared';
import {
  OrderStatus,
  PaymentSubmissionStatus,
  ProxyProtocol,
  ProxyStatus,
  ProxyType,
  TicketStatus
} from '@prisma/client';
import crypto from 'node:crypto';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { Proxy6Service } from '../common/proxy6.service';
import { RedisService } from '../common/redis.service';
import { StorageService } from '../common/storage.service';
import { PublicService } from '../public/public.service';
import { QueueService } from '../queues/queue.service';

export interface CreateOrderInput {
  productId?: string;
  country: string;
  protocol: ProxyProtocol;
  proxyType: ProxyType;
  quantity: number;
  idempotencyKey?: string;
}

@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly publicService: PublicService,
    private readonly queues: QueueService,
    @Optional() private readonly proxy6?: Proxy6Service
  ) {}

  async getDashboard(userId: string) {
    const now = new Date();
    const soon = new Date(now.getTime() + 7 * 24 * 3600 * 1000);

    const [
      activeProxies,
      expiringSoonProxies,
      pendingPaymentOrders,
      pendingConfirmationOrders,
      completedOrders,
      recentOrders,
      notifications
    ] = await Promise.all([
      this.prisma.proxyItem.count({
        where: {
          ownerId: userId,
          status: ProxyStatus.DELIVERED,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
        }
      }),
      this.prisma.proxyItem.count({
        where: {
          ownerId: userId,
          status: ProxyStatus.DELIVERED,
          expiresAt: { gt: now, lte: soon }
        }
      }),
      this.prisma.order.count({
        where: { customerId: userId, status: OrderStatus.PENDING_PAYMENT }
      }),
      this.prisma.order.count({
        where: {
          customerId: userId,
          status: { in: [OrderStatus.PAYMENT_REPORTED, OrderStatus.PAID, OrderStatus.DELIVERING] }
        }
      }),
      this.prisma.order.count({
        where: { customerId: userId, status: OrderStatus.COMPLETED }
      }),
      this.prisma.order.findMany({
        where: { customerId: userId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          id: true,
          orderCode: true,
          country: true,
          protocol: true,
          proxyType: true,
          quantity: true,
          totalAmountVnd: true,
          status: true,
          reservationExpiresAt: true,
          createdAt: true
        }
      }),
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 5
      })
    ]);

    return {
      stats: {
        activeProxies,
        expiringSoonProxies,
        pendingPaymentOrders,
        pendingConfirmationOrders,
        completedOrders
      },
      recentOrders,
      notifications
    };
  }

  /**
   * Atomically reserves `quantity` AVAILABLE proxies using PostgreSQL
   * row-level locks (`FOR UPDATE SKIP LOCKED`), or routes to live Proxy6 API
   * (`fulfillmentMode = 'PROXY6'`) / manual capacity (`fulfillmentMode = 'MANUAL'`).
   */
  async createOrder(
    userId: string,
    input: CreateOrderInput,
    meta: { ipAddress?: string; userAgent?: string }
  ) {
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 500) {
      throw new BadRequestException('INVALID_QUANTITY');
    }

    const inputCountry = input.country.trim().toUpperCase();
    if (!isValidCountryCode(inputCountry)) {
      throw new BadRequestException('INVALID_COUNTRY');
    }

    // Check idempotency first
    if (input.idempotencyKey) {
      const existing = await this.prisma.order.findUnique({
        where: { idempotencyKey: input.idempotencyKey }
      });
      if (existing) {
        if (existing.customerId !== userId) {
          throw new ForbiddenException('IDEMPOTENCY_KEY_OWNERSHIP_MISMATCH');
        }
        return existing;
      }
    }

    // Enforce static QR payment configuration (Section 09: disable production checkout if unconfigured)
    const paymentStatus = await this.publicService.getPaymentConfigStatus();
    if (!paymentStatus.configured) {
      throw new ConflictException(
        'PAYMENT_QR_NOT_CONFIGURED: Hệ thống chưa cấu hình ảnh mã QR thanh toán thật. Vui lòng liên hệ quản trị viên.'
      );
    }

    // Resolve matching product pricing if productId provided or matching country/protocol/type
    const product = input.productId
      ? await this.prisma.product.findUnique({ where: { id: input.productId } })
      : await this.prisma.product.findFirst({
          where: {
            country: inputCountry,
            protocol: input.protocol,
            proxyType: input.proxyType,
            isActive: true
          }
        });

    if (input.productId && (!product || !product.isActive)) {
      throw new NotFoundException('PRODUCT_NOT_FOUND');
    }

    const country = (product ? product.country : inputCountry).toUpperCase();
    const protocol = product ? product.protocol : input.protocol;
    const proxyType = product ? product.proxyType : input.proxyType;

    // Pre-check cached Proxy6 availability outside SQL transaction when product uses Proxy6
    let proxy6Available = 0;
    if (product?.proxy6Enabled && this.proxy6) {
      proxy6Available = await this.proxy6.getAvailableCount(country, product.proxy6Version);
    }

    const ttlMinutes = paymentStatus.reservationTtlMinutes;
    const now = new Date();
    const reservationExpiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);

    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const orderCode = `HP-${dateStamp}-${suffix}`;
    const transferContent = `HP${dateStamp.slice(2)}${suffix}`;

    const paymentSnapshot = {
      bankName: paymentStatus.bankName,
      bankAccountNumber: paymentStatus.bankAccountNumber,
      bankAccountHolder: paymentStatus.bankAccountHolder,
      qrImageUrl: paymentStatus.qrImageUrl,
      paymentInstructions: paymentStatus.paymentInstructions,
      transferContent,
      capturedAt: now.toISOString()
    };

    const createdOrder = await this.prisma.$transaction(async (tx) => {
      // 1. Try pre-imported AVAILABLE proxies first using FOR UPDATE SKIP LOCKED
      const lockedProxies = await tx.$queryRaw<
        Array<{ id: string; cost_price_vnd: number; sale_price_vnd: number }>
      >`
        SELECT id, cost_price_vnd, sale_price_vnd
        FROM proxy_items
        WHERE country = ${country}
          AND protocol = ${protocol}::"ProxyProtocol"
          AND proxy_type = ${proxyType}::"ProxyType"
          AND status = 'AVAILABLE'::"ProxyStatus"
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY created_at ASC
        LIMIT ${input.quantity}
        FOR UPDATE SKIP LOCKED
      `;

      if (lockedProxies.length === input.quantity) {
        const unitPriceVnd = product ? product.salePriceVnd : lockedProxies[0].sale_price_vnd;
        const totalCostVnd = lockedProxies.reduce((sum, p) => sum + p.cost_price_vnd, 0);
        const unitCostVnd = Math.round(totalCostVnd / lockedProxies.length);
        const totalAmountVnd = unitPriceVnd * input.quantity;

        const order = await tx.order.create({
          data: {
            orderCode,
            transferContent,
            customerId: userId,
            productId: product?.id ?? null,
            country,
            protocol,
            proxyType,
            quantity: input.quantity,
            unitCostVnd,
            unitPriceVnd,
            totalCostVnd,
            totalAmountVnd,
            status: OrderStatus.PENDING_PAYMENT,
            fulfillmentMode: 'INVENTORY',
            reservationExpiresAt,
            paymentSnapshot,
            idempotencyKey: input.idempotencyKey ?? null
          }
        });

        const proxyIds = lockedProxies.map((p) => p.id);
        const updated = await tx.proxyItem.updateMany({
          where: {
            id: { in: proxyIds },
            status: ProxyStatus.AVAILABLE
          },
          data: {
            status: ProxyStatus.RESERVED,
            reservedOrderId: order.id,
            reservedUntil: reservationExpiresAt
          }
        });

        if (updated.count !== input.quantity) {
          throw new ConflictException('CONCURRENT_RESERVATION_CONFLICT');
        }

        await tx.outboxEvent.create({
          data: {
            aggregateType: 'Order',
            aggregateId: order.id,
            eventType: 'RESERVATION_CREATED',
            idempotencyKey: `reserve-${order.id}`,
            payload: {
              orderId: order.id,
              delayMs: ttlMinutes * 60 * 1000
            }
          }
        });

        return order;
      }

      // 2. If Product is Proxy6-enabled, verify live/cached Proxy6 count >= quantity and create PROXY6 order
      if (product?.proxy6Enabled) {
        if (proxy6Available < input.quantity) {
          throw new ConflictException(
            `INSUFFICIENT_PROXY6_STOCK: Kho Proxy6 tại ${country} (v${product.proxy6Version}) hiện chỉ còn ${proxy6Available} proxy khả dụng.`
          );
        }

        const unitCostVnd = product.costPriceVnd;
        const unitPriceVnd = product.salePriceVnd;
        const order = await tx.order.create({
          data: {
            orderCode,
            transferContent,
            customerId: userId,
            productId: product.id,
            country,
            protocol,
            proxyType,
            quantity: input.quantity,
            unitCostVnd,
            unitPriceVnd,
            totalCostVnd: unitCostVnd * input.quantity,
            totalAmountVnd: unitPriceVnd * input.quantity,
            status: OrderStatus.PENDING_PAYMENT,
            fulfillmentMode: 'PROXY6',
            proxy6Version: product.proxy6Version,
            reservationExpiresAt,
            paymentSnapshot,
            idempotencyKey: input.idempotencyKey ?? null
          }
        });

        await tx.outboxEvent.create({
          data: {
            aggregateType: 'Order',
            aggregateId: order.id,
            eventType: 'RESERVATION_CREATED',
            idempotencyKey: `reserve-${order.id}`,
            payload: {
              orderId: order.id,
              delayMs: ttlMinutes * 60 * 1000
            }
          }
        });

        return order;
      }

      // 3. Otherwise, check atomic manual fulfillment capacity on Product (Super Admin supplies real proxies on delivery)
      if (product) {
        const lockedProducts = await tx.$queryRaw<
          Array<{ id: string; manual_stock_capacity: number; cost_price_vnd: number; sale_price_vnd: number }>
        >`
          SELECT id, manual_stock_capacity, cost_price_vnd, sale_price_vnd
          FROM products
          WHERE id = ${product.id} AND is_active = true
          FOR UPDATE
        `;
        const pRow = lockedProducts[0];
        if (pRow && pRow.manual_stock_capacity >= input.quantity) {
          await tx.product.update({
            where: { id: pRow.id },
            data: {
              manualStockCapacity: { decrement: input.quantity }
            }
          });

          const unitCostVnd = pRow.cost_price_vnd;
          const unitPriceVnd = pRow.sale_price_vnd;
          const order = await tx.order.create({
            data: {
              orderCode,
              transferContent,
              customerId: userId,
              productId: pRow.id,
              country,
              protocol,
              proxyType,
              quantity: input.quantity,
              unitCostVnd,
              unitPriceVnd,
              totalCostVnd: unitCostVnd * input.quantity,
              totalAmountVnd: unitPriceVnd * input.quantity,
              status: OrderStatus.PENDING_PAYMENT,
              fulfillmentMode: 'MANUAL',
              reservationExpiresAt,
              paymentSnapshot,
              idempotencyKey: input.idempotencyKey ?? null
            }
          });

          await tx.outboxEvent.create({
            data: {
              aggregateType: 'Order',
              aggregateId: order.id,
              eventType: 'RESERVATION_CREATED',
              idempotencyKey: `reserve-${order.id}`,
              payload: {
                orderId: order.id,
                delayMs: ttlMinutes * 60 * 1000
              }
            }
          });

          return order;
        }
      }

      throw new ConflictException(
        `INSUFFICIENT_INVENTORY: Kho ${country} hiện chỉ còn ${lockedProxies.length + (product?.manualStockCapacity ?? 0)} proxy khả dụng.`
      );
    });

    // Best-effort immediate enqueue (transactional outbox guarantees delivery even if Redis blinks)
    try {
      await Promise.all([
        this.queues.enqueueReservationEvent(createdOrder.id),
        this.queues.enqueueReservationExpiration(createdOrder.id, ttlMinutes * 60 * 1000)
      ]);
    } catch {
      // Outbox poller will dispatch reliably
    }

    await this.redis.invalidatePublicCatalogCache();
    await this.audit.log({
      actorId: userId,
      actorRole: 'CUSTOMER',
      action: 'ORDER_CREATED',
      resourceType: 'Order',
      resourceId: createdOrder.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        orderCode: createdOrder.orderCode,
        country: createdOrder.country,
        quantity: createdOrder.quantity,
        fulfillmentMode: createdOrder.fulfillmentMode,
        totalAmountVnd: createdOrder.totalAmountVnd
      }
    });

    return createdOrder;
  }

  async listOrders(userId: string) {
    return this.prisma.order.findMany({
      where: { customerId: userId },
      include: {
        paymentSubmissions: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            transactionRef: true,
            note: true,
            status: true,
            reviewNote: true,
            proofFilePath: true,
            createdAt: true,
            reviewedAt: true
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 100
    });
  }

  async getOrderDetail(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        paymentSubmissions: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            transactionRef: true,
            note: true,
            status: true,
            reviewNote: true,
            proofFilePath: true,
            createdAt: true,
            reviewedAt: true
          }
        }
      }
    });
    if (!order || order.customerId !== userId) {
      throw new NotFoundException('ORDER_NOT_FOUND');
    }
    return order;
  }

  /**
   * Customer clicks "Tôi đã chuyển khoản".
   * Strictly transitions PENDING_PAYMENT -> PAYMENT_REPORTED.
   * NEVER transitions directly to PAID or delivers proxies.
   */
  async reportPayment(
    userId: string,
    orderId: string,
    input: { transactionRef?: string; note?: string },
    proofBuffer?: Buffer,
    meta?: { ipAddress?: string; userAgent?: string }
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.customerId !== userId) {
      throw new NotFoundException('ORDER_NOT_FOUND');
    }

    if (order.status === OrderStatus.PAYMENT_REPORTED) {
      throw new ConflictException('PAYMENT_ALREADY_REPORTED');
    }
    if (order.status !== OrderStatus.PENDING_PAYMENT) {
      throw new BadRequestException(`ORDER_NOT_ACCEPTING_PAYMENT:${order.status}`);
    }
    if (order.reservationExpiresAt.getTime() < Date.now()) {
      throw new ConflictException('RESERVATION_EXPIRED');
    }

    let proofFilePath: string | null = null;
    let proofMimeType: string | null = null;
    if (proofBuffer && proofBuffer.length > 0) {
      const saved = await this.storage.saveValidatedImage('proofs', proofBuffer);
      proofFilePath = saved.relativePath;
      proofMimeType = saved.mimeType;
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          customerId: userId,
          status: OrderStatus.PENDING_PAYMENT
        },
        data: {
          status: OrderStatus.PAYMENT_REPORTED
        }
      });

      if (updated.count === 0) {
        throw new ConflictException('ORDER_STATE_CHANGED');
      }

      const submission = await tx.paymentSubmission.create({
        data: {
          orderId,
          customerId: userId,
          transactionRef: input.transactionRef?.trim().slice(0, 120) || null,
          note: input.note?.trim().slice(0, 500) || null,
          proofFilePath,
          proofMimeType,
          status: PaymentSubmissionStatus.REPORTED
        }
      });

      return submission;
    });

    await this.audit.log({
      actorId: userId,
      actorRole: 'CUSTOMER',
      action: 'CUSTOMER_PAYMENT_REPORTED',
      resourceType: 'Order',
      resourceId: orderId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        orderCode: order.orderCode,
        hasProof: Boolean(proofFilePath)
      }
    });

    return { ok: true, status: OrderStatus.PAYMENT_REPORTED, submission: result };
  }

  async cancelOrder(userId: string, orderId: string) {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || order.customerId !== userId) {
        throw new NotFoundException('ORDER_NOT_FOUND');
      }
      if (order.status !== OrderStatus.PENDING_PAYMENT) {
        throw new BadRequestException('ONLY_PENDING_ORDERS_CAN_BE_CANCELLED');
      }

      if (order.fulfillmentMode === 'MANUAL' && order.productId) {
        await tx.product.update({
          where: { id: order.productId },
          data: { manualStockCapacity: { increment: order.quantity } }
        });
      } else if (order.fulfillmentMode === 'INVENTORY') {
        await tx.proxyItem.updateMany({
          where: { reservedOrderId: orderId, status: ProxyStatus.RESERVED },
          data: {
            status: ProxyStatus.AVAILABLE,
            reservedOrderId: null,
            reservedUntil: null
          }
        });
      }

      return tx.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: 'CUSTOMER_CANCELLED'
        }
      });
    });

    await this.redis.invalidatePublicCatalogCache();
    return cancelled;
  }

  async listPayments(userId: string) {
    return this.prisma.paymentSubmission.findMany({
      where: { customerId: userId },
      include: {
        order: {
          select: {
            id: true,
            orderCode: true,
            transferContent: true,
            country: true,
            quantity: true,
            totalAmountVnd: true,
            status: true
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 100
    });
  }

  async readPaymentProof(submissionId: string, requesterId: string, isSuperAdmin: boolean) {
    const submission = await this.prisma.paymentSubmission.findUnique({
      where: { id: submissionId }
    });
    if (!submission || !submission.proofFilePath) {
      throw new NotFoundException('PROOF_NOT_FOUND');
    }
    if (!isSuperAdmin && submission.customerId !== requesterId) {
      throw new ForbiddenException('ACCESS_DENIED');
    }
    const buffer = await this.storage.readPrivateFile(submission.proofFilePath);
    return {
      buffer,
      mimeType: submission.proofMimeType || 'image/png'
    };
  }

  async listOwnedProxies(userId: string, revealPasswords = false) {
    const items = await this.prisma.proxyItem.findMany({
      where: {
        ownerId: userId,
        status: { in: [ProxyStatus.DELIVERED, ProxyStatus.EXPIRED] }
      },
      include: {
        reservedOrder: {
          select: { orderCode: true }
        }
      },
      orderBy: { deliveredAt: 'desc' },
      take: 1000
    });

    return items.map((item) => {
      const username = this.crypto.decrypt(item.usernameEncrypted);
      const password = revealPasswords ? this.crypto.decrypt(item.passwordEncrypted) : null;
      return {
        id: item.id,
        country: item.country,
        host: item.host,
        port: item.port,
        ipVersion: item.ipVersion,
        username,
        passwordMasked: '••••••••••••',
        password,
        protocol: item.protocol,
        proxyType: item.proxyType,
        status: item.status,
        orderCode: item.reservedOrder?.orderCode ?? null,
        deliveredAt: item.deliveredAt,
        expiresAt: item.expiresAt
      };
    });
  }

  async revealSingleProxyPassword(userId: string, proxyId: string) {
    const item = await this.prisma.proxyItem.findUnique({ where: { id: proxyId } });
    if (!item || item.ownerId !== userId || item.status !== ProxyStatus.DELIVERED) {
      throw new NotFoundException('PROXY_NOT_FOUND');
    }
    return {
      id: item.id,
      host: item.host,
      port: item.port,
      ipVersion: item.ipVersion,
      username: this.crypto.decrypt(item.usernameEncrypted),
      password: this.crypto.decrypt(item.passwordEncrypted)
    };
  }

  async exportOwnedProxiesTxt(userId: string, countryFilter?: string): Promise<string> {
    const items = await this.prisma.proxyItem.findMany({
      where: {
        ownerId: userId,
        status: ProxyStatus.DELIVERED,
        ...(countryFilter ? { country: countryFilter.trim().toUpperCase() } : {})
      },
      orderBy: { deliveredAt: 'desc' }
    });

    return items
      .map((item) =>
        formatProxyLine({
          host: item.host,
          port: item.port,
          ipVersion: item.ipVersion,
          username: this.crypto.decrypt(item.usernameEncrypted),
          password: this.crypto.decrypt(item.passwordEncrypted)
        })
      )
      .join('\n');
  }

  async listSupportTickets(userId: string) {
    return this.prisma.supportTicket.findMany({
      where: { userId },
      include: {
        messages: { orderBy: { createdAt: 'asc' } }
      },
      orderBy: { updatedAt: 'desc' },
      take: 50
    });
  }

  async createSupportTicket(
    user: { id: string; email: string; fullName: string },
    input: { subject: string; message: string; category?: string; orderCode?: string }
  ) {
    return this.prisma.supportTicket.create({
      data: {
        userId: user.id,
        email: user.email,
        fullName: user.fullName,
        subject: input.subject.trim().slice(0, 200),
        category: input.category || 'GENERAL',
        orderCode: input.orderCode?.trim().slice(0, 40) || null,
        status: TicketStatus.OPEN,
        messages: {
          create: {
            senderId: user.id,
            senderRole: 'CUSTOMER',
            body: input.message.trim().slice(0, 4000)
          }
        }
      },
      include: { messages: true }
    });
  }

  async replySupportTicket(userId: string, ticketId: string, body: string) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!ticket || ticket.userId !== userId) {
      throw new NotFoundException('TICKET_NOT_FOUND');
    }
    const msg = await this.prisma.supportMessage.create({
      data: {
        ticketId,
        senderId: userId,
        senderRole: 'CUSTOMER',
        body: body.trim().slice(0, 4000)
      }
    });
    await this.prisma.supportTicket.update({
      where: { id: ticketId },
      data: { status: TicketStatus.OPEN, updatedAt: new Date() }
    });
    return msg;
  }
}
