import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { safeFetch } from './network';
import { normalizeItems, parseFeed } from './normalize';
import { verifySignature } from './signing';
import { manifestSchema, validateConfig } from '../../shared/manifest';
import type { FeedItem, PluginConfig, PluginVersion } from '../../shared/types';

const pluginCache = new Map<string, { expires: number; value: unknown }>();
export async function runPlugin(version: PluginVersion, config: PluginConfig, options: { timeout?: number; blocked?: string[]; allowDraft?: boolean; input?: Record<string, unknown> | null; inputScope?: string } = {}): Promise<{ items: FeedItem[]; logs: { level: string; message: string }[] }> {
  const manifest = manifestSchema.parse(version.manifest);
  if (!verifySignature(manifest, version.code, version.checksum, version.signature)) throw new Error('插件包完整性校验失败');
  if (!options.allowDraft && version.status !== 'approved') throw new Error('插件版本尚未审核通过');
  const validated = validateConfig(manifest, config);
  const timeout = options.timeout || 20000;
  const input = manifest.permissions.input ? options.input ?? null : null;
  if (JSON.stringify(input).length > 128 * 1024) throw new Error('导入数据超过 128 KB');
  const scope = `${version.checksum}:${createHash('sha256').update(JSON.stringify([validated, input, options.inputScope])).digest('hex')}:`;
  const logs: { level: string; message: string }[] = [];
  const controller = new AbortController();
  let requests = 0, bridgeCalls = 0, settled = false;
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { code: version.code, config: validated, timeout }, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 96, stackSizeMb: 2 } });
    const finish = (error?: Error, value?: unknown) => {
      if (settled) return;
      settled = true; clearTimeout(timer); controller.abort(); void worker.terminate();
      if (error) reject(error);
      else { try {
        const items = normalizeItems(value, manifest);
        // Imported data is private to an installation, including item IDs and saved items.
        if (manifest.permissions.input) for (const item of items) item.id = createHash('sha256').update(`${options.inputScope || 'test'}:${item.id}`).digest('hex').slice(0, 32);
        resolve({ items, logs });
      } catch (e) { reject(e); } }
    };
    const timer = setTimeout(() => finish(new Error('插件运行超时，已终止隔离 Worker')), timeout + 1500);
    worker.on('error', error => finish(error));
    worker.on('exit', code => { if (!settled) finish(new Error(`插件进程异常退出 (${code})`)); });
    worker.on('message', async message => {
      if (settled) return;
      if (message.type === 'result') return finish(undefined, message.value);
      if (message.type === 'error') return finish(new Error(message.error));
      if (message.type !== 'rpc') return;
      if (++bridgeCalls > 150) return finish(new Error('插件接口调用次数超过限制'));
      try {
        const data = JSON.parse(message.data);
        let value: unknown;
        if (message.method === 'input') {
          if (!manifest.permissions.input) throw new Error('插件未声明读取导入数据权限');
          value = input;
        } else if (message.method === 'fetch') {
          if (++requests > 25) throw new Error('单次运行网络请求超过 25 次');
          value = await safeFetch(String(data), manifest.permissions.network, options.blocked || [], controller.signal);
        } else if (message.method === 'parseFeed') value = parseFeed(String(data));
        else if (message.method === 'log') {
          if (logs.length < 50) logs.push({ level: ['info', 'warn', 'error'].includes(data[0]) ? data[0] : 'info', message: String(data[1]).slice(0, 1000) });
          value = true;
        } else if (message.method === 'cache.get') {
          const entry = pluginCache.get(scope + String(data).slice(0, 100));
          value = entry && entry.expires > Date.now() ? entry.value : null;
        } else if (message.method === 'cache.set') {
          if (JSON.stringify(data.value).length > 65536) throw new Error('缓存值过大');
          if (pluginCache.size >= 500) pluginCache.delete(pluginCache.keys().next().value!);
          pluginCache.set(scope + String(data.key).slice(0, 100), { value: data.value, expires: Date.now() + Math.max(1, Math.min(Number(data.ttl) || 300, 3600)) * 1000 });
          value = true;
        } else throw new Error('未知插件接口');
        if (!settled) worker.postMessage({ id: message.id, value });
      } catch (error) { if (!settled) worker.postMessage({ id: message.id, error: error instanceof Error ? error.message : '接口调用失败' }); }
    });
  });
}
