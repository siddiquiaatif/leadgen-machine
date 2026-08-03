/**
 * Create (or refresh) the local development user that LOCAL_DEV_OPEN_ID points at.
 *
 * Usage:  pnpm seed:dev-user
 *
 * Safe to re-run — it upserts on the unique openId. Refuses to run unless
 * NODE_ENV is development and DATABASE_URL points somewhere local, so it cannot
 * accidentally inject a backdoor account into a shared database.
 */
import "dotenv/config";
import mysql from "mysql2/promise";

const openId = (process.env.LOCAL_DEV_OPEN_ID ?? "").trim();
const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
const name = (process.env.LOCAL_DEV_NAME ?? "Local Developer").trim();
const email = (process.env.LOCAL_DEV_EMAIL ?? "dev@localhost").trim();

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed a dev user with NODE_ENV=production.");
  process.exit(1);
}
if (!openId) {
  console.error("LOCAL_DEV_OPEN_ID is not set in .env — nothing to seed.");
  console.error('Add e.g.  LOCAL_DEV_OPEN_ID="local-dev-user"');
  process.exit(1);
}
if (!databaseUrl) {
  console.error("DATABASE_URL is not set in .env.");
  process.exit(1);
}

const isLocalDb = /@(localhost|127\.0\.0\.1|host\.docker\.internal)[:/]/.test(databaseUrl);
if (!isLocalDb && process.env.LOCAL_DEV_ALLOW_REMOTE !== "true") {
  console.error("DATABASE_URL does not look local. Refusing to seed a bypass account into it.");
  console.error("Set LOCAL_DEV_ALLOW_REMOTE=true only if you are certain.");
  process.exit(1);
}

const conn = await mysql.createConnection(databaseUrl);
try {
  await conn.execute(
    `INSERT INTO users (openId, name, email, loginMethod, role)
     VALUES (?, ?, ?, 'local-dev', 'admin')
     ON DUPLICATE KEY UPDATE name = VALUES(name), email = VALUES(email)`,
    [openId, name, email]
  );

  const [rows] = await conn.execute(
    "SELECT id, openId, name, role FROM users WHERE openId = ? LIMIT 1",
    [openId]
  );
  const user = rows[0];
  console.log(`✓ Dev user ready: id=${user.id} openId=${user.openId} name=${user.name} role=${user.role}`);
  console.log("  Restart `pnpm dev` and reload the page — you will be signed in.");
} finally {
  await conn.end();
}
