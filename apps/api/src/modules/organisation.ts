import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { audit } from '../common/audit';
import { branchScope, Can, CurrentUser, hashPassword, type Me } from '../common/auth';
import { IdPipe, optDate, pageShape, zId, zOpt, zOptEmail, zOptPhone, zPassword, zText } from '../common/dto';
import { AppError, notFound } from '../common/errors';
import { DB, type Db } from '../db/client';
import { auditLog, branches, sessions, users } from '../db/schema';
import { PROVINCES, TOWNS } from '../domain/locations';

const BranchBody = z.object({
  code: zText(20).transform((v) => v.toUpperCase()), name: zText(120), address: zOpt(300),
  province: z.enum(Object.keys(PROVINCES) as [string, ...string[]]).nullish(), district: zOpt(40), city: zOpt(80),
  phone: zOptPhone, email: zOptEmail, managerName: zOpt(120), isActive: z.boolean().default(true),
}).refine((b) => !b.district || (b.province && PROVINCES[b.province].includes(b.district)), { path: ['district'], message: 'INVALID' });
class BranchDto extends createZodDto(BranchBody) {}

@ApiTags('branches')
@Controller('branches')
export class BranchesController {
  constructor(@Inject(DB) private db: Db) {}
  @Get()
  async list(@CurrentUser() me: Me) {
    const scope = branchScope(me);
    return this.db.select({
      id: branches.id, code: branches.code, name: branches.name, address: branches.address, province: branches.province, district: branches.district,
      city: branches.city, phone: branches.phone, email: branches.email, managerName: branches.managerName, isActive: branches.isActive,
      centres: sql<number>`(select count(*)::int from centres x where x.branch_id = branches.id)`,
      clients: sql<number>`(select count(*)::int from clients x where x.branch_id = branches.id)`,
      staff: sql<number>`(select count(*)::int from users x where x.branch_id = branches.id and x.is_active)`,
    }).from(branches).where(scope ? eq(branches.id, scope) : undefined).orderBy(asc(branches.name));
  }
  @Get('locations') locations() { return PROVINCES; }
  @Get('towns') towns() { return TOWNS; }
  @Post() @Can('branches.write')
  async create(@CurrentUser() me: Me, @Body() dto: BranchDto) {
    return this.db.transaction(async (tx) => {
      const [b] = await tx.insert(branches).values(dto).returning();
      await audit(tx, me, 'create', 'branch', b.id, dto);
      return b;
    });
  }
  @Put(':id') @Can('branches.write')
  async update(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: BranchDto) {
    return this.db.transaction(async (tx) => {
      const [b] = await tx.update(branches).set(dto).where(eq(branches.id, id)).returning();
      if (!b) throw notFound();
      await audit(tx, me, 'update', 'branch', id, dto);
      return b;
    });
  }
}

const userShape = {
  email: z.string().trim().toLowerCase().pipe(z.email('INVALID_EMAIL')), firstName: zText(80), lastName: zText(80), phone: zOptPhone, address: zOpt(300),
  employeeId: zOpt(40), department: zOpt(80), joiningDate: optDate.nullable(),
  role: z.enum(['admin', 'manager', 'loan_officer', 'field_officer', 'accountant']), branchId: zId.nullish(), isActive: z.boolean().default(true),
};
const needsBranch = (u: { role: string; branchId?: number | null }) => ['admin', 'accountant'].includes(u.role) || Boolean(u.branchId);
const branchRule = { path: ['branchId'], message: 'REQUIRED' };
class CreateUserDto extends createZodDto(z.object({ ...userShape, password: zPassword }).refine(needsBranch, branchRule)) {}
class UpdateUserDto extends createZodDto(z.object(userShape).refine(needsBranch, branchRule)) {}
class ResetDto extends createZodDto(z.object({ password: zPassword })) {}

const publicUser = {
  id: users.id, email: users.email, firstName: users.firstName, lastName: users.lastName, phone: users.phone, address: users.address, employeeId: users.employeeId,
  department: users.department, joiningDate: users.joiningDate, role: users.role, branchId: users.branchId, branchName: branches.name, isActive: users.isActive, lastLoginAt: users.lastLoginAt, twoStep: sql<boolean>`${users.totpEnabledAt} is not null`,
  centres: sql<string[]>`(select coalesce(json_agg(c.name order by c.name), '[]'::json) from centres c where c.officer_id = users.id and c.is_active)`,
};

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(@Inject(DB) private db: Db) {}
  @Get() @Can('users.read')
  async list(@CurrentUser() me: Me) {
    const scope = branchScope(me);
    return this.db.select(publicUser).from(users).leftJoin(branches, eq(branches.id, users.branchId))
      .where(scope ? eq(users.branchId, scope) : undefined).orderBy(asc(users.firstName));
  }
  /** Names only, for choosing the officer in charge of a centre. */
  @Get('officers')
  async officers(@CurrentUser() me: Me) {
    const scope = branchScope(me);
    return this.db.select({ id: users.id, name: sql<string>`${users.firstName} || ' ' || ${users.lastName}`, branchId: users.branchId, role: users.role }).from(users)
      .where(and(eq(users.isActive, true), sql`${users.role} in ('loan_officer','field_officer','manager')`, scope ? eq(users.branchId, scope) : undefined)).orderBy(asc(users.firstName));
  }
  @Post() @Can('users.write')
  async create(@CurrentUser() me: Me, @Body() { password, ...dto }: CreateUserDto) {
    const passwordHash = await hashPassword(password);
    return this.db.transaction(async (tx) => {
      const [u] = await tx.insert(users).values({ ...dto, passwordHash, mustChangePassword: true }).returning({ id: users.id });
      await audit(tx, me, 'create', 'user', u.id, dto);
      return u;
    });
  }
  @Put(':id') @Can('users.write')
  async update(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: UpdateUserDto) {
    if (id === me.id && (dto.role !== me.role || !dto.isActive)) throw new AppError('CANNOT_CHANGE_SELF');
    return this.db.transaction(async (tx) => {
      const [u] = await tx.update(users).set(dto).where(eq(users.id, id)).returning({ id: users.id });
      if (!u) throw notFound();
      if (!dto.isActive) await tx.delete(sessions).where(eq(sessions.userId, id));
      await audit(tx, me, 'update', 'user', id, dto);
      return u;
    });
  }
  /** For someone who has lost their phone and their recovery codes. They are signed out and can set it up again. */
  @Post(':id/reset-two-step') @HttpCode(200) @Can('users.write')
  async resetTwoStep(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    if (id === me.id) throw new AppError('CANNOT_CHANGE_SELF');
    return this.db.transaction(async (tx) => {
      const [u] = await tx.update(users).set({ totpEnabledAt: null, totpSecret: null, totpLastStep: null, recoveryCodes: [] }).where(eq(users.id, id)).returning({ id: users.id });
      if (!u) throw notFound();
      await tx.delete(sessions).where(eq(sessions.userId, id));
      await audit(tx, me, 'two_step_reset', 'user', id);
      return u;
    });
  }
  @Post(':id/reset-password') @Can('users.write')
  async reset(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: ResetDto) {
    const passwordHash = await hashPassword(dto.password);
    return this.db.transaction(async (tx) => {
      const [u] = await tx.update(users).set({ passwordHash, mustChangePassword: true, failedLogins: 0, lockedUntil: null }).where(eq(users.id, id)).returning({ id: users.id });
      if (!u) throw notFound();
      await tx.delete(sessions).where(eq(sessions.userId, id));
      await audit(tx, me, 'reset_password', 'user', id);
      return u;
    });
  }
}

class AuditQuery extends createZodDto(z.object({ ...pageShape, entity: z.string().max(40).optional() })) {}
@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(@Inject(DB) private db: Db) {}
  @Get() @Can('audit.read')
  async list(@CurrentUser() me: Me, @Query() q: AuditQuery) {
    const scope = branchScope(me, q.branchId);
    const where = and(q.entity ? eq(auditLog.entity, q.entity) : undefined, scope ? eq(users.branchId, scope) : undefined);
    const base = () => this.db.select({ id: auditLog.id, at: auditLog.at, action: auditLog.action, entity: auditLog.entity, entityId: auditLog.entityId, data: auditLog.data, user: sql<string | null>`${users.firstName} || ' ' || ${users.lastName}` }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId));
    const items = await base().where(where).orderBy(desc(auditLog.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = await this.db.select({ total: count() }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId)).where(where);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
}
