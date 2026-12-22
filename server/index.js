import { config } from './config.js';
import { createApp } from './app.js';

const app = createApp(config);
const port = await app.listen();
console.log(`Maconi Graphics is running on http://localhost:${port}`);
if (app.auth.setupCode) {
  console.log(`\n  First run. Create your admin account here:\n\n    http://localhost:${port}/setup?code=${app.auth.setupCode}\n\n  (Swap in your own domain if you're setting this up remotely.)\n`);
}

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await app.close();
    process.exit(0);
  });
}
