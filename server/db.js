import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pass TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','editor','producer')), created INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
  );
  CREATE TABLE invites (
    id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, role TEXT NOT NULL, shows TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '', expires INTEGER NOT NULL
  );
  CREATE TABLE people (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, social TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE tracks (
    id INTEGER PRIMARY KEY, iracing_id INTEGER UNIQUE, name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', opened TEXT NOT NULL DEFAULT '',
    length_mi REAL, banking TEXT NOT NULL DEFAULT '', turns INTEGER, pit_speed INTEGER,
    direction TEXT NOT NULL DEFAULT '', svg TEXT, svg_version INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX tracks_name ON tracks (name COLLATE NOCASE, config COLLATE NOCASE);
  CREATE TABLE shows (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, output_key TEXT NOT NULL UNIQUE, control_key TEXT NOT NULL UNIQUE,
    state TEXT NOT NULL, created INTEGER NOT NULL
  );
  CREATE TABLE show_members (
    show_id INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (show_id, user_id)
  );
  `,
  // The first seed listed the straights as well; banking now means the turns.
  `UPDATE tracks SET banking = '18-20°' WHERE iracing_id = 20 AND banking = '18-20° / 4°';`,
];

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const cache = new Map();
  const prep = (sql) => cache.get(sql) ?? cache.set(sql, raw.prepare(sql)).get(sql);
  let depth = 0;
  const db = {
    get: (sql, ...a) => prep(sql).get(...a),
    all: (sql, ...a) => prep(sql).all(...a),
    run: (sql, ...a) => prep(sql).run(...a),
    tx(fn) {
      if (depth) return fn();
      raw.exec('BEGIN IMMEDIATE');
      depth++;
      try {
        const out = fn();
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
    close: () => raw.close(),
  };
  const { user_version: version } = raw.prepare('PRAGMA user_version').get();
  db.tx(() => {
    MIGRATIONS.slice(version).forEach((sql) => raw.exec(sql));
    raw.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
  });
  return db;
}
