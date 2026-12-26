import { join, resolve } from 'node:path';

const num = (name: string, fallback: number) => {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
};
const sms = process.env.SMS_PROVIDER || '';
if (sms && !['notify_lk', 'text_lk'].includes(sms)) throw new Error('SMS_PROVIDER must be notify_lk or text_lk');
if (sms && (!process.env.SMS_API_KEY || !process.env.SMS_SENDER_ID || (sms === 'notify_lk' && !process.env.SMS_USER_ID))) throw new Error('SMS_API_KEY and SMS_SENDER_ID are needed to send messages, and SMS_USER_ID for notify_lk');
export const config = {
  production: process.env.NODE_ENV === 'production',
  port: num('API_PORT', 4000),
  host: process.env.API_HOST || '127.0.0.1',
  /** PostgreSQL connection string. When empty, an embedded PostgreSQL stored in DATA_DIR is used (single machine only). */
  databaseUrl: process.env.DATABASE_URL || '',
  dataDir: process.env.DATA_DIR || resolve(join(__dirname, '../../../data/pg')),
  dbPoolSize: num('DB_POOL_SIZE', 10),
  /** Send the session cookie only over HTTPS. Turn on wherever the app is served over HTTPS. */
  secureCookies: process.env.SECURE_COOKIES === 'true',
  sessionIdleMinutes: num('SESSION_IDLE_MINUTES', 60),
  sessionMaxHours: num('SESSION_MAX_HOURS', 12),
  apiDocs: process.env.API_DOCS === 'true',
  /** Text messages: 'notify_lk' or 'text_lk'. Nothing is queued or sent while this is empty. */
  smsProvider: sms,
  smsUserId: process.env.SMS_USER_ID || '',
  smsApiKey: process.env.SMS_API_KEY || '',
  smsSenderId: process.env.SMS_SENDER_ID || '',
  assistantKey: process.env.GROQ_API_KEY || '',
  assistantModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
};
