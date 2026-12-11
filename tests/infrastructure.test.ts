import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createStore } from '../server/store';
import { Scheduler } from '../server/scheduler';
import { loadBuiltins } from '../server/plugins/catalog';
import { checksum, sign } from '../server/plugins/signing';

test('PostgreSQL durability, singleton lock, relational constraints and Redis queue/cache', { skip: process.env.RUN_INFRA_TESTS !== 'true' }, async () => {
  assert.ok(process.env.DATABASE_URL, 'Set a dedicated test DATABASE_URL');
  assert.ok(process.env.REDIS_URL, 'Set a dedicated test REDIS_URL');
  const store = await createStore({ postgres:true, demo:true });
  const scheduler = new Scheduler(store);
  const id = `infra-${randomUUID().slice(0,8)}`;
  const manifest = { ...(await loadBuiltins())[0].manifest, id, permissions:{network:[]}, configSchema:{ type:'object' as const, properties:{} } };
  const code = 'export async function fetchFeed(config, context) { await context.logger.info("infrastructure check"); return [{ title: "Durable queued feed", url: "https://example.com/infra", tags:["test"] }]; }';
  const hash = checksum(manifest, code);
  try {
    await assert.rejects(createStore({ postgres:true }), /已有/);
    await store.change(state => {
      state.plugins.push({ id, manifest, ownerId:'admin', status:'published', activeVersion:'1.0.0', verified:false, createdAt:new Date().toISOString() });
      state.versions.push({ id:`${id}@1.0.0`, pluginId:id, manifest, code, checksum:hash, signature:sign(hash), status:'approved', reviewNote:'test', createdAt:new Date().toISOString() });
      for (const n of [1,2]) state.installations.push({ id:`${id}-${n}`, userId:n === 1 ? 'admin' : 'demo', pluginId:id, version:'1.0.0', enabled:true, config:{}, lastFetchedAt:null, nextRunAt:new Date(Date.now()+3600000).toISOString(), failures:0, lastError:null });
    });
    await scheduler.start();
    for (const n of [1,2]) {
      const job = await scheduler.enqueue(`${id}-${n}`); assert.ok(job);
      const deadline = Date.now()+15000;
      while (Date.now()<deadline && !['success','failed'].includes(store.read().jobs.find(row=>row.id===job.id)!.status)) await new Promise(resolve=>setTimeout(resolve,100));
      const finished = store.read().jobs.find(row=>row.id===job.id)!;
      assert.equal(finished.status,'success', finished.error || 'Queue did not complete'); assert.equal(finished.count,1);
      if (n === 2) assert.ok(store.read().logs.some(row=>row.jobId===job.id && row.message.includes('缓存')));
    }
    assert.equal(store.read().items.filter(row=>row.sourcePluginId===id).length,1);
    assert.equal(store.read().deliveries.filter(row=>row.installationId.startsWith(id)).length,2);
    await store.change(state => { state.installations.find(row => row.id === `${id}-1`)!.inputSnapshot = { schemaVersion:1, marker:'persisted input' }; });
    await scheduler.close(); await store.close();
    const reopened = await createStore({postgres:true});
    try {
      assert.equal(reopened.read().items.find(row=>row.sourcePluginId===id)?.title,'Durable queued feed');
      assert.equal(reopened.read().installations.find(row=>row.id===`${id}-1`)?.inputSnapshot?.marker,'persisted input');
      await reopened.change(state=>{
        const jobs = new Set(state.jobs.filter(row=>row.pluginId===id).map(row=>row.id));
        state.logs = state.logs.filter(row=>!jobs.has(row.jobId));
        state.jobs = state.jobs.filter(row=>row.pluginId!==id);
        state.deliveries = state.deliveries.filter(row=>!row.installationId.startsWith(id));
        state.items = state.items.filter(row=>row.sourcePluginId!==id);
        state.installations = state.installations.filter(row=>row.pluginId!==id);
        state.versions = state.versions.filter(row=>row.pluginId!==id);
        state.plugins = state.plugins.filter(row=>row.id!==id);
      });
    } finally { await reopened.close(); }
  } catch(error) { await scheduler.close(); await store.close(); throw error; }
});
