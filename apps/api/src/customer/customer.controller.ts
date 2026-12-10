import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards
} from '@nestjs/common';
import { ProxyProtocol, ProxyType, UserRole } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthGuard,
  CsrfGuard,
  CurrentAuth,
  RateLimit,
  RateLimitGuard
} from '../auth/auth.guards';
import type { AuthenticatedContext } from '../auth/auth.service';
import { CustomerService } from './customer.service';

const iso2CountrySchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => /^[A-Z]{2}$/.test(v), 'INVALID_COUNTRY');

const createOrderSchema = z.object({
  productId: z.string().uuid().optional(),
  country: iso2CountrySchema,
  protocol: z.nativeEnum(ProxyProtocol).default(ProxyProtocol.HTTP),
  proxyType: z.nativeEnum(ProxyType).default(ProxyType.DATACENTER),
  quantity: z.number().int().min(1).max(500)
});

const ticketSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  message: z.string().trim().min(5).max(4000),
  category: z.string().trim().max(40).optional(),
  orderCode: z.string().trim().max(40).optional()
});

const replySchema = z.object({
  body: z.string().trim().min(2).max(4000)
});

@Controller('api/customer')
@UseGuards(AuthGuard, CsrfGuard)
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Get('dashboard')
  async dashboard(
    @CurrentAuth() auth: AuthenticatedContext,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    reply.header('Cache-Control', 'no-store, private');
    return this.customerService.getDashboard(auth.user.id);
  }

  @Post('orders')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'create-order', max: 30, windowSeconds: 60 })
  async createOrder(
    @CurrentAuth() auth: AuthenticatedContext,
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: FastifyRequest
  ) {
    const parsed = createOrderSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_ORDER_PAYLOAD');
    }
    return this.customerService.createOrder(
      auth.user.id,
      {
        ...parsed.data,
        idempotencyKey: idempotencyKey?.trim().slice(0, 120)
      },
      {
        ipAddress: req.ip,
        userAgent: String(req.headers['user-agent'] ?? '')
      }
    );
  }

  @Get('orders')
  async listOrders(
    @CurrentAuth() auth: AuthenticatedContext,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    reply.header('Cache-Control', 'no-store, private');
    const orders = await this.customerService.listOrders(auth.user.id);
    return { orders };
  }

  @Get('orders/:id')
  async getOrder(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    reply.header('Cache-Control', 'no-store, private');
    return this.customerService.getOrderDetail(auth.user.id, id);
  }

  @Post('orders/:id/report-payment')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'report-payment', max: 15, windowSeconds: 300 })
  async reportPayment(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Req() req: FastifyRequest
  ) {
    let transactionRef = '';
    let note = '';
    let proofBuffer: Buffer | undefined;

    if (req.isMultipart()) {
      const parts = req.parts();
      for await (const part of parts) {
        if (part.type === 'file') {
          proofBuffer = await part.toBuffer();
        } else if (part.fieldname === 'transactionRef') {
          transactionRef = String(part.value ?? '');
        } else if (part.fieldname === 'note') {
          note = String(part.value ?? '');
        }
      }
    } else {
      const body = (req.body as Record<string, unknown>) ?? {};
      transactionRef = typeof body.transactionRef === 'string' ? body.transactionRef : '';
      note = typeof body.note === 'string' ? body.note : '';
    }

    return this.customerService.reportPayment(
      auth.user.id,
      id,
      { transactionRef, note },
      proofBuffer,
      {
        ipAddress: req.ip,
        userAgent: String(req.headers['user-agent'] ?? '')
      }
    );
  }

  @Post('orders/:id/cancel')
  async cancelOrder(@CurrentAuth() auth: AuthenticatedContext, @Param('id') id: string) {
    return this.customerService.cancelOrder(auth.user.id, id);
  }

  @Get('payments')
  async listPayments(
    @CurrentAuth() auth: AuthenticatedContext,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    reply.header('Cache-Control', 'no-store, private');
    const payments = await this.customerService.listPayments(auth.user.id);
    return { payments };
  }

  @Get('payments/:id/proof')
  async getProof(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Res() reply: FastifyReply
  ) {
    const isAdmin = auth.user.role === UserRole.SUPER_ADMIN && auth.mfaVerified;
    const { buffer, mimeType } = await this.customerService.readPaymentProof(
      id,
      auth.user.id,
      isAdmin
    );
    reply.header('Content-Type', mimeType);
    reply.header('Cache-Control', 'no-store, private');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(buffer);
  }

  @Get('proxies')
  async listProxies(
    @CurrentAuth() auth: AuthenticatedContext,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    reply.header('Cache-Control', 'no-store, private');
    const proxies = await this.customerService.listOwnedProxies(auth.user.id, false);
    return { proxies };
  }

  @Get('proxies/:id/reveal')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'reveal-proxy', max: 120, windowSeconds: 60 })
  async revealProxy(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    reply.header('Cache-Control', 'no-store, private');
    return this.customerService.revealSingleProxyPassword(auth.user.id, id);
  }

  @Get('proxies/export')
  async exportProxies(
    @CurrentAuth() auth: AuthenticatedContext,
    @Query('country') country: string | undefined,
    @Res() reply: FastifyReply
  ) {
    const normalized = country?.trim().toUpperCase();
    const countryCode = normalized && /^[A-Z]{2}$/.test(normalized) ? normalized : undefined;

    const txt = await this.customerService.exportOwnedProxiesTxt(auth.user.id, countryCode);
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    reply.header(
      'Content-Disposition',
      `attachment; filename="buyproxy-my-proxies${countryCode ? `-${countryCode.toLowerCase()}` : ''}.txt"`
    );
    reply.header('Cache-Control', 'no-store, private');
    return reply.send(txt);
  }

  @Get('support')
  async listSupport(
    @CurrentAuth() auth: AuthenticatedContext,
    @Res({ passthrough: true }) reply: FastifyReply
  ) {
    reply.header('Cache-Control', 'no-store, private');
    const tickets = await this.customerService.listSupportTickets(auth.user.id);
    return { tickets };
  }

  @Post('support')
  async createSupport(@CurrentAuth() auth: AuthenticatedContext, @Body() body: unknown) {
    const parsed = ticketSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_TICKET');
    }
    return this.customerService.createSupportTicket(auth.user, parsed.data);
  }

  @Post('support/:id/messages')
  async replySupport(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    const parsed = replySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_MESSAGE');
    }
    return this.customerService.replySupportTicket(auth.user.id, id, parsed.data.body);
  }
}
