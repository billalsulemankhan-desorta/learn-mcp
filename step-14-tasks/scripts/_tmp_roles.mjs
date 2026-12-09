// Temporary helper: sets app_connector's password on every tenant database,
// then checks that the connector can connect. Deleted after use.
import { Client } from "pg";

const urls = [process.env.DATABASE_URL, ...JSON.parse(process.env.TENANT_DATABASE_URLS ?? "[]")];
const password = process.env.CONNECTOR_PASSWORD;

for (const url of urls) {
  const host = new URL(url).host;
  const owner = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  owner.on("error", (err) => console.error("[pg]", err.message));
  try {
    await owner.connect();
    const { rows } = await owner.query(
      "SELECT format('ALTER ROLE app_connector WITH PASSWORD %L', $1::text) AS sql",
      [password],
    );
    await owner.query(rows[0].sql);
    console.log("password set on", host);

    const connectorUrl = `postgresql://app_connector:${password}@${host}/neondb?sslmode=require`;
    const connector = new Client({ connectionString: connectorUrl, ssl: { rejectUnauthorized: false } });
    connector.on("error", (err) => console.error("[pg]", err.message));
    await connector.connect();
    const who = await connector.query(
      "SELECT current_user AS role, current_setting('is_superuser') AS superuser, rolbypassrls FROM pg_roles WHERE rolname = current_user",
    );
    console.log("connector check:", host, who.rows[0]);
    await connector.end();
  } catch (err) {
    console.error(`FAILED on ${host}:`, err.message);
  } finally {
    await owner.end().catch(() => {});
  }
}
