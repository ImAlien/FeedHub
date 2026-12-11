import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadBuiltins } from '../server/plugins/catalog';

const base = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3100';
const adminPassword = process.env.ADMIN_PASSWORD;
if (!adminPassword) throw new Error('Set ADMIN_PASSWORD for the dedicated validation deployment.');
if (!['localhost','127.0.0.1'].includes(new URL(base).hostname)) throw new Error('This smoke test is restricted to a local validation deployment.');
async function request(path: string, body?: unknown, cookie?: string, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(`${base}/api${path}`, { method, headers:{ ...(body === undefined ? {} : {'Content-Type':'application/json'}), ...(cookie ? {cookie} : {}) }, ...(body === undefined ? {} : {body:JSON.stringify(body)}) });
  const data = await response.json(); return { response, data };
}
const health = await request('/health');
assert.deepEqual(health.data, {status:'ok',storage:'postgres',queue:'redis',demo:false});
assert.equal((await request('/auth/demo-admin',{})).response.status,404);
assert.equal((await request('/feed')).response.status,401);
const signedIn = await request('/auth/login',{email:process.env.ADMIN_EMAIL || 'admin@feedhub.local',password:adminPassword});
assert.equal(signedIn.response.status,200,JSON.stringify(signedIn.data));
const cookie = signedIn.response.headers.get('set-cookie')!.split(';')[0];
const id = `smoke-${randomUUID().slice(0,8)}`;
const manifest = {...(await loadBuiltins())[0].manifest,id,name:'Container smoke test',permissions:{network:[]},configSchema:{type:'object',properties:{}}};
const code = 'export async function fetchFeed(config, context) { await context.logger.info("container smoke"); return [{title:"Production pipeline test",url:"https://example.com/production-test"}];}';
const created = await request('/developer/plugins',{manifest,code},cookie);
assert.equal(created.response.status,200,JSON.stringify(created.data));
const versionId=encodeURIComponent(created.data.version.id);
const tested=await request(`/developer/versions/${versionId}/test`,{config:{}},cookie);
assert.equal(tested.data.ok,true,JSON.stringify(tested.data));
await request(`/developer/versions/${versionId}/submit`,{},cookie);
const approved=await request(`/admin/versions/${versionId}/review`,{approved:true,note:'Local deployment verification; no network permissions.'},cookie);
assert.equal(approved.response.status,200,JSON.stringify(approved.data));
const install=await request(`/plugins/${id}/install`,{},cookie);assert.equal(install.response.status,200,JSON.stringify(install.data));
const deadline=Date.now()+20000;
let success=false;
while(Date.now()<deadline){ const jobs=await request('/jobs',undefined,cookie);const job=jobs.data.jobs.find((row:{pluginId:string})=>row.pluginId===id);if(job?.status==='failed')throw Error(job.error);if(job?.status==='success'){success=true;break;}await new Promise(resolve=>setTimeout(resolve,150)); }
assert.equal(success,true,'Queued fetch did not complete');
const feed=await request(`/feed?source=${id}`,undefined,cookie);assert.equal(feed.data.items[0].title,'Production pipeline test');
const saved=await request(`/items/${feed.data.items[0].id}/interaction`,{saved:true},cookie,'PATCH');assert.equal(saved.data.item.saved,true);
await request(`/subscriptions/${install.data.installation.id}`,undefined,cookie,'DELETE');
await request(`/admin/plugins/${id}`,{status:'unlisted'},cookie,'PATCH');
await request('/auth/logout',{},cookie);
console.log('PASS: production auth, disabled demo access, signed plugin test/review, PostgreSQL, Redis queue, feed and favorites through the Next.js proxy.');
