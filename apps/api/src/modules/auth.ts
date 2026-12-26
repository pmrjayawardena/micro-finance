import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { and, eq, ne, lt, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { audit } from '../common/audit';
import { COOKIE, CurrentUser, hashPassword, hashToken, type Me, newToken, Public, verifyPassword } from '../common/auth';
import { zOpt, zOptPhone, zPassword, zText } from '../common/dto';
import { AppError } from '../common/errors';
import { matchCode, newRecoveryCodes, newSecret } from '../domain/totp';
import { permissionsFor } from '../common/permissions';
import { config } from '../config';
import { DB, type Db } from '../db/client';
import { branches, sessions, users } from '../db/schema';

class LoginDto extends createZodDto(z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200), language: z.enum(['en', 'si', 'ta']).optional(), code: z.string().trim().max(20).optional() })) {}
class CodeDto extends createZodDto(z.object({ code: z.string().trim().max(20) })) {}
class OffDto extends createZodDto(z.object({ password: z.string().max(200) })) {}
class ProfileDto extends createZodDto(z.object({ firstName: zText(80), lastName: zText(80), phone: zOptPhone, address: zOpt(300) })) {}
class LanguageDto extends createZodDto(z.object({ language: z.enum(['en', 'si', 'ta']) })) {}
class PasswordDto extends createZodDto(z.object({ current: z.string().max(200), next: zPassword })) {}

const tidy = (c: string) => c.toUpperCase().replace(/[\s-]/g, '');
const MAX_FAILED = 5, LOCK_MINUTES = 15;
// Verified against when the email is unknown, so both cases take the same time.
const decoy = hashPassword(newToken());

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(@Inject(DB) private db: Db) {}

  @Public() @Post('login') @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const [u] = await this.db.select().from(users).where(eq(users.email, dto.email));
    if (u?.lockedUntil && u.lockedUntil > new Date()) throw new AppError('ACCOUNT_LOCKED', 423, { minutes: LOCK_MINUTES });
    const ok = await verifyPassword(dto.password, u?.passwordHash ?? (await decoy));
    // The second step is asked for only after the password is right, and wrong codes count towards the lock like wrong passwords.
    const twoStep = Boolean(u?.totpEnabledAt);
    if (u && u.isActive && ok && twoStep && !dto.code) throw new AppError('CODE_REQUIRED', 401);
    let step: number | null = null, used: string | undefined;
    if (u && ok && twoStep) { step = matchCode(u.totpSecret!, dto.code!.replace(/\s/g, ''), u.totpLastStep); if (step === null) used = u.recoveryCodes.find((h) => h === hashToken(tidy(dto.code!))); }
    const codeOk = !twoStep || step !== null || Boolean(used);
    if (!u || !u.isActive || !ok || !codeOk) {
      if (u && u.isActive && (!ok || !codeOk)) {
        const failed = u.failedLogins + 1, lock = failed >= MAX_FAILED;
        await this.db.update(users).set({ failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null }).where(eq(users.id, u.id));
        await audit(this.db, null, lock ? 'account_locked' : 'login_failed', 'user', u.id, { ip: req.ip });
      }
      throw new AppError(u && ok && u.isActive ? 'WRONG_CODE' : 'BAD_CREDENTIALS', 401);
    }
    if (step !== null || used) {
      // Marked as used in one statement, so the same code cannot open two sessions at once.
      const [mine] = await this.db.update(users).set(used ? { recoveryCodes: u.recoveryCodes.filter((h) => h !== used) } : { totpLastStep: step }).where(and(eq(users.id, u.id), used ? sql`${users.recoveryCodes} @> ${JSON.stringify([used])}::jsonb` : sql`coalesce(${users.totpLastStep}, 0) < ${step}`)).returning({ id: users.id });
      if (!mine) throw new AppError('WRONG_CODE', 401);
      if (used) await audit(this.db, u, 'used_recovery_code', 'user', u.id);
    }
    const token = newToken();
    const maxAge = config.sessionMaxHours * 3_600_000;
    await this.db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    await this.db.insert(sessions).values({ tokenHash: hashToken(token), userId: u.id, expiresAt: new Date(Date.now() + maxAge), ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 300) });
    await this.db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date(), ...(dto.language ? { language: dto.language } : {}) }).where(eq(users.id, u.id));
    await audit(this.db, u, 'login', 'user', u.id, { ip: req.ip });
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.secureCookies, path: '/', maxAge });
    return { language: dto.language ?? u.language, mustChangePassword: u.mustChangePassword };
  }

  @Post('logout') @HttpCode(204)
  async logout(@Req() req: Request & { sessionHash: string }, @Res({ passthrough: true }) res: Response) {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, req.sessionHash));
    res.clearCookie(COOKIE, { path: '/' });
  }

  @Get('me')
  async me(@CurrentUser() me: Me) {
    const [b] = me.branchId ? await this.db.select({ name: branches.name }).from(branches).where(eq(branches.id, me.branchId)) : [];
    const [u] = await this.db.select({ on: users.totpEnabledAt, left: users.recoveryCodes }).from(users).where(eq(users.id, me.id));
    return { ...me, twoStep: Boolean(u.on), recoveryLeft: u.left.length, branchName: b?.name ?? null, permissions: permissionsFor(me.role), assistantEnabled: Boolean(config.assistantKey) };
  }

  @Put('profile')
  async profile(@CurrentUser() me: Me, @Body() dto: ProfileDto) {
    await this.db.update(users).set(dto).where(eq(users.id, me.id));
    await audit(this.db, me, 'update_profile', 'user', me.id);
    return { ok: true };
  }

  @Put('language')
  async language(@CurrentUser() me: Me, @Body() dto: LanguageDto) {
    await this.db.update(users).set(dto).where(eq(users.id, me.id));
    return { ok: true };
  }

  /** Step one of turning on two-step sign-in: a new secret, not yet in force. */
  @Post('two-step/start') @HttpCode(200)
  async startTwoStep(@CurrentUser() me: Me) {
    const secret = newSecret();
    const [u] = await this.db.update(users).set({ totpSecret: secret, totpLastStep: null }).where(and(eq(users.id, me.id), sql`${users.totpEnabledAt} is null`)).returning({ id: users.id });
    if (!u) throw new AppError('TWO_STEP_ALREADY_ON');
    return { secret, uri: `otpauth://totp/${encodeURIComponent(`Microfinance:${me.email}`)}?secret=${secret}&issuer=Microfinance` };
  }
  /** Step two: a code from the app proves it works. Recovery codes are shown once and only their hashes are kept. */
  @Post('two-step/enable') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async enableTwoStep(@CurrentUser() me: Me, @Body() dto: CodeDto, @Req() req: Request & { sessionHash: string }) {
    const [u] = await this.db.select().from(users).where(eq(users.id, me.id));
    if (u.totpEnabledAt) throw new AppError('TWO_STEP_ALREADY_ON');
    const step = u.totpSecret ? matchCode(u.totpSecret, dto.code.replace(/\s/g, ''), null) : null;
    if (step === null) throw new AppError('WRONG_CODE');
    const codes = newRecoveryCodes();
    await this.db.update(users).set({ totpEnabledAt: new Date(), totpLastStep: step, recoveryCodes: codes.map((c) => hashToken(tidy(c))) }).where(eq(users.id, me.id));
    await this.db.delete(sessions).where(and(eq(sessions.userId, me.id), ne(sessions.tokenHash, req.sessionHash)));
    await audit(this.db, me, 'two_step_on', 'user', me.id);
    return { codes };
  }
  @Post('two-step/disable') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async disableTwoStep(@CurrentUser() me: Me, @Body() dto: OffDto) {
    const [u] = await this.db.select().from(users).where(eq(users.id, me.id));
    if (!(await verifyPassword(dto.password, u.passwordHash))) throw new AppError('WRONG_PASSWORD');
    await this.db.update(users).set({ totpEnabledAt: null, totpSecret: null, totpLastStep: null, recoveryCodes: [] }).where(eq(users.id, me.id));
    await audit(this.db, me, 'two_step_off', 'user', me.id);
    return { ok: true };
  }

  @Put('password') @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async password(@CurrentUser() me: Me, @Body() dto: PasswordDto, @Req() req: Request & { sessionHash: string }) {
    const [u] = await this.db.select().from(users).where(eq(users.id, me.id));
    if (!(await verifyPassword(dto.current, u.passwordHash))) throw new AppError('WRONG_PASSWORD');
    if (dto.current === dto.next) throw new AppError('SAME_PASSWORD');
    await this.db.update(users).set({ passwordHash: await hashPassword(dto.next), mustChangePassword: false }).where(eq(users.id, me.id));
    // Sign out every other device.
    await this.db.delete(sessions).where(and(eq(sessions.userId, me.id), ne(sessions.tokenHash, req.sessionHash)));
    await audit(this.db, me, 'change_password', 'user', me.id);
    return { ok: true };
  }
}
