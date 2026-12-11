import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { readQimaiPage } from '../scripts/qimai-dom';
import { qimaiSnapshotSchema, type QimaiSnapshot } from '../shared/qimai';
import { loadBuiltins } from '../server/plugins/catalog';
import { runPlugin } from '../server/plugins/runner';
import { checksum, sign } from '../server/plugins/signing';
import { createStore } from '../server/store';
import { buildApp } from '../server/app';
import { Scheduler } from '../server/scheduler';
import type { PluginVersion } from '../shared/types';

function snapshot(): QimaiSnapshot {
  return { schemaVersion:1, source:'https://www.qimai.cn/rank/globalrank', date:'2026-01-01', device:'iphone', capturedAt:'2026-01-01T08:00:00.000Z',
    boards: (['cn','us'] as const).flatMap(country => (['apps','games'] as const).flatMap(category => (['free','grossing'] as const).map(chart => ({ country, category, chart, entries:Array.from({length:10},(_,i) => ({rank:i+1,appId:String(100000+i),name:`测试产品 ${i+1}`})) })))) };
}
const builtin = (await loadBuiltins()).find(plugin => plugin.manifest.id === 'qimai-rank')!;
function version(code = builtin.code, input = true): PluginVersion {
  const manifest = { ...builtin.manifest, permissions: { network:[], input } };
  const hash = checksum(manifest,code);
  return {id:'qimai-rank@1.0.0',pluginId:'qimai-rank',manifest,code,checksum:hash,signature:sign(hash),status:'approved',reviewNote:'test',createdAt:new Date().toISOString()};
}
test('Qimai validates all eight complete, distinct charts and refuses partial or credential-bearing input', () => {
  assert.equal(qimaiSnapshotSchema.parse(snapshot()).boards.length,8);
  for (const mutate of [
    (s: QimaiSnapshot) => { s.boards.pop(); },
    (s: QimaiSnapshot) => { s.boards[7] = s.boards[0]; },
    (s: QimaiSnapshot) => { s.boards[0].entries.pop(); },
    (s: QimaiSnapshot) => { s.boards[0].entries[1].rank = 1; },
    (s: QimaiSnapshot) => { s.boards[0].entries[1].appId = s.boards[0].entries[0].appId; },
    (s: QimaiSnapshot) => { s.boards[0].entries[0].name = '暂无数据'; },
    (s: QimaiSnapshot) => { s.date = '2026-02-30'; },
    (s: QimaiSnapshot) => { s.capturedAt = '2099-01-01T00:00:00Z'; },
  ]) { const value = snapshot(); mutate(value); assert.equal(qimaiSnapshotSchema.safeParse(value).success,false); }
  assert.equal(qimaiSnapshotSchema.safeParse({...snapshot(),cookie:'never store credentials'}).success,false);
  assert.equal(qimaiSnapshotSchema.safeParse({...snapshot(),device:'ipad'}).success,false);
});

test('browser extractor serializes without Node helpers and rejects a stale selection', () => {
  const source = '(' + readQimaiPage.toString() + ')()';
  assert.throws(() => runInNewContext(source, {
    window: { location: { pathname:'/rank/globalrank/date/2026-01-01/genre/5000/device/iphone/area/0/brand/free' } },
    document: { querySelectorAll: () => [] },
  }), /筛选条件与当前地址不一致/);
  assert.throws(() => runInNewContext(source, { window:{location:{pathname:'/rank/globalrank'}} }), /请选择/);
});

test('Qimai runs inside QuickJS, keeps eight rows distinct, filters charts and isolates imported items', async () => {
  const input = snapshot();
  const all = await runPlugin(version(),{}, {input, inputScope:'alice'});
  assert.equal(all.items.length,8); assert.equal(new Set(all.items.map(item => item.id)).size,8);
  assert.ok(all.items.every(item => item.summary.includes('10. 测试产品 10') && !item.demo));
  assert.ok(all.logs.some(log => log.level === 'warn'));
  const filtered = await runPlugin(version(),{country:'美国',category:'游戏',chart:'畅销榜'}, {input,inputScope:'alice'});
  assert.equal(filtered.items.length,1); assert.match(filtered.items[0].title,/美国 · 游戏 · 畅销榜/);
  const bob = await runPlugin(version(),{}, {input,inputScope:'bob'});
  assert.ok(bob.items.every(item => !all.items.some(other => other.id === item.id)));
  await assert.rejects(runPlugin(version(),{}), /请先/);
  await assert.rejects(runPlugin(version('export async function fetchFeed(config, context) { await context.input(); return []; }',false),{}, {input}), /未声明/);
});

test('Qimai imports persist, are owner-scoped, refresh the right cache and retain saved historical entries', async t => {
  const directory = await mkdtemp(join(tmpdir(),'qimai-test-')); t.after(() => rm(directory,{recursive:true,force:true}));
  const file = join(directory,'state.json');
  const store = await createStore({file,demo:true}); const app = await buildApp(store,{logger:false,demo:true,scheduler:false});
  t.after(() => app.close());
  const send = (method:'GET'|'POST'|'PATCH',url:string,payload?:unknown,cookie?:string) => app.inject({method,url:'/api'+url,payload:payload as object,headers:cookie?{cookie}:{}});
  const registered = await send('POST','/auth/register',{name:'Other',email:'qimai-other@example.com',password:'qimai-test-password'});
  const other = registered.headers['set-cookie']!.toString().split(';')[0];
  const first = await send('POST','/sources/qimai/import',snapshot()); assert.equal(first.statusCode,200,first.body);
  let feed = (await send('GET','/feed?source=qimai-rank')).json(); assert.equal(feed.total,8);
  const savedId = feed.items[0].id;
  assert.equal((await send('GET','/sources/qimai',undefined,other)).json().snapshot,null);
  assert.equal((await send('GET','/feed?source=qimai-rank',undefined,other)).json().total,0);
  assert.equal((await send('GET',`/items/${savedId}`,undefined,other)).statusCode,404);
  await send('PATCH',`/items/${savedId}/interaction`,{saved:true});
  const otherSnapshot = snapshot(); otherSnapshot.boards[0].entries[0].name = '另一个用户的数据';
  assert.equal((await send('POST','/sources/qimai/import',otherSnapshot,other)).statusCode,200);
  assert.equal((await send('GET','/feed?source=qimai-rank')).json().items.some((item:{summary:string}) => item.summary.includes('另一个用户')),false);
  const scheduler = new Scheduler(store); t.after(() => scheduler.close());
  const installation = store.read().installations.find(row => row.userId === 'demo' && row.pluginId === 'qimai-rank')!;
  async function refresh() {
    const job = await scheduler.enqueue(installation.id,false);
    const deadline = Date.now()+6000;
    while (Date.now()<deadline && ['queued','running'].includes(store.read().jobs.find(row=>row.id===job!.id)!.status)) await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(store.read().jobs.find(row=>row.id===job!.id)!.status,'success');
  }
  await refresh();
  const updated = snapshot(); updated.date='2026-01-02'; updated.capturedAt='2026-01-02T08:00:00.000Z'; updated.boards[0].entries[0].name='更新后的第一名';
  assert.equal((await send('POST','/sources/qimai/import',updated)).statusCode,200);
  await refresh();
  feed=(await send('GET','/feed?source=qimai-rank')).json(); assert.equal(feed.total,8);
  assert.ok(feed.items.some((item:{summary:string})=>item.summary.includes('更新后的第一名')));
  assert.equal((await send('GET','/feed?mode=saved&source=qimai-rank')).json().items[0].id,savedId);
  assert.equal((await send('POST','/sources/qimai/import',snapshot())).statusCode,409);
  const invalid = snapshot(); invalid.boards.pop();
  assert.equal((await send('POST','/sources/qimai/import',invalid)).statusCode,400);
  assert.equal((await send('GET','/sources/qimai')).json().snapshot.date,'2026-01-02');
  await scheduler.close(); await app.close();
  const reopened = await createStore({file,demo:true}); t.after(()=>reopened.close());
  assert.equal(reopened.read().installations.find(row=>row.id===installation.id)!.inputSnapshot!.date,'2026-01-02');
});

test('Qimai import requires authentication outside the demo workspace', async t => {
  const store = await createStore({memory:true,demo:false}); const app = await buildApp(store,{logger:false,demo:false,scheduler:false}); t.after(()=>app.close());
  assert.equal((await app.inject({method:'POST',url:'/api/sources/qimai/import',payload:snapshot()})).statusCode,401);
  assert.equal((await app.inject({url:'/api/sources/qimai'})).statusCode,401);
});
