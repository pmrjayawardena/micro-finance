// Starts the API and the web app together on this machine. Production uses docker-compose.yml instead.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), dev = process.argv.includes('--dev'), online = process.argv.includes('--online');
const envFile = join(root, '.env');
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split('\n')) { const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2'); }
// --online runs both parts as one hosted web service, already built, with a database kept elsewhere.
if (online) {
  const need = (ok, text) => { if (!ok) { console.error(`\n${text}\n`); process.exit(1); } };
  need(process.env.DATABASE_URL, 'Set DATABASE_URL to your PostgreSQL address. Files on this server are lost whenever it restarts.');
  need(process.env.DEMO_DATA !== 'true' || (process.env.DEMO_PASSWORD ?? '').length >= 10 && process.env.DEMO_PASSWORD !== 'Demo12345678', 'Set DEMO_PASSWORD to a password of your own, at least 10 characters. The usual demo password is public.');
  Object.assign(process.env, { NODE_ENV: 'production', SECURE_COOKIES: process.env.SECURE_COOKIES || 'true', WEB_PORT: process.env.PORT || '3000', WEB_HOST: '0.0.0.0' });
}
const demo = process.argv.includes('--demo') || (online && process.env.DEMO_DATA === 'true');
const webPort = process.env.WEB_PORT || '3000', apiPort = process.env.API_PORT || '4000', url = `http://localhost:${webPort}`;

const free = (port) => new Promise((ok) => { const s = createServer(); s.once('error', () => ok(false)); s.listen(Number(port), () => s.close(() => ok(true))); });
// A host sends visitors as soon as the web port opens, so online it must stay shut until everything is ready.
for (const p of online ? [apiPort] : [webPort, apiPort]) if (!(await free(p))) { console.error(`\nPort ${p} is already in use. Close the other program using it (it may be another copy of this app) and try again.\n`); process.exit(1); }

const run = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' }); if (r.status !== 0) process.exit(r.status ?? 1); };

// Rebuild whenever the source differs from what was last built, so an update never keeps running old code.
if (!online) {
const hash = createHash('sha256');
const walk = (path) => { if (!existsSync(path)) return; if (statSync(path).isDirectory()) { for (const f of readdirSync(path).sort()) walk(join(path, f)); } else hash.update(relative(root, path)).update(readFileSync(path)); };
for (const p of ['package-lock.json', 'apps/api/src', 'apps/api/tsconfig.json', 'apps/web/src', 'apps/web/tsconfig.json', 'apps/web/next.config.mjs']) walk(join(root, p));
const stamp = join(root, 'node_modules/.build-id'), id = hash.digest('hex'), current = existsSync(stamp) && readFileSync(stamp, 'utf8') === id;
if (!current || !existsSync(join(root, 'apps/api/dist/main.js'))) run('npm', ['run', 'build', '-w', 'apps/api'], root);
if (!dev) {
  if (!current || !existsSync(join(root, 'apps/web/.next/BUILD_ID'))) run('npm', ['run', 'build', '-w', 'apps/web'], root);
  writeFileSync(stamp, id);
}
}
if (demo) run(process.execPath, ['dist/cli/seed-demo.js', '--if-empty'], join(root, 'apps/api'));

const next = join(root, 'node_modules/next/dist/bin/next');
// Free servers have 512 MB for both parts together.
const env = online ? { ...process.env, NODE_OPTIONS: '--max-old-space-size=128 --max-semi-space-size=2', MALLOC_ARENA_MAX: '2', UV_THREADPOOL_SIZE: '2' } : process.env;
const children = [];
let stopping = false;
const stop = (code = 0) => { if (stopping) return; stopping = true; children.forEach((c) => c.kill('SIGTERM')); setTimeout(() => process.exit(code), 1500); };
const start = (args, app) => { const c = spawn(process.execPath, args, { cwd: join(root, app), stdio: 'inherit', env }); children.push(c); c.on('exit', (code) => stop(code ?? 0)); };
const startWeb = () => start([next, dev ? 'dev' : 'start', '-p', webPort, '-H', process.env.WEB_HOST || '127.0.0.1'], 'apps/web');
start(['dist/main.js'], 'apps/api');
if (!online) startWeb();
process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());

for (let i = 0; i < 120 && !stopping; i++) { try { if ((await fetch(`http://127.0.0.1:${apiPort}/api/health`)).ok) break; } catch { /* still starting */ } await new Promise((r) => setTimeout(r, 500)); }
if (online && !stopping) startWeb();
if (!stopping) { console.log(`\n  Ready: ${url}\n  Press Ctrl+C to stop.\n`); if (process.argv.includes('--open')) spawn(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [url], { stdio: 'ignore' }).on('error', () => {}); }
