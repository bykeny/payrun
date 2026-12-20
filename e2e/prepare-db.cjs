// Creates the e2e database if it does not exist yet. Runs before the server
// that Playwright starts (see playwright.config.ts).
//
// That server resets the database on boot (DEMO_RESET_ON_BOOT=true), so this
// refuses any database whose name does not contain "e2e": pointing the smoke
// test at a dev database by mistake must not wipe it.
const { Client } = require("pg");

const url = new URL(process.env.DATABASE_URL ?? "");
const dbName = decodeURIComponent(url.pathname.slice(1));

if (!/^[a-z0-9_]*e2e[a-z0-9_]*$/.test(dbName)) {
  console.error(
    `Refusing to use database "${dbName}" for e2e tests: its name must contain "e2e".`,
  );
  process.exit(1);
}

url.pathname = "/postgres";

(async () => {
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  const existing = await client.query(
    "SELECT 1 FROM pg_database WHERE datname = $1",
    [dbName],
  );
  if (existing.rowCount === 0) {
    await client.query(`CREATE DATABASE "${dbName}"`);
    console.log(`Created database ${dbName}`);
  }
  await client.end();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
