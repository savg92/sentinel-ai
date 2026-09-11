/** Creates/updates the initial admin user. Run: bun run seed
 *  Password from ADMIN_PASSWORD_FILE / ADMIN_PASSWORD, else generated and
 *  written to secrets/admin_password.txt (mode 600) — never logged. */
import { chmod, mkdir, readFile, writeFile } from 'fs/promises';
import * as path from 'path';
import { randomBytes } from 'crypto';
import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';

async function readSecretFile(name: string): Promise<string> {
  const file = process.env[`${name}_FILE`];
  if (file) {
    try {
      return (await readFile(file, 'utf8')).trim();
    } catch {
      /* fall through */
    }
  }
  return (process.env[name] ?? '').trim();
}

async function main(): Promise<void> {
  const url = await readSecretFile('DATABASE_URL');
  if (!url) throw new Error('DATABASE_URL (or DATABASE_URL_FILE) is required — is Postgres up?');
  process.env.DATABASE_URL = url;

  let password = await readSecretFile('ADMIN_PASSWORD');
  let generated = false;
  if (!password) {
    password = randomBytes(18).toString('base64');
    generated = true;
  }

  const username = process.env.ADMIN_USERNAME ?? 'admin';
  const hash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });

  const prisma = new PrismaClient();
  await prisma.user.upsert({
    where: { username },
    update: { passwordHash: hash },
    create: { username, passwordHash: hash, role: 'admin' },
  });
  await prisma.$disconnect();

  if (generated) {
    const dir = path.resolve('secrets');
    await mkdir(dir, { recursive: true });
    const dest = path.join(dir, 'admin_password.txt');
    await writeFile(dest, password + '\n', { mode: 0x180 });
    await chmod(dest, 0o600);
    console.log(`admin '${username}' created — generated password written to secrets/admin_password.txt`);
  } else {
    console.log(`admin '${username}' created/updated from provided ADMIN_PASSWORD`);
  }
}

void main();
