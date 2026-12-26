import { Controller, Get, Inject, type INestApplication, Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import { sql } from 'drizzle-orm';
import helmet from 'helmet';
import { cleanupOpenApiDoc, ZodValidationPipe } from 'nestjs-zod';
import { Public, SessionGuard } from './common/auth';
import { ErrorFilter } from './common/errors';
import { config } from './config';
import { DB, type Db } from './db/client';
import { AuthController } from './modules/auth';
import { AccountingController, AssistantController, ImportsController } from './modules/finance';
import { LoansController, LoansService, ProductsController, RepaymentsController, WriteOffsController } from './modules/loans';
import { CashController, ClientDataController, CompanyController, ComplaintsController, DocumentsController, Jobs, MessagesController } from './modules/office';
import { MeetingsController } from './modules/meetings';
import { AuditController, BranchesController, UsersController } from './modules/organisation';
import { CentresController, ClientsController, GroupsController } from './modules/people';
import { ReportsController } from './modules/reports';

@Controller('health')
class HealthController {
  constructor(@Inject(DB) private db: Db) {}
  @Public() @Get() async check() { await this.db.execute(sql`select 1`); return { ok: true }; }
}

@Module({})
class AppModule {
  static with(db: Db): DynamicModule {
    return {
      module: AppModule,
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1500 }])],
      controllers: [HealthController, AuthController, BranchesController, UsersController, AuditController, CentresController, ClientsController, GroupsController, ProductsController, LoansController, RepaymentsController, WriteOffsController, MeetingsController, ReportsController, AccountingController, ImportsController, AssistantController, CompanyController, DocumentsController, ComplaintsController, CashController, MessagesController, ClientDataController],
      providers: [
        { provide: DB, useValue: db }, LoansService, Jobs,
        { provide: APP_FILTER, useClass: ErrorFilter }, { provide: APP_PIPE, useClass: ZodValidationPipe },
        { provide: APP_GUARD, useClass: ThrottlerGuard }, { provide: APP_GUARD, useClass: SessionGuard },
      ],
    };
  }
}

export async function createApp(db: Db): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(db), { logger: ['error', 'warn'] });
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.setGlobalPrefix('api');
  app.use(helmet());
  app.use(cookieParser());
  if (config.apiDocs) SwaggerModule.setup('api/docs', app, cleanupOpenApiDoc(SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Microfinance API').setVersion('2.0').build())));
  return app;
}
