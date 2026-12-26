import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0] | Db;
export const DB = Symbol('DB');
const migrationsFolder = join(__dirname, '../../migrations');

export type DbHandle = { db: Db; close: () => Promise<void> };

/** Real PostgreSQL when a URL is given; otherwise the embedded build of PostgreSQL, running the same SQL and migrations. */
export async function openDb(opts: { url?: string; dataDir?: string; poolSize?: number }): Promise<DbHandle> {
  if (opts.url) {
    const pool = new Pool({ connectionString: opts.url, max: opts.poolSize ?? 10 });
    // The database may close idle connections (a restart, or a hosted one going to sleep). The pool opens new ones; without this line the whole server would stop.
    pool.on('error', (e) => console.warn(`Idle database connection closed: ${e.message}`));
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder });
    return { db, close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle: drizzleLite } = await import('drizzle-orm/pglite');
  const { migrate: migrateLite } = await import('drizzle-orm/pglite/migrator');
  if (opts.dataDir) mkdirSync(opts.dataDir, { recursive: true });
  const lite = await PGlite.create(opts.dataDir ? { dataDir: opts.dataDir } : {});
  const db = drizzleLite(lite, { schema });
  await migrateLite(db, { migrationsFolder });
  return { db: db as unknown as Db, close: () => lite.close() };
}
/** Rows from a raw query, whichever driver ran it. */
export async function rows<T>(db: Tx, query: Parameters<Db['execute']>[0]): Promise<T[]> {
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows;
}
