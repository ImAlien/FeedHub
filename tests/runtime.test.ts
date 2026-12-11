import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBuiltins } from '../server/plugins/catalog';
import { runPlugin } from '../server/plugins/runner';
import { checksum, sign } from '../server/plugins/signing';
import { normalizeItems, parseFeed } from '../server/plugins/normalize';
import { checkUrl, isPublicAddress } from '../server/plugins/network';
import { manifestSchema, validateConfig } from '../shared/manifest';
import type { Manifest, PluginVersion } from '../shared/types';

const builtin = (await loadBuiltins())[0];
const manifest: Manifest = { ...builtin.manifest, id: 'test-plugin', permissions: { network: [] }, configSchema: { type: 'object', properties: { title: { type: 'string', title: 'Title', default: 'Test entry' } } } };
function version(code: string): PluginVersion { const hash = checksum(manifest, code); return { id: 'test-plugin@1.0.0', pluginId: manifest.id, manifest, code, checksum: hash, signature: sign(hash), status: 'approved', reviewNote: '', createdAt: new Date().toISOString() }; }

test('all builtin manifests and defaults satisfy the contract', async () => {
  for (const plugin of await loadBuiltins()) { assert.equal(manifestSchema.safeParse(plugin.manifest).success, true); assert.doesNotThrow(() => validateConfig(plugin.manifest, {})); }
  assert.throws(() => validateConfig(manifest, { missing: 'no' }), /未知/);
  assert.throws(() => validateConfig(builtin.manifest, { limit: 10000 }), /范围/);
  assert.equal(manifestSchema.safeParse({ ...manifest, permissions: { network: ['localhost'] } }).success, false);
});
test('normalization strips markup, rejects unsafe URLs, canonicalizes tracking and deduplicates', () => {
  const result = normalizeItems([
    { title: '<script>bad()</script><b>Good title</b>', summary: '<img src=x onerror=bad()>Summary', url: 'https://example.com/post?utm_source=x&a=1#top', hotScore: -10 },
    { title: 'Updated title', url: 'https://example.com/post?a=1', publishedAt: 'invalid' },
    { title: 'unsafe', url: 'javascript:alert(1)' },
    { title: '', url: 'https://example.com/empty' },
  ], manifest);
  assert.equal(result.length, 1); assert.equal(result[0].url, 'https://example.com/post?a=1'); assert.equal(result[0].title, 'Updated title'); assert.equal(result[0].hotScore, 0);
  assert.throws(() => normalizeItems([{ title: 'bad', url: 'data:text/html,bad' }], manifest), /有效/);
  assert.throws(() => normalizeItems([{ title: 'local', url: 'http://127.1/private' }], manifest), /有效/);
});
test('RSS and Atom parsing handles public excerpts and blocks entities', () => {
  const rss = parseFeed('<rss><channel><item><title>Hello</title><link>https://example.com/story</link><description><![CDATA[<b>Public</b> excerpt]]></description><pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate></item></channel></rss>');
  assert.equal(rss[0].summary, 'Public excerpt');
  const atom = parseFeed('<feed><entry><title>Atom</title><link rel="self" href="https://example.com/self"/><link rel="alternate" href="https://example.com/post"/><author><name>Writer</name></author></entry></feed>');
  assert.equal(atom[0].url, 'https://example.com/post'); assert.equal(atom[0].author, 'Writer');
  assert.equal(parseFeed('<feed><entry><title type="text">Article</title><summary type="html"><![CDATA[<b>Readable</b> text]]></summary></entry></feed>')[0].summary, 'Readable text');
  assert.throws(() => parseFeed('<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss/>'), /实体/);
});
test('network gate rejects local ranges, unauthorized hosts, alternate schemes and ports', () => {
  for (const ip of ['127.0.0.1','10.0.0.1','192.168.1.1','169.254.169.254','0.0.0.0','::1','fc00::1','::ffff:127.0.0.1','100.64.0.1']) assert.equal(isPublicAddress(ip), false, ip);
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.throws(() => checkUrl('https://evil.example', ['example.com']), /未授权/);
  assert.throws(() => checkUrl('https://example.com:444/a', ['example.com']), /HTTPS/);
  assert.throws(() => checkUrl('https://user:pass@example.com', ['example.com']), /HTTPS/);
  assert.throws(() => checkUrl('https://api.example.com', ['api.example.com'], ['example.com']), /禁止/);
});
test('worker executes async plugin, logs and scoped cache with normalized output', async () => {
  const result = await runPlugin(version(`export async function fetchFeed(config, context) {
    await context.cache.set('hello', { title: config.title }, 30);
    const cached = await context.cache.get('hello');
    await context.logger.info('Test completed');
    return [{ title: cached.title, url: 'https://example.com/test', summary: 'Public summary' }];
  }`), {});
  assert.equal(result.items[0].title, 'Test entry'); assert.equal(result.logs[0].message, 'Test completed');
});
test('guest has no host process, require, fetch, filesystem or environment', async () => {
  const result = await runPlugin(version(`export async function fetchFeed(config, context) {
    const values = [typeof process, typeof require, typeof fetch, typeof Bun, Object.keys(context.env).length];
    return [{ title: values.join(','), url: 'https://example.com/isolation' }];
  }`), {});
  assert.equal(result.items[0].title, 'undefined,undefined,undefined,undefined,0');
  await assert.rejects(runPlugin(version(`import fs from 'node:fs'; export async function fetchFeed() { return []; }`), {}), /imports|module|disabled/i);
});
test('worker rejects undeclared network and tampered package', async () => {
  await assert.rejects(runPlugin(version(`export async function fetchFeed(config, context) { await context.fetch('https://example.com'); return []; }`), {}), /未授权/);
  const tampered = version('export async function fetchFeed() { return []; }'); tampered.code += '\n// tampered';
  await assert.rejects(runPlugin(tampered, {}), /完整性/);
});
test('CPU loops are interrupted without crashing the host', async () => {
  const start = Date.now();
  await assert.rejects(runPlugin(version('export async function fetchFeed() { while (true) {} }'), {}, { timeout: 250 }), /interrupt|超时/i);
  assert.ok(Date.now() - start < 4000);
  const result = await runPlugin(version('export async function fetchFeed() { return []; }'), {}); assert.deepEqual(result.items, []);
});
