import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { UserError } from './errors.js';

const kdf = promisify(scrypt);
const DAY = 86_400_000;
const SESSION_DAYS = 60;
export const ROLES = ['admin', 'editor', 'producer'];

export const newKey = (bytes = 18) => randomBytes(bytes).toString('base64url');
const digest = (token) => createHash('sha256').update(token).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await kdf(password, salt, 64)).toString('hex')}`;
}

async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await kdf(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

function checkNewLogin(name, password) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) throw new UserError('Pick a name of up to 40 characters.');
  if (typeof password !== 'string' || password.length < 8) throw new UserError('Use a password of at least 8 characters.');
  if (password.length > 200) throw new UserError('That password is too long.');
  return name.trim();
}

export function createAuth(db) {
  const failures = new Map(); // ip -> { count, until }
  let decoy;
  // Proves whoever completes first-run setup can see the server's log.
  let setupCode = db.get('SELECT 1 FROM users LIMIT 1') ? null : newKey(9);

  const publicUser = (u) => ({ id: u.id, name: u.name, role: u.role });

  function openSession(user) {
    const token = newKey(32);
    db.run('DELETE FROM sessions WHERE expires < ?', Date.now());
    db.run('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)', digest(token), user.id, Date.now() + SESSION_DAYS * DAY);
    return { token, maxAge: SESSION_DAYS * 86400, user: publicUser(user) };
  }

  function addUser(name, pass, role) {
    if (db.get('SELECT 1 FROM users WHERE name = ?', name)) throw new UserError('Someone already uses that name. Pick another.');
    const { lastInsertRowid } = db.run('INSERT INTO users (name, pass, role, created) VALUES (?, ?, ?, ?)', name, pass, role, Date.now());
    return { id: Number(lastInsertRowid), name, role };
  }

  const findInvite = (token) => {
    const invite = db.get('SELECT * FROM invites WHERE token = ?', digest(String(token)));
    if (!invite || invite.expires < Date.now()) throw new UserError('This invite has expired or was already used. Ask for a new one.', 404);
    return invite;
  };

  return {
    get setupCode() { return setupCode; },

    async setup({ code, name, password }) {
      if (!setupCode) throw new UserError('Setup is already done. Sign in instead.', 409);
      if (code !== setupCode) throw new UserError("That setup code doesn't match the one in the server log.", 403);
      name = checkNewLogin(name, password);
      const pass = await hashPassword(password);
      if (!setupCode) throw new UserError('Setup is already done. Sign in instead.', 409);
      const user = addUser(name, pass, 'admin');
      setupCode = null;
      return openSession(user);
    },

    async login({ name, password }, ip) {
      const now = Date.now();
      const f = failures.get(ip);
      if (f && f.count >= 8 && f.until > now) throw new UserError('Too many wrong passwords. Wait a few minutes and try again.', 429);
      // Counted before the slow check, so a burst of guesses can't all slip under the limit.
      if (failures.size > 5000) failures.clear();
      failures.set(ip, { count: (f && f.until > now ? f.count : 0) + 1, until: now + 5 * 60_000 });
      const user = db.get('SELECT * FROM users WHERE name = ?', String(name ?? '').trim());
      // Hash either way, so timing doesn't reveal which names exist.
      decoy ??= await hashPassword(newKey());
      const ok = await checkPassword(String(password ?? '').slice(0, 200), user?.pass ?? decoy);
      if (!user || !ok) throw new UserError("That name and password don't match.", 401);
      failures.delete(ip);
      return openSession(user);
    },

    userFor(token) {
      if (!token) return null;
      const row = db.get('SELECT u.*, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?', digest(token));
      return row && row.expires > Date.now() ? publicUser(row) : null;
    },
    logout: (token) => token && db.run('DELETE FROM sessions WHERE token = ?', digest(token)),

    createInvite({ role, shows, note }) {
      if (!ROLES.includes(role)) throw new UserError('Pick a role for this invite.');
      const ids = (Array.isArray(shows) ? shows : []).filter((id) => Number.isInteger(id) && db.get('SELECT 1 FROM shows WHERE id = ?', id));
      const token = newKey();
      db.run('INSERT INTO invites (token, role, shows, note, expires) VALUES (?, ?, ?, ?, ?)', digest(token), role, JSON.stringify(ids), String(note ?? '').slice(0, 60), Date.now() + 14 * DAY);
      return { token };
    },
    invites: () => db.all('SELECT id, role, note, expires FROM invites WHERE expires > ? ORDER BY id DESC', Date.now()),
    revokeInvite: (id) => db.run('DELETE FROM invites WHERE id = ?', id),
    checkInvite: (token) => ({ role: findInvite(token).role }),

    async acceptInvite({ token, name, password }) {
      findInvite(token);
      name = checkNewLogin(name, password);
      const pass = await hashPassword(password);
      return db.tx(() => {
        const invite = findInvite(token);
        const user = addUser(name, pass, invite.role);
        for (const show of JSON.parse(invite.shows)) {
          if (db.get('SELECT 1 FROM shows WHERE id = ?', show)) db.run('INSERT INTO show_members (show_id, user_id) VALUES (?, ?)', show, user.id);
        }
        db.run('DELETE FROM invites WHERE id = ?', invite.id);
        return openSession(user);
      });
    },

    users: () => db.all('SELECT id, name, role FROM users ORDER BY name COLLATE NOCASE'),
    setRole(id, role) {
      if (!ROLES.includes(role)) throw new UserError('Unknown role.');
      this.keepAnAdmin(id, role);
      db.run('UPDATE users SET role = ? WHERE id = ?', role, id);
    },
    removeUser(id) {
      this.keepAnAdmin(id, null);
      db.run('DELETE FROM users WHERE id = ?', id);
    },
    keepAnAdmin(id, nextRole) {
      const user = db.get('SELECT role FROM users WHERE id = ?', id);
      if (!user) throw new UserError('That person no longer has an account.', 404);
      if (user.role === 'admin' && nextRole !== 'admin' && db.get("SELECT COUNT(*) n FROM users WHERE role = 'admin'").n === 1) {
        throw new UserError('This is the only admin. Make someone else an admin first.');
      }
    },
    async changePassword(userId, { current, next }, keepToken) {
      const user = db.get('SELECT * FROM users WHERE id = ?', userId);
      if (!(await checkPassword(String(current ?? '').slice(0, 200), user.pass))) throw new UserError("That isn't your current password.", 403);
      checkNewLogin(user.name, next);
      db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPassword(next), userId);
      db.run('DELETE FROM sessions WHERE user_id = ? AND token != ?', userId, digest(keepToken ?? ''));
    },
  };
}
