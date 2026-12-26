import { Injectable, type PipeTransform } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { daysBetween, isDate } from '../domain/dates';
import { normalisePhone } from '../domain/nic';
import { AppError } from './errors';

const MAX_ID = 2_147_483_647;
export const zId = z.coerce.number().int().positive().max(MAX_ID);
/** An id in the address. Anything that cannot be an id is simply not found. */
@Injectable()
export class IdPipe implements PipeTransform<string, number> {
  transform(v: string) { const n = /^\d{1,10}$/.test(v) ? Number(v) : 0; if (n < 1 || n > MAX_ID) throw new AppError('NOT_FOUND', 404); return n; }
}
export const zDate = z.string().refine(isDate, 'INVALID_DATE');
export const zMoney = z.number().int().nonnegative().max(1e13);
export const zMoneyPos = z.number().int().positive().max(1e13);
export const zText = (max = 200) => z.string().trim().min(1, 'REQUIRED').max(max);
/** Empty form fields arrive as '' and are stored as null. */
export const zOpt = (max = 500) => z.string().trim().max(max).nullish().transform((v) => v || null);
export const zPhone = z.string().transform((v, ctx) => { const p = normalisePhone(v); if (!p) { ctx.addIssue({ code: 'custom', message: 'INVALID_PHONE' }); return z.NEVER; } return p; });
export const zOptPhone = z.string().nullish().transform((v, ctx) => { if (!v?.trim()) return null; const p = normalisePhone(v); if (!p) { ctx.addIssue({ code: 'custom', message: 'INVALID_PHONE' }); return z.NEVER; } return p; });
export const zOptEmail = z.string().trim().toLowerCase().nullish().transform((v, ctx) => { if (!v) return null; if (!z.email().safeParse(v).success) { ctx.addIssue({ code: 'custom', message: 'INVALID_EMAIL' }); return z.NEVER; } return v; });
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'INVALID_TIME');
export const zPassword = z.string().min(10, 'WEAK_PASSWORD').max(200).refine((p) => /\p{L}/u.test(p) && /\d/.test(p), 'WEAK_PASSWORD');
export const zMethod = z.enum(['cash', 'bank_transfer', 'cheque', 'mobile_money', 'digital_wallet']);
/** How often a centre meets. */
export const zFrequency = z.enum(['weekly', 'biweekly', 'monthly']);
/** How often a loan is repaid. */
export const zRepaid = z.enum(['daily', 'weekly', 'biweekly', 'monthly']);

export const pageShape = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(25),
  q: z.string().trim().max(100).optional(),
  branchId: zId.optional(),
};
export class PageQuery extends createZodDto(z.object(pageShape)) {}
export const optDate = zDate.optional();
export class RangeQuery extends createZodDto(z.object({ from: optDate, to: optDate, branchId: zId.optional(), centreId: zId.optional() })
  .refine((r) => !r.from || !r.to || (r.from <= r.to && daysBetween(r.from, r.to) <= 1100), { path: ['to'], message: 'RANGE_TOO_LONG' })) {}
export class ReasonDto extends createZodDto(z.object({ reason: zText(500) })) {}

export const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
