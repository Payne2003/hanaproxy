import { Module } from '@nestjs/common';
import { AdminController } from './admin/admin.controller';
import { AdminService } from './admin/admin.service';
import { AuthController } from './auth/auth.controller';
import {
  AdminMfaGuard,
  AuthGuard,
  CsrfGuard,
  RateLimitGuard,
  RolesGuard
} from './auth/auth.guards';
import { AuthService } from './auth/auth.service';
import { GoogleOidcService } from './auth/google-oidc.service';
import { AuditService } from './common/audit.service';
import { CryptoService } from './common/crypto.service';
import { PrismaService } from './common/prisma.service';
import { Proxy6Service } from './common/proxy6.service';
import { RedisService } from './common/redis.service';
import { StorageService } from './common/storage.service';
import { CustomerController } from './customer/customer.controller';
import { CustomerService } from './customer/customer.service';
import { PublicController } from './public/public.controller';
import { PublicService } from './public/public.service';
import { QueueService } from './queues/queue.service';

@Module({
  controllers: [PublicController, AuthController, CustomerController, AdminController],
  providers: [
    PrismaService,
    RedisService,
    CryptoService,
    StorageService,
    Proxy6Service,
    AuditService,
    QueueService,
    GoogleOidcService,
    AuthService,
    AuthGuard,
    RolesGuard,
    AdminMfaGuard,
    CsrfGuard,
    RateLimitGuard,
    PublicService,
    CustomerService,
    AdminService
  ]
})
export class AppModule {}
