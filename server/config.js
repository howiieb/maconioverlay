import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));

export const config = {
  root,
  port: Number(process.env.PORT) || 8080,
  host: process.env.HOST || '0.0.0.0',
  dbFile: process.env.DB_FILE || join(root, 'data', 'maconi.db'),
  // Set to 1 when nginx/Caddy sits in front, so client IPs and https are read
  // from X-Forwarded-* instead of the proxy's own connection.
  trustProxy: process.env.TRUST_PROXY === '1',
};
