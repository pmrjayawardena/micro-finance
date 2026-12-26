/** Usage: ADMIN_PASSWORD=... npm run create-admin -- you@example.com First Last */
import 'reflect-metadata';
import { hashPassword } from '../common/auth';
import { zPassword } from '../common/dto';
import { config } from '../config';
import { openDb } from '../db/client';
import { users } from '../db/schema';

(async () => {
  const [email, firstName, lastName] = process.argv.slice(2), password = process.env.ADMIN_PASSWORD ?? '';
  if (!email?.includes('@') || !firstName || !lastName) throw new Error('Usage: ADMIN_PASSWORD=... npm run create-admin -- you@example.com First Last');
  if (!zPassword.safeParse(password).success) throw new Error('Set ADMIN_PASSWORD to at least 10 characters with letters and numbers.');
  const h = await openDb({ url: config.databaseUrl, dataDir: config.dataDir });
  await h.db.insert(users).values({ email: email.toLowerCase(), firstName, lastName, role: 'admin', passwordHash: await hashPassword(password), mustChangePassword: true });
  await h.close();
  console.log(`Administrator ${email} created. They choose a new password at first sign-in.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
