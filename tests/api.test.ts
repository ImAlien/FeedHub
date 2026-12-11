import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { createStore } from '../server/store';
import { buildApp } from '../server/app';
import { loadBuiltins } from '../server/plugins/catalog';
import type { Manifest } from '../shared/types';
import type { LightMyRequestResponse } from 'fastify';

const template = (await loadBuiltins())[0].manifest;
const manifest: Manifest = { ...template, id: 'integration-feed', name: 'Integration Feed', permissions: { network: [] }, configSchema: { type: 'object', properties: { title: { type: 'string', title: 'Title', default: 'Integration item' } } } };
const code = 'export async function fetchFeed(config, context) { await context.logger.info("integration run"); return [{ title: config.title, url: "https://example.com/integration", tags: ["test"] }]; }';

test('account, developer, review, install, fetch, library and authorization lifecycle', async t => {
  const store = await createStore({ memory: true, demo: true }); const app = await buildApp(store, { logger: false, demo: true, scheduler: false }); t.after(() => app.close());
  const send = async (method: 'GET'|'POST'|'PATCH'|'DELETE', url: string, payload?: Record<string, unknown>, session?: string) => app.inject({ method, url: '/api' + url, ...(payload === undefined ? {} : { payload }), headers: session ? { cookie: session } : {} });
  const register = await send('POST', '/auth/register', { name: 'Alice', email: 'alice@example.com', password: 'correct-test-password' }); assert.equal(register.statusCode, 200);
  const alice = register.headers['set-cookie']!.toString().split(';')[0];
  const bobRes = await send('POST', '/auth/register', { name: 'Bob', email: 'bob@example.com', password: 'correct-test-password' }); const bob = bobRes.headers['set-cookie']!.toString().split(';')[0];
  assert.equal((await send('GET', '/admin', undefined, alice)).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/refresh', payload: {}, headers: { origin: 'https://evil.example', cookie: alice } })).statusCode, 403);
  assert.equal((await send('POST', '/auth/login', { email:'alice@example.com', password:'wrong-password' })).statusCode, 401);
  assert.equal((await send('GET', '/feed', undefined, alice)).json().total, 0);
  const created = await send('POST', '/developer/plugins', { manifest, code }, alice); assert.equal(created.statusCode, 200, created.body); const id = created.json().version.id;
  assert.equal((await send('POST', '/developer/plugins', { manifest:{ ...manifest, version:'1.0.1' }, code }, bob)).statusCode, 403);
  assert.equal((await send('POST', `/plugins/${manifest.id}/install`, {}, alice)).statusCode, 404);
  const tested = await send('POST', `/developer/versions/${id}/test`, { config:{} }, alice); assert.equal(tested.json().ok, true, tested.body); assert.equal(tested.json().items.length, 1);
  assert.equal((await send('POST', `/developer/versions/${id}/test`, { config:{} }, bob)).statusCode, 403);
  assert.equal((await send('POST', `/developer/versions/${id}/submit`, {}, alice)).statusCode, 200);
  const adminRes = await send('POST', '/auth/demo-admin', {}); const admin = adminRes.headers['set-cookie']!.toString().split(';')[0];
  assert.equal((await send('GET', '/admin', undefined, admin)).json().pending.length, 1);
  assert.equal((await send('POST', `/admin/versions/${id}/review`, { approved:true, note:'Reviewed public source and isolated test.' }, admin)).statusCode, 200);
  const installed = await send('POST', `/plugins/${manifest.id}/install`, {}, alice); assert.equal(installed.statusCode, 200, installed.body); const subscription = installed.json().installation;
  assert.equal((await send('PATCH', `/subscriptions/${subscription.id}`, { enabled:false }, bob)).statusCode, 404);
  assert.equal((await send('PATCH', `/subscriptions/${subscription.id}`, { config:{ invalid:true } }, alice)).statusCode, 400);
  const deadline = Date.now() + 8000; let jobs;
  do { jobs = (await send('GET', '/jobs', undefined, alice)).json().jobs; if (jobs[0]?.status === 'success' || jobs[0]?.status === 'failed') break; await new Promise(resolve => setTimeout(resolve, 50)); } while (Date.now() < deadline);
  assert.equal(jobs[0].status, 'success', JSON.stringify(jobs));
  const feed = (await send('GET', '/feed', undefined, alice)).json(); assert.equal(feed.items.length, 1); const item = feed.items[0];
  assert.equal(item.title, 'Integration item'); assert.equal((await send('GET', '/feed', undefined, bob)).json().items.length, 0);
  assert.equal((await send('GET', `/items/${item.id}`, undefined, bob)).statusCode, 404);
  assert.equal((await send('PATCH', `/items/${item.id}/interaction`, { saved:true, liked:true, read:true }, alice)).statusCode, 200);
  assert.equal((await send('GET', '/feed?mode=saved', undefined, alice)).json().items.length, 1);
  assert.equal((await send('GET', '/feed?mode=history', undefined, alice)).json().items.length, 1);
  assert.equal((await send('GET', '/feed?q=not-found', undefined, alice)).json().items.length, 0);
  for (let i=0;i<2;i++) await send('POST', '/events', { itemId:item.id, kind:'impression' }, alice);
  assert.equal((await send('GET', '/admin', undefined, admin)).json().metrics.impressions, 1);
  assert.equal((await send('POST', `/plugins/${manifest.id}/rating`, { score:5 }, alice)).statusCode, 200);
  assert.equal((await send('POST', `/plugins/${manifest.id}/reports`, { reason:'Please review this source carefully.' }, alice)).statusCode, 200);
  await send('PATCH', `/subscriptions/${subscription.id}`, { enabled:false }, alice);
  assert.equal((await send('GET', '/feed', undefined, alice)).json().items.length, 0);
  assert.equal((await send('GET', '/feed?mode=saved', undefined, alice)).json().items.length, 1);
  await send('DELETE', `/subscriptions/${subscription.id}`, undefined, alice);
  assert.equal((await send('GET', '/feed?mode=saved', undefined, alice)).json().items.length, 1);
  await send('PATCH', `/admin/plugins/${manifest.id}`, { status:'unlisted' }, admin);
  assert.equal((await send('GET', '/feed?mode=saved', undefined, alice)).json().items.length, 0);
  await send('POST', '/auth/logout', {}, alice);
  assert.equal((await send('GET', '/me', undefined, alice)).json().user.id, 'demo');
});

test('cursor pagination stays ordered without duplicates and rejects invalid cursors', async t => {
  const store = await createStore({ memory:true, demo:true }); const app = await buildApp(store, { logger:false, demo:true, scheduler:false }); t.after(() => app.close());
  const all = [] as string[]; let cursor: string | null = null;
  do { const response: LightMyRequestResponse = await app.inject({ url: '/api/feed?limit=3&sort=hot' + (cursor ? `&cursor=${cursor}` : '') }); assert.equal(response.statusCode, 200); const data = response.json(); all.push(...data.items.map((row: {id:string}) => row.id)); cursor = data.nextCursor; } while (cursor);
  assert.equal(all.length, 18); assert.equal(new Set(all).size, 18);
  assert.equal((await app.inject({ url:'/api/feed?cursor=bad' })).statusCode, 400);
});

test('ZIP upload accepts a bounded root package and rejects traversal paths', async t => {
  const store = await createStore({ memory:true, demo:true }); const app = await buildApp(store, { logger:false, demo:true, scheduler:false }); t.after(() => app.close());
  async function upload(files: Record<string,Uint8Array>) {
    const zip = zipSync(files); const boundary = 'feedhub-boundary';
    const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="plugin.zip"\r\nContent-Type: application/zip\r\n\r\n`), Buffer.from(zip), Buffer.from(`\r\n--${boundary}--\r\n`)]);
    return app.inject({ method:'POST', url:'/api/developer/upload', headers:{ 'content-type':`multipart/form-data; boundary=${boundary}` }, payload });
  }
  const good = await upload({ 'manifest.json':strToU8(JSON.stringify(manifest)), 'index.js':strToU8(code) }); assert.equal(good.statusCode, 200, good.body);
  const bad = await upload({ '../escape.js':strToU8('bad') }); assert.equal(bad.statusCode, 400);
});

test('local mutations are durable, serialized and rollback on failure', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'feedhub-test-')); t.after(() => rm(directory, { recursive:true, force:true }));
  const file = join(directory, 'state.json'); const store = await createStore({ file, demo:false });
  await Promise.all(Array.from({ length:8 }, (_, i) => store.change(state => { state.notifications.push({ id:String(i), userId:'admin', title:'durable', body:'saved', read:false, createdAt:new Date().toISOString() }); })));
  await assert.rejects(store.change(state => { state.notifications = []; throw new Error('rollback'); })); await store.close();
  const reopened = await createStore({ file, demo:false }); assert.equal(reopened.read().notifications.length, 8); await reopened.close();
});

test('non-demo deployment requires authentication and disables demo escalation', async t => {
  const store = await createStore({ memory:true, demo:false }); const app = await buildApp(store, { logger:false, demo:false, scheduler:false }); t.after(() => app.close());
  assert.equal((await app.inject({ url:'/api/feed' })).statusCode, 401);
  assert.equal((await app.inject({ method:'POST', url:'/api/auth/demo-admin' })).statusCode, 404);
  assert.equal((await app.inject({ url:'/api/plugins' })).statusCode, 200);
});
