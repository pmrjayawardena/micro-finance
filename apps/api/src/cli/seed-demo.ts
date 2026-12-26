import 'reflect-metadata';
import { count } from 'drizzle-orm';
import { config } from '../config';
import { openDb } from '../db/client';
import { users } from '../db/schema';
import { seedDemo } from './demo-data';

(async () => {
  const h = await openDb({ url: config.databaseUrl, dataDir: config.dataDir });
  const [{ n }] = await h.db.select({ n: count() }).from(users);
  if (n && process.argv.includes('--if-empty')) console.log('Existing data found, demo data not needed.');
  else await seedDemo(h.db, console.log);
  await h.close();
})().catch((e) => { console.error(e); process.exit(1); });
