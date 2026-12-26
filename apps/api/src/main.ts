import 'reflect-metadata';
import { createApp } from './app';
import { config } from './config';
import { openDb } from './db/client';

async function main() {
  const handle = await openDb({ url: config.databaseUrl, dataDir: config.dataDir, poolSize: config.dbPoolSize });
  const app = await createApp(handle.db);
  await app.listen(config.port, config.host);
  console.log(`API ready on http://${config.host}:${config.port}/api (${config.databaseUrl ? 'PostgreSQL server' : `embedded PostgreSQL in ${config.dataDir}`})`);
  const stop = async () => { await app.close(); await handle.close(); process.exit(0); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}
main().catch((e) => { console.error(e); process.exit(1); });
