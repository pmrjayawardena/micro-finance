import { CanActivate, createParamDecorator, ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { and, eq, gt } from 'drizzle-orm';
import type { Request } from 'express';
import { config } from '../config';
import { DB, type Db, type Tx } from '../db/client';
import { sessions, users } from '../db/schema';
import { AppError } from './errors';
import { can, type Permission, type Role, seesAllBranches } from './permissions';

export type Me = { id: number; role: Role; branchId: number | null; firstName: string; lastName: string; email: string; language: 'en' | 'si' | 'ta'; mustChangePassword: boolean; phone: string | null; address: string | null };
export const COOKIE = 'mf_session';
export const CLIENT_HEADER = 'x-mf-client';

const PUBLIC = 'public', PERM = 'permission';
export const Public = () => SetMetadata(PUBLIC, true);
export const Can = (...p: Permission[]) => SetMetadata(PERM, p);
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Request & { me: Me }>().me);

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, l: number, o: object) => Promise<Buffer>;
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export async function hashPassword(p: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scrypt(p, salt, 32, COST)).toString('base64')}`;
}
export async function verifyPassword(p: string, stored: string) {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  return timingSafeEqual(want, await scrypt(p, Buffer.from(salt, 'base64'), want.length, COST));
}
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

/** Branch filter for the signed-in user: null means every branch. */
export function branchScope(me: Me, requested?: number | null): number | null {
  if (seesAllBranches(me.role)) return requested ?? null;
  if (!me.branchId) throw new AppError('NO_BRANCH', 403);
  return me.branchId;
}
export function assertBranch(me: Me, branchId: number) {
  // 404, not 403: other branches' records should not be discoverable.
  if (!seesAllBranches(me.role) && me.branchId !== branchId) throw new AppError('NOT_FOUND', 404);
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(DB) private db: Db, private reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { me: Me; sessionHash: string }>();
    const meta = <T>(k: string) => this.reflector.getAllAndOverride<T>(k, [ctx.getHandler(), ctx.getClass()]);
    // Cross-site pages cannot send a custom header without CORS, which this API never enables.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.headers[CLIENT_HEADER]) throw new AppError('BAD_REQUEST', 400);
    if (meta<boolean>(PUBLIC)) return true;

    const token = req.cookies?.[COOKIE];
    if (typeof token !== 'string') throw new AppError('SIGNED_OUT', 401);
    const hash = hashToken(token);
    const [row] = await this.db.select({ s: sessions, u: users }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hash), gt(sessions.expiresAt, new Date())));
    const idle = row && Date.now() - +row.s.lastSeenAt > config.sessionIdleMinutes * 60_000;
    if (!row || !row.u.isActive || idle) {
      if (row) await this.db.delete(sessions).where(eq(sessions.tokenHash, hash));
      throw new AppError('SIGNED_OUT', 401);
    }
    if (Date.now() - +row.s.lastSeenAt > 60_000) await this.db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.tokenHash, hash));
    const u = row.u;
    req.me = { id: u.id, role: u.role, branchId: u.branchId, firstName: u.firstName, lastName: u.lastName, email: u.email, language: u.language, mustChangePassword: u.mustChangePassword, phone: u.phone, address: u.address };
    req.sessionHash = hash;
    if (u.mustChangePassword && !req.path.startsWith('/api/auth/')) throw new AppError('PASSWORD_CHANGE_REQUIRED', 403);
    const need = meta<Permission[]>(PERM);
    if (need?.length && !need.some((p) => can(u.role, p))) throw new AppError('FORBIDDEN', 403);
    return true;
  }
}
export type AuditFn = (tx: Tx, me: { id: number } | null, action: string, entity: string, entityId: string | number | null, data?: unknown) => Promise<void>;
