// Locked out? Run on the server: npm run reset-password -- "Your Name" "new password"
import { config } from './config.js';
import { openDb } from './db.js';
import { hashPassword } from './auth.js';

const [name, password] = process.argv.slice(2);
if (!name || !password || password.length < 8) {
  console.error('Usage: npm run reset-password -- "Name" "new password (8+ characters)"');
  process.exit(1);
}
const db = openDb(config.dbFile);
const user = db.get('SELECT id FROM users WHERE name = ?', name);
if (!user) {
  console.error(`No account called "${name}". Accounts: ${db.all('SELECT name FROM users').map((u) => u.name).join(', ') || 'none yet'}`);
  process.exit(1);
}
db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPassword(password), user.id);
db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
console.log(`Password changed for ${name}. They have been signed out everywhere.`);
