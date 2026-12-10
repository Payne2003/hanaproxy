import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards
} from '@nestjs/common';
import {
  AccountStatus,
  OrderStatus,
  PaymentSubmissionStatus,
  ProxyProtocol,
  ProxyStatus,
  ProxyType,
  TicketStatus,
  UserRole
} from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AdminMfaGuard,
  AuthGuard,
  CsrfGuard,
  CurrentAuth,
  Roles,
  RolesGuard
} from '../auth/auth.guards';
import type { AuthenticatedContext } from '../auth/auth.service';
import { QueueService } from '../queues/queue.service';
import { AdminService } from './admin.service';

const iso2Schema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => /^[A-Z]{2}$/.test(v), 'INVALID_COUNTRY');

const createProductSchema = z.object({
  country: iso2Schema,
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().regex(/^[a-z0-9-]+$/).min(2).max(80),
  protocol: z.nativeEnum(ProxyProtocol),
  proxyType: z.nativeEnum(ProxyType),
  durationDays: z.number().int().min(1).max(365),
  costPriceVnd: z.number().int().min(0),
  salePriceVnd: z.number().int().min(1000),
  manualStockCapacity: z.number().int().min(0).max(100000).optional(),
  proxy6Enabled: z.boolean().optional(),
  proxy6Version: z.union([z.literal(3), z.literal(4), z.literal(6)]).optional(),
  description: z.string().trim().min(5).max(1000),
  features: z.array(z.string().trim().min(1).max(120)).optional(),
  isActive: z.boolean().optional()
});

const updateProductSchema = createProductSchema.omit({ slug: true }).partial();

const confirmDeliverySchema = z.object({
  proxyLines: z.string().max(2_000_000).optional(),
  costPriceVnd: z.number().int().min(0).optional(),
  expiresAt: z.string().trim().optional()
});

const updateInventorySchema = z.object({
  status: z.nativeEnum(ProxyStatus).optional(),
  costPriceVnd: z.number().int().min(0).optional(),
  salePriceVnd: z.number().int().min(1000).optional()
});

const paymentSettingsSchema = z.object({
  bankName: z.string().trim().min(2).max(120),
  bankAccountNumber: z.string().trim().min(4).max(60),
  bankAccountHolder: z.string().trim().min(2).max(120),
  paymentInstructions: z.string().trim().min(5).max(1000),
  reservationTtlMinutes: z.number().int().min(5).max(180),
  mfaCode: z.string().trim().optional()
});

const proxy6KeySchema = z.object({
  apiKey: z.string().trim().max(200),
  mfaCode: z.string().trim().optional()
});

const customerStatusSchema = z.object({
  status: z.nativeEnum(AccountStatus)
});

@Controller('api/admin')
@UseGuards(AuthGuard, RolesGuard, AdminMfaGuard, CsrfGuard)
@Roles(UserRole.SUPER_ADMIN)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly queues: QueueService
  ) {}

  @Get('dashboard')
  async dashboard(@Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('Cache-Control', 'no-store, private');
    return this.adminService.getDashboard();
  }

  // ===== PRODUCTS =====
  @Get('products')
  async listProducts() {
    const products = await this.adminService.listProducts();
    return { products };
  }

  @Post('products')
  async createProduct(@CurrentAuth() auth: AuthenticatedContext, @Body() body: unknown) {
    const parsed = createProductSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_PRODUCT');
    }
    return this.adminService.createProduct(auth, parsed.data);
  }

  @Patch('products/:id')
  async updateProduct(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    const parsed = updateProductSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_PRODUCT_PATCH');
    }
    return this.adminService.updateProduct(auth, id, parsed.data);
  }

  @Delete('products/:id')
  async deleteProduct(@CurrentAuth() auth: AuthenticatedContext, @Param('id') id: string) {
    return this.adminService.deleteProduct(auth, id);
  }

  // ===== INVENTORY =====
  @Get('inventory')
  async listInventory(
    @Query('country') country?: string,
    @Query('status') status?: ProxyStatus,
    @Query('protocol') protocol?: ProxyProtocol,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string
  ) {
    const normCountry = country?.trim().toUpperCase();
    return this.adminService.listInventory({
      country: normCountry && /^[A-Z]{2}$/.test(normCountry) ? normCountry : undefined,
      status: status && Object.values(ProxyStatus).includes(status) ? status : undefined,
      protocol: protocol && Object.values(ProxyProtocol).includes(protocol) ? protocol : undefined,
      page: page ? Number.parseInt(page, 10) : 1,
      pageSize: pageSize ? Number.parseInt(pageSize, 10) : 50
    });
  }

  @Patch('inventory/:id')
  async updateInventoryItem(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    const parsed = updateInventorySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_INVENTORY_PATCH');
    }
    return this.adminService.updateInventoryItem(auth, id, parsed.data);
  }

  // ===== TXT IMPORTS =====
  @Post('imports/preview')
  async previewImport(@Req() req: FastifyRequest) {
    let buffer: Buffer | null = null;
    if (req.isMultipart()) {
      const file = await req.file();
      if (!file) throw new BadRequestException('FILE_REQUIRED');
      buffer = await file.toBuffer();
    } else {
      const body = (req.body as { content?: string }) ?? {};
      if (typeof body.content === 'string') {
        buffer = Buffer.from(body.content, 'utf8');
      }
    }
    if (!buffer) throw new BadRequestException('TXT_FILE_REQUIRED');
    return this.adminService.previewTxtImport(buffer);
  }

  @Post('imports')
  async createImport(@CurrentAuth() auth: AuthenticatedContext, @Req() req: FastifyRequest) {
    let fileBuffer: Buffer | null = null;
    let originalFileName = 'proxies.txt';
    const fields: Record<string, string> = {};

    if (req.isMultipart()) {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          originalFileName = part.filename || 'proxies.txt';
          fileBuffer = await part.toBuffer();
        } else {
          fields[part.fieldname] = String(part.value ?? '');
        }
      }
    } else {
      const body = (req.body as Record<string, unknown>) ?? {};
      if (typeof body.content === 'string') {
        fileBuffer = Buffer.from(body.content, 'utf8');
      }
      originalFileName = typeof body.fileName === 'string' ? body.fileName : 'proxies.txt';
      for (const key of ['country', 'protocol', 'proxyType', 'costPriceVnd', 'salePriceVnd', 'expiresAt']) {
        if (body[key] !== undefined && body[key] !== null) {
          fields[key] = String(body[key]);
        }
      }
    }

    if (!fileBuffer) throw new BadRequestException('TXT_FILE_REQUIRED');

    const country = (fields.country || '').trim().toUpperCase();
    const protocol = (fields.protocol?.toUpperCase() || 'HTTP') as ProxyProtocol;
    const proxyType = (fields.proxyType?.toUpperCase() || 'DATACENTER') as ProxyType;
    const costPriceVnd = Number.parseInt(fields.costPriceVnd || '0', 10);
    const salePriceVnd = Number.parseInt(fields.salePriceVnd || '0', 10);
    const expiresAt = fields.expiresAt ? new Date(fields.expiresAt) : null;

    if (!/^[A-Z]{2}$/.test(country)) {
      throw new BadRequestException('INVALID_COUNTRY');
    }
    if (!Object.values(ProxyProtocol).includes(protocol)) {
      throw new BadRequestException('INVALID_PROTOCOL');
    }
    if (!Object.values(ProxyType).includes(proxyType)) {
      throw new BadRequestException('INVALID_PROXY_TYPE');
    }
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      throw new BadRequestException('INVALID_EXPIRATION_DATE');
    }

    return this.adminService.createTxtImportBatch(
      auth,
      {
        buffer: fileBuffer,
        originalFileName,
        country,
        protocol,
        proxyType,
        costPriceVnd,
        salePriceVnd,
        expiresAt
      },
      {
        ipAddress: req.ip,
        userAgent: String(req.headers['user-agent'] ?? '')
      }
    );
  }

  @Get('imports')
  async listImports() {
    const batches = await this.adminService.listImportBatches();
    return { batches };
  }

  @Get('imports/:id')
  async getImport(@Param('id') id: string) {
    return this.adminService.getImportBatch(id);
  }

  // ===== ORDERS, PAYMENTS & DELIVERY =====
  @Get('orders')
  async listOrders(@Query('status') status?: OrderStatus) {
    const validStatus =
      status && Object.values(OrderStatus).includes(status) ? status : undefined;
    const orders = await this.adminService.listOrders(validStatus);
    return { orders };
  }

  @Get('payments')
  async listPayments(@Query('status') status?: PaymentSubmissionStatus) {
    const validStatus =
      status && Object.values(PaymentSubmissionStatus).includes(status) ? status : undefined;
    const payments = await this.adminService.listPayments(validStatus);
    return { payments };
  }

  @Post('orders/:id/confirm-payment')
  async confirmPayment(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Body() body: { reviewNote?: string; autoDeliver?: boolean } | undefined,
    @Req() req: FastifyRequest
  ) {
    return this.adminService.confirmOrderPayment(auth, id, body?.reviewNote, {
      ipAddress: req.ip,
      userAgent: String(req.headers['user-agent'] ?? ''),
      autoDeliver: body?.autoDeliver
    });
  }

  @Post('orders/:id/reject-payment')
  async rejectPayment(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Body() body: { reason?: string; cancelOrder?: boolean },
    @Req() req: FastifyRequest
  ) {
    return this.adminService.rejectOrderPayment(
      auth,
      id,
      { reason: body?.reason ?? '', cancelOrder: Boolean(body?.cancelOrder) },
      {
        ipAddress: req.ip,
        userAgent: String(req.headers['user-agent'] ?? '')
      }
    );
  }

  @Post('orders/:id/confirm-delivery')
  async confirmDelivery(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest
  ) {
    let input: { proxyLines?: string; costPriceVnd?: number; expiresAt?: string } | undefined;
    if (body && typeof body === 'object' && Object.keys(body as Record<string, unknown>).length > 0) {
      const parsed = confirmDeliverySchema.safeParse(body);
      if (!parsed.success) {
        throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_DELIVERY_PAYLOAD');
      }
      input = parsed.data;
    }

    return this.adminService.confirmOrderDelivery(auth, id, input, {
      ipAddress: req.ip,
      userAgent: String(req.headers['user-agent'] ?? '')
    });
  }

  // ===== CUSTOMERS =====
  @Get('customers')
  async listCustomers() {
    const customers = await this.adminService.listCustomers();
    return { customers };
  }

  @Patch('customers/:id/status')
  async updateCustomerStatus(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    const parsed = customerStatusSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException('INVALID_ACCOUNT_STATUS');
    }
    return this.adminService.updateCustomerStatus(auth, id, parsed.data.status);
  }

  // ===== REVENUE & EXPORTS =====
  @Get('revenue')
  async getRevenue() {
    return this.adminService.getRevenueReport();
  }

  @Post('revenue/export')
  async requestRevenueExport(@CurrentAuth() auth: AuthenticatedContext) {
    return this.adminService.requestRevenueExport(auth);
  }

  @Get('exports/:id/download')
  async downloadExport(@Param('id') id: string, @Res() reply: FastifyReply) {
    const { buffer, filename } = await this.adminService.downloadExportFile(id);
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    reply.header('Cache-Control', 'no-store, private');
    return reply.send(buffer);
  }

  // ===== SUPPORT =====
  @Get('support')
  async listSupport() {
    const tickets = await this.adminService.listSupportTickets();
    return { tickets };
  }

  @Post('support/:id/messages')
  async replySupport(
    @CurrentAuth() auth: AuthenticatedContext,
    @Param('id') id: string,
    @Body() body: { body?: string }
  ) {
    if (!body?.body?.trim()) throw new BadRequestException('MESSAGE_REQUIRED');
    return this.adminService.replySupportTicket(auth, id, body.body);
  }

  @Patch('support/:id/status')
  async updateTicketStatus(
    @Param('id') id: string,
    @Body() body: { status?: TicketStatus }
  ) {
    if (!body?.status || !Object.values(TicketStatus).includes(body.status)) {
      throw new BadRequestException('INVALID_TICKET_STATUS');
    }
    return this.adminService.updateTicketStatus(id, body.status);
  }

  // ===== QUEUES =====
  @Get('queues')
  async getQueues() {
    const queues = await this.queues.getAllQueueStats();
    return { queues };
  }

  @Post('queues/:name/retry-failed')
  async retryQueueFailed(@Param('name') name: string) {
    const retried = await this.queues.retryFailedJobs(name);
    return { ok: true, retried };
  }

  // ===== SETTINGS (REQUIRES STEP-UP MFA) =====
  @Get('settings/payment')
  async getPaymentSettings() {
    return this.adminService.getPaymentSettings();
  }

  @Put('settings/payment')
  async updatePaymentSettings(
    @CurrentAuth() auth: AuthenticatedContext,
    @Headers('x-mfa-code') headerMfaCode: string | undefined,
    @Body() body: unknown,
    @Req() req: FastifyRequest
  ) {
    const parsed = paymentSettingsSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_PAYMENT_SETTINGS');
    }
    return this.adminService.updatePaymentSettings(
      auth,
      { ...parsed.data, mfaCode: headerMfaCode || parsed.data.mfaCode },
      {
        ipAddress: req.ip,
        userAgent: String(req.headers['user-agent'] ?? '')
      }
    );
  }

  @Post('settings/payment/qr')
  async uploadPaymentQr(
    @CurrentAuth() auth: AuthenticatedContext,
    @Headers('x-mfa-code') headerMfaCode: string | undefined,
    @Req() req: FastifyRequest
  ) {
    let buffer: Buffer | null = null;
    let mfaCode = headerMfaCode;

    if (req.isMultipart()) {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          buffer = await part.toBuffer();
        } else if (part.fieldname === 'mfaCode') {
          mfaCode = String(part.value ?? '');
        }
      }
    }

    if (!buffer) throw new BadRequestException('QR_IMAGE_FILE_REQUIRED');
    return this.adminService.uploadPaymentQrImage(auth, buffer, mfaCode, {
      ipAddress: req.ip,
      userAgent: String(req.headers['user-agent'] ?? '')
    });
  }

  // ===== PROXY6.NET SUPPLIER API =====
  @Get('settings/proxy6')
  async getProxy6Settings(@Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('Cache-Control', 'no-store, private');
    return this.adminService.getProxy6Settings();
  }

  @Put('settings/proxy6')
  async updateProxy6Settings(
    @CurrentAuth() auth: AuthenticatedContext,
    @Headers('x-mfa-code') headerMfaCode: string | undefined,
    @Body() body: unknown,
    @Req() req: FastifyRequest
  ) {
    const parsed = proxy6KeySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_PROXY6_SETTINGS');
    }
    return this.adminService.updateProxy6ApiKey(
      auth,
      { apiKey: parsed.data.apiKey, mfaCode: headerMfaCode || parsed.data.mfaCode },
      {
        ipAddress: req.ip,
        userAgent: String(req.headers['user-agent'] ?? '')
      }
    );
  }

  @Get('proxy6/countries')
  async getProxy6Countries(@Query('version') version?: string) {
    const ver = version ? Number.parseInt(version, 10) : 4;
    return this.adminService.getProxy6Countries(ver);
  }

  @Get('proxy6/quote')
  async getProxy6Quote(
    @Query('country') country?: string,
    @Query('version') version?: string,
    @Query('periodDays') periodDays?: string
  ) {
    if (!country) throw new BadRequestException('COUNTRY_REQUIRED');
    return this.adminService.getProxy6CountAndPrice(
      country,
      version ? Number.parseInt(version, 10) : 4,
      periodDays ? Number.parseInt(periodDays, 10) : 30
    );
  }

  // ===== AUDIT & SECURITY =====
  @Get('audit-logs')
  async listAuditLogs(@Query('limit') limit?: string) {
    const logs = await this.adminService.listAuditLogs(limit ? Number.parseInt(limit, 10) : 100);
    return { logs };
  }

  @Get('security')
  async getSecurity(@CurrentAuth() auth: AuthenticatedContext) {
    return this.adminService.getSecurityOverview(auth);
  }
}
