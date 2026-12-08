import { BadRequestException, Body, Controller, Get, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { RateLimit, RateLimitGuard } from '../auth/auth.guards';
import { PublicService } from './public.service';

const contactSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  subject: z.string().trim().min(3).max(200),
  message: z.string().trim().min(10).max(4000)
});

@Controller('api')
export class PublicController {
  constructor(private readonly publicService: PublicService) {}

  @Get('health')
  health() {
    return {
      status: 'ok',
      service: 'hanaproxy-api',
      timestamp: new Date().toISOString()
    };
  }

  @Get('ready')
  async ready(@Res({ passthrough: true }) reply: FastifyReply) {
    const res = await this.publicService.checkReadiness();
    if (res.status !== 'ok') {
      reply.code(503);
    }
    return res;
  }

  @Get('public/catalog')
  async catalog(@Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('Cache-Control', 'public, max-age=10, stale-while-revalidate=15');
    return this.publicService.getCatalog();
  }

  @Get('public/countries/:code')
  async country(@Param('code') code: string, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('Cache-Control', 'public, max-age=10, stale-while-revalidate=15');
    return this.publicService.getCountryDetail(code);
  }

  @Get('public/payment-status')
  async paymentStatus(@Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('Cache-Control', 'no-store');
    const st = await this.publicService.getPaymentConfigStatus();
    return {
      configured: st.configured,
      qrFilePresent: st.qrFilePresent,
      bankDetailsPresent: st.bankDetailsPresent,
      reservationTtlMinutes: st.reservationTtlMinutes
    };
  }

  @Get('payment-qr/current')
  async currentPaymentQr(@Res() reply: FastifyReply) {
    const { buffer, mimeType } = await this.publicService.readCurrentQrImage();
    reply.header('Content-Type', mimeType);
    reply.header('Cache-Control', 'no-cache');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(buffer);
  }

  @Post('public/contact')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'public-contact', max: 5, windowSeconds: 300 })
  async submitContact(@Body() body: unknown) {
    const parsed = contactSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'INVALID_CONTACT_INPUT');
    }
    const ticket = await this.publicService.submitContactMessage(parsed.data);
    return { ok: true, ticket };
  }
}
