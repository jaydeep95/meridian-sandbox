/** SQLite connection using Node's built-in driver (no native build step). */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { SCHEMA } from './schema';

const DB_PATH = process.env.MERIDIAN_DB ?? resolve(process.cwd(), 'app', 'meridian-app.db');

let handle: DatabaseSync | null = null;

export function db(): DatabaseSync {
  if (!handle) {
    mkdirSync(dirname(DB_PATH), { recursive: true });
    handle = new DatabaseSync(DB_PATH);
    handle.exec('PRAGMA foreign_keys = ON');
    handle.exec(SCHEMA);
  }
  return handle;
}

export function resetDb(): void {
  handle?.close();
  handle = null;
}

export function all<T>(sql: string, params: Record<string, unknown> = {}): T[] {
  return db().prepare(sql).all(params as never) as T[];
}

export function one<T>(sql: string, params: Record<string, unknown> = {}): T | undefined {
  return db().prepare(sql).get(params as never) as T | undefined;
}

export function run(sql: string, params: Record<string, unknown> = {}): void {
  db().prepare(sql).run(params as never);
}
