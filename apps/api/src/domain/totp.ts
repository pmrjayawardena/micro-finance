import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Time-based one-time codes (RFC 6238): SHA-1, 6 digits, 30 seconds, as every authenticator app expects. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30;
export const newSecret = () => [...randomBytes(32)].map((b) => ALPHABET[b & 31]).join('');
function decode(secret: string) {
  let bits = 0, value = 0; const out: number[] = [];
  for (const c of secret) { value = (value << 5) | ALPHABET.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function codeAt(secret: string, step: number) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', decode(secret)).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP);
/** The step a code belongs to, allowing one step of clock difference; null when wrong or already used. */
export function matchCode(secret: string, code: string, lastStep: number | null, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  for (const d of [0, -1, 1]) { const s = currentStep(now) + d; if ((lastStep === null || s > lastStep) && timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code))) return s; }
  return null;
}
export const newRecoveryCodes = () => Array.from({ length: 8 }, () => { const s = [...randomBytes(10)].map((b) => ALPHABET[b & 31]).join(''); return `${s.slice(0, 5)}-${s.slice(5)}`; });
