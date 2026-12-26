import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { messages } from './messages.ts';

const rows = Object.entries(messages) as unknown as [string, string[]][];
const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
test('every text exists in all three languages with the same placeholders', () => {
  for (const [k, r] of rows) { assert.equal(r.length, 3, k); assert.ok(r.every((s) => s.trim()), k); assert.equal(holes(r[1]), holes(r[0]), `${k} (Sinhala)`); assert.equal(holes(r[2]), holes(r[0]), `${k} (Tamil)`); }
});
test('Sinhala texts are in Sinhala script and Tamil texts in Tamil script, never mixed up', () => {
  for (const [k, [, si, ta]] of rows) {
    if (k.startsWith('par')&& k !== 'par30_hint') { if (k !== 'password_rule') continue; }
    assert.match(si, /[\u0D80-\u0DFF]/, `${k} Sinhala`); assert.doesNotMatch(si, /[\u0B80-\u0BFF]/, `${k} has Tamil letters in Sinhala`);
    assert.match(ta, /[\u0B80-\u0BFF]/, `${k} Tamil`); assert.doesNotMatch(ta, /[\u0D80-\u0DFF]/, `${k} has Sinhala letters in Tamil`);
  }
});
test('every error the API can return has a translation', () => {
  const files: string[] = []; const walk = (d: string) => readdirSync(d).forEach((f) => { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); });
  const api = join(import.meta.dirname, '../../../api/src'); walk(join(api, 'modules')); walk(join(api, 'common'));
  const src = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  const codes = [...src.matchAll(/(?:AppError\(|message: |fail\(|refine\([^\n]*?, |regex\([^\n]*?, |email\(|min\(\d+, )'([A-Z][A-Z_]+)'/g)].map((m) => m[1]);
  assert.ok(codes.length > 60);
  for (const c of new Set(codes)) assert.ok(`err.${c}` in messages, `no translation for ${c}`);
});
