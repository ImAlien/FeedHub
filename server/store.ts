import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import type { State } from '../shared/types';
import { seedState, addMissingBuiltins } from './seed';

export interface Storage { read(): State; change<T>(fn: (state: State) => T | Promise<T>): Promise<T>; close(): Promise<void> }
const models: Record<keyof State, string> = {
  users: 'user', sessions: 'session', plugins: 'plugin', versions: 'pluginVersion', installations: 'installation',
  items: 'feedItem', deliveries: 'delivery', interactions: 'interaction', jobs: 'fetchJob', logs: 'fetchLog',
  reports: 'report', notifications: 'notification', ratings: 'rating', events: 'analyticsEvent', blockedDomains: 'blockedDomain',
};

// A single API process owns the state. Mutations commit atomically before becoming visible.
// PostgreSQL uses individual tables; this MVP intentionally supports one API replica.
export async function createStore(options: { file?: string; demo?: boolean; postgres?: boolean; memory?: boolean } = {}): Promise<Storage> {
  const file = resolve(options.file || process.env.DATA_FILE || './data/feedhub.json');
  const demo = options.demo ?? (process.env.SEED_DEMO !== 'false' && process.env.NODE_ENV !== 'production');
  const postgres = options.postgres ?? process.env.STORAGE_DRIVER === 'postgres';
  let db: PrismaClient | undefined;
  let lockClient: Client | undefined;
  let state: State;
  if (postgres) {
    lockClient = new Client({ connectionString: process.env.DATABASE_URL });
    await lockClient.connect();
    const lock = await lockClient.query('SELECT pg_try_advisory_lock(118111141, 1) AS acquired');
    if (!lock.rows[0].acquired) { await lockClient.end(); throw new Error('已有 FeedHub API 实例连接此数据库；MVP 仅支持单实例。'); }
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
    const loaded = {} as State;
    for (const [key, model] of Object.entries(models)) {
      // Prisma's delegates are structurally identical here, with different row types.
      (loaded as unknown as Record<string, unknown>)[key] = await (db as unknown as Record<string, { findMany(): Promise<unknown[]> }>)[model].findMany();
    }
    state = loaded.users.length ? loaded : await seedState(demo);
  } else {
    try { state = options.memory ? await seedState(demo) : JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; state = await seedState(demo); }
  }
  async function persist(next: State, previous?: State) {
    if (options.memory) return;
    if (db) {
      await db.$transaction(async tx => {
        // Delete dependents first, so relational foreign keys remain valid.
        if (previous) for (const [key, model] of Object.entries(models).reverse()) {
          const remaining = new Set(next[key as keyof State].map(row => row.id));
          const deleted = previous[key as keyof State].filter(row => !remaining.has(row.id)).map(row => row.id);
          if (deleted.length) await (tx as unknown as Record<string, { deleteMany(args: unknown): Promise<unknown> }>)[model].deleteMany({ where: { id: { in: deleted } } });
        }
        for (const [key, model] of Object.entries(models)) {
          const rows = next[key as keyof State];
          const before = new Map(previous?.[key as keyof State].map(row => [row.id, JSON.stringify(row)]) || []);
          const delegate = (tx as unknown as Record<string, { deleteMany(args: unknown): Promise<unknown>; upsert(args: unknown): Promise<unknown> }>)[model];
          for (const row of rows) {
            if (before.get(row.id) === JSON.stringify(row)) continue;
            const data = JSON.parse(JSON.stringify(row));
            await delegate.upsert({ where: { id: row.id }, create: data, update: data });
          }
        }
      }, { timeout: 30000 });
    } else {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    }
  }
  await addMissingBuiltins(state);
  await persist(state);
  let tail: Promise<unknown> = Promise.resolve();
  return {
    read: () => state,
    change<T>(fn: (state: State) => T | Promise<T>) {
      const operation = tail.then(async () => {
        const next = structuredClone(state);
        const result = await fn(next);
        await persist(next, state);
        state = next;
        return result;
      });
      tail = operation.catch(() => {});
      return operation;
    },
    async close() { await tail; await db?.$disconnect(); await lockClient?.end(); },
  };
}
