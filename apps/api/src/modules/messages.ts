import { Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { config } from '../config';
import { type Db, rows, type Tx } from '../db/client';
import { messagesOut } from '../db/schema';
import { today } from '../domain/dates';

type Lang = 'en' | 'si' | 'ta';
export type MessageKind = 'receipt' | 'paid_out' | 'due_soon' | 'late';
type Values = { amount: number; balance?: number; date?: string; due?: number; receipt?: string };
const RS = { en: 'Rs ', si: 'රු. ', ta: 'ரூ. ' };
const TEXT: Record<MessageKind, Record<Lang, string>> = {
  receipt: { en: '{company}: {amount} received for loan {loan}. Receipt {receipt}. Balance {balance}.', si: '{company}: {loan} ණයට {amount} ලැබුණි. රිසිට්පත {receipt}. ඉතිරි ශේෂය {balance}.', ta: '{company}: {loan} கடனுக்கு {amount} பெறப்பட்டது. ரசீது {receipt}. மீதி {balance}.' },
  paid_out: { en: '{company}: loan {loan} paid out, {amount}. First installment {due} on {date}.', si: '{company}: {loan} ණය නිකුත් කළා, {amount}. පළමු වාරිකය {due}, {date} දින.', ta: '{company}: {loan} கடன் வழங்கப்பட்டது, {amount}. முதல் தவணை {due}, {date} அன்று.' },
  due_soon: { en: '{company}: {amount} is due on {date} for loan {loan}.', si: '{company}: {loan} ණයේ {amount} වාරිකය {date} දින ගෙවිය යුතුයි.', ta: '{company}: {loan} கடனுக்கு {amount} தவணை {date} அன்று செலுத்த வேண்டும்.' },
  late: { en: '{company}: {amount} for loan {loan} was due on {date}. If you have trouble paying, please talk to us.', si: '{company}: {loan} ණයේ {amount} වාරිකය {date} දින ගෙවිය යුතුව තිබුණි. ගෙවීමට අපහසු නම් අප හා කතා කරන්න.', ta: '{company}: {loan} கடனுக்கான {amount}, {date} அன்று செலுத்தப்பட வேண்டியிருந்தது. செலுத்த சிரமம் இருந்தால் எங்களுடன் பேசுங்கள்.' },
};
const rupees = (c: number, l: Lang) => RS[l] + (c / 100).toLocaleString('en-LK', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
export function messageText(kind: MessageKind, lang: Lang, company: string, loan: string, v: Values) {
  const fill: Record<string, string> = { company, loan, amount: rupees(v.amount, lang), balance: rupees(v.balance ?? 0, lang), due: rupees(v.due ?? 0, lang), date: v.date ?? '', receipt: v.receipt ?? '' };
  return TEXT[kind][lang].replace(/\{(\w+)\}/g, (_, k) => fill[k]);
}

/** Queues a message to the borrower, or to a group's leader, in their language. Does nothing until a provider is set. */
export async function queueMessage(tx: Tx, kind: MessageKind, loanId: number, dedupeKey: string, v: Values) {
  if (!config.smsProvider) return;
  const [to] = await rows<any>(tx, sql`select l.number, c.id, c.phone, c.language, (select name from company) as company from loans l left join groups g on g.id = l.group_id join clients c on c.id = coalesce(l.client_id, g.leader_id) where l.id = ${loanId} and c.sms_opt_in`);
  if (!to) return;
  await tx.insert(messagesOut).values({ kind, dedupeKey, loanId, clientId: to.id, phone: to.phone, body: messageText(kind, to.language, to.company, to.number, v) }).onConflictDoNothing();
}

/** Reminders before an installment is due, and one notice three days after a missed one. Never more than one of each per installment. */
/** Daily loans get no reminder before each installment, and only one text when they fall behind. */
export async function queueReminders(db: Db, t = today()) {
  if (!config.smsProvider) return;
  const due = await rows<any>(db, sql`select i.id, i.loan_id as "loanId", i.due_on::text as "dueOn", (i.principal + i.interest - i.principal_paid - i.interest_paid)::float8 as amount, i.due_on < ${t} as late from installments i join loans l on l.id = i.loan_id, company co
    where l.status = 'active' and i.principal_paid + i.interest_paid < i.principal + i.interest and ((co.reminder_days > 0 and l.frequency <> 'daily' and i.due_on = ${t}::date + co.reminder_days) or (i.due_on = ${t}::date - 3 and (l.frequency <> 'daily' or not exists (select 1 from installments e where e.loan_id = i.loan_id and e.number < i.number and e.principal_paid + e.interest_paid < e.principal + e.interest))))`);
  for (const d of due) await queueMessage(db, d.late ? 'late' : 'due_soon', d.loanId, `${d.late ? 'late' : 'due'}-${d.id}`, { amount: d.amount, date: d.dueOn });
}

/** Sri Lankan numbers in the form the providers expect: 94711234567. */
export const international = (phone: string) => phone.replace(/\D/g, '').replace(/^0/, '94');

async function send(phone: string, body: string) {
  const unicode = /[^\x00-\x7f]/.test(body), to = international(phone);
  const req = config.smsProvider === 'notify_lk'
    ? { url: 'https://app.notify.lk/api/v1/send', init: { body: new URLSearchParams({ user_id: config.smsUserId, api_key: config.smsApiKey, sender_id: config.smsSenderId, to, message: body, ...(unicode ? { type: 'unicode' } : {}) }) } }
    : { url: 'https://app.text.lk/api/v3/sms/send', init: { headers: { Authorization: `Bearer ${config.smsApiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ recipient: to, sender_id: config.smsSenderId, type: 'plain', message: body }) } };
  const r = await fetch(process.env.SMS_TEST_URL || req.url, { method: 'POST', signal: AbortSignal.timeout(15_000), ...req.init });
  const answer = (await r.json().catch(() => null)) as { status?: string; message?: string } | null;
  if (!r.ok || answer?.status !== 'success') throw new Error((typeof answer?.message === 'string' && answer.message) || `HTTP ${r.status}`);
}

const MAX_TRIES = 3, log = new Logger('Messages');
/** Sends what is waiting. Rows are claimed first, so two servers never send the same message. */
export async function sendQueued(db: Db) {
  if (!config.smsProvider) return 0;
  // A row still marked as sending after ten minutes means the server stopped half way. It may have gone out, so a person decides.
  await db.execute(sql`update messages_out set status = 'failed', error = 'Interrupted while sending' where status = 'sending' and next_try_at < now()`);
  const batch = await rows<any>(db, sql`update messages_out set status = 'sending', attempts = attempts + 1, next_try_at = now() + interval '10 minutes' where id in (select id from messages_out where status = 'queued' and next_try_at <= now() order by id limit 25 for update skip locked) returning id, phone, body, attempts`);
  for (const m of batch) {
    try { await send(m.phone, m.body); await db.update(messagesOut).set({ status: 'sent', sentAt: new Date(), error: null }).where(eq(messagesOut.id, m.id)); } catch (e) {
      const error = String((e as Error).message).slice(0, 200);
      log.warn(`message ${m.id}: ${error}`);
      await db.update(messagesOut).set({ status: m.attempts >= MAX_TRIES ? 'failed' : 'queued', error, nextTryAt: new Date(Date.now() + 5 * 60_000 * m.attempts) }).where(eq(messagesOut.id, m.id));
    }
  }
  return batch.length;
}
