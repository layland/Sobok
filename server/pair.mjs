import { randomBytes } from 'node:crypto';
import { createPool, digest, migrate } from './db.mjs';

const db = createPool();
try {
  await migrate(db);
  const code = randomBytes(10).toString('hex');
  await db.query("DELETE FROM pairing_codes WHERE expires <= now()");
  await db.query("INSERT INTO pairing_codes VALUES ($1, now() + interval '15 minutes')", [digest(code)]);
  console.log(`15분 동안 한 번 사용할 수 있는 연결 코드: ${code}`);
} finally {
  await db.end();
}
