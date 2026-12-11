import { createHash, randomUUID } from 'node:crypto';
import { Queue, Worker as QueueWorker } from 'bullmq';
import type { Storage } from './store';
import type { FeedItem, FetchJob } from '../shared/types';
import { runPlugin } from './plugins/runner';

export class Scheduler {
  private active = new Map<string, string>();
  private pending: string[] = [];
  private running = 0;
  private cache = new Map<string, { expires: number; items: FeedItem[] }>();
  private interval?: NodeJS.Timeout;
  private queue?: Queue;
  private worker?: QueueWorker;
  private stopped = false;
  constructor(private store: Storage) {}
  async start() {
    await this.store.change(state => {
      for (const job of state.jobs) if (job.status === 'running' || job.status === 'queued') {
        job.status = 'failed'; job.error = '服务重新启动，任务将在下一次调度时重试'; job.finishedAt = new Date().toISOString();
      }
    });
    if (process.env.REDIS_URL) {
      const url = new URL(process.env.REDIS_URL);
      const connection = { host: url.hostname, port: Number(url.port) || 6379, username: url.username || undefined, password: url.password ? decodeURIComponent(url.password) : undefined, db: Number(url.pathname.slice(1)) || 0, ...(url.protocol === 'rediss:' ? { tls: {} } : {}) };
      this.queue = new Queue('feedhub-fetch', { connection });
      this.worker = new QueueWorker('feedhub-fetch', async job => this.execute(job.data.jobId), { connection, concurrency: 2, limiter: { max: 10, duration: 60000 } });
      this.worker.on('error', error => console.error('Queue worker:', error.message));
      await this.queue.waitUntilReady();
      await this.worker.waitUntilReady();
    }
    this.interval = setInterval(() => void this.tick().catch(error => console.error('Scheduler:', error.message)), 15000);
    this.interval.unref();
  }
  async tick() {
    if (this.stopped) return;
    const due = this.store.read().installations.filter(row => row.enabled && new Date(row.nextRunAt).getTime() <= Date.now());
    for (const installation of due) await this.enqueue(installation.id, false);
  }
  async enqueue(installationId: string, manual = true): Promise<FetchJob | null> {
    const existing = this.active.get(installationId);
    if (existing) return this.store.read().jobs.find(job => job.id === existing) || null;
    const installation = this.store.read().installations.find(row => row.id === installationId && row.enabled);
    if (!installation) return null;
    const plugin = this.store.read().plugins.find(row => row.id === installation.pluginId && row.status === 'published');
    if (!plugin) return null;
    if (plugin.manifest.permissions.input && !installation.inputSnapshot) return null;
    const recent = this.store.read().jobs.findLast(row => row.installationId === installationId);
    if (manual && recent && Date.now() - new Date(recent.createdAt).getTime() < 30000) return recent;
    const job: FetchJob = { id: randomUUID(), installationId, pluginId: installation.pluginId, userId: installation.userId, status: 'queued', count: 0, duration: 0, error: null, createdAt: new Date().toISOString(), finishedAt: null };
    this.active.set(installationId, job.id);
    try {
      await this.store.change(state => { state.jobs.push(job); });
      if (this.queue) await this.queue.add('fetch', { jobId: job.id }, { jobId: job.id, removeOnComplete: 100, removeOnFail: 100 });
      else { this.pending.push(job.id); this.drain(); }
      return job;
    } catch (error) {
      this.active.delete(installationId);
      await this.store.change(state => { const row = state.jobs.find(row => row.id === job.id); if (row) { row.status = 'failed'; row.error = '任务入队失败'; row.finishedAt = new Date().toISOString(); } });
      throw error;
    }
  }
  private drain() {
    while (!this.stopped && this.running < 2 && this.pending.length) {
      const jobId = this.pending.shift()!;
      this.running++;
      void this.execute(jobId).catch(error => console.error('Fetch job:', error.message)).finally(() => { this.running--; this.drain(); });
    }
  }
  private async execute(jobId: string) {
    const job = this.store.read().jobs.find(row => row.id === jobId);
    if (!job || job.status !== 'queued') return;
    const installation = structuredClone(this.store.read().installations.find(row => row.id === job.installationId));
    const started = Date.now();
    try {
      if (!installation?.enabled) throw new Error('订阅已暂停或卸载');
      const plugin = this.store.read().plugins.find(row => row.id === installation.pluginId && row.status === 'published');
      const version = this.store.read().versions.find(row => row.pluginId === installation.pluginId && row.manifest.version === installation.version && row.status === 'approved');
      if (!plugin || !version) throw new Error('插件已下架或版本不可用');
      if (version.manifest.permissions.network.some(host => this.store.read().blockedDomains.some(row => host === row.domain || host.endsWith(`.${row.domain}`)))) throw new Error('此插件访问的来源已被平台封禁');
      await this.store.change(state => { state.jobs.find(row => row.id === jobId)!.status = 'running'; });
      const inputKey = version.manifest.permissions.input ? JSON.stringify([installation.id, installation.inputSnapshot]) : '';
      const key = createHash('sha256').update(`${version.checksum}:${JSON.stringify(installation.config)}:${inputKey}`).digest('hex');
      let cached = this.cache.get(key);
      const redis = this.queue ? await this.queue.client : null;
      if (redis && !cached) {
        const stored = await redis.get(`feedhub:result:${key}`);
        if (stored) cached = JSON.parse(stored);
      }
      const cacheHit = cached && cached.expires > Date.now();
      const result = cacheHit ? { items: cached!.items, logs: [{ level: 'info', message: '命中插件结果缓存' }] } : await runPlugin(version, installation.config, { blocked: this.store.read().blockedDomains.map(row => row.domain), input: installation.inputSnapshot, inputScope: installation.id });
      const entry = cacheHit ? cached! : { expires: Date.now() + version.manifest.schedule.cacheTtlSeconds * 1000, items: result.items };
      if (this.cache.size >= 200) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, entry);
      if (redis && !cacheHit) await redis.set(`feedhub:result:${key}`, JSON.stringify(entry), { EX: version.manifest.schedule.cacheTtlSeconds });
      await this.store.change(state => {
        const current = state.installations.find(row => row.id === installation.id);
        if (!current?.enabled || current.version !== installation.version || JSON.stringify(current.config) !== JSON.stringify(installation.config)) throw new Error('订阅配置已改变，已丢弃旧抓取结果');
        if (JSON.stringify(current.inputSnapshot) !== JSON.stringify(installation.inputSnapshot)) throw new Error('导入数据已更新，已丢弃旧处理结果');
        if (!state.plugins.some(row => row.id === plugin.id && row.status === 'published')) throw new Error('插件已下架，已丢弃抓取结果');
        if (version.manifest.permissions.input) state.deliveries = state.deliveries.filter(row => row.installationId !== installation.id);
        for (const item of result.items) {
          const index = state.items.findIndex(row => row.id === item.id);
          if (index < 0) state.items.push(item); else state.items[index] = { ...item, createdAt: state.items[index].createdAt };
          const id = `${installation.id}:${item.id}`;
          if (!state.deliveries.some(row => row.id === id)) state.deliveries.push({ id, installationId: installation.id, itemId: item.id });
        }
        current.lastFetchedAt = new Date().toISOString(); current.failures = 0; current.lastError = null;
        current.nextRunAt = new Date(Date.now() + Math.max(current.refreshMinutes || 0, version.manifest.schedule.intervalMinutes) * 60000).toISOString();
        const row = state.jobs.find(row => row.id === jobId)!;
        row.status = 'success'; row.count = result.items.length; row.duration = Date.now() - started; row.finishedAt = new Date().toISOString();
        for (const log of result.logs) state.logs.push({ ...log, id: randomUUID(), jobId, createdAt: new Date().toISOString() });
      });
    } catch (error) {
      await this.store.change(state => {
        const message = (error instanceof Error ? error.message : '抓取失败').slice(0, 1000);
        const row = state.jobs.find(row => row.id === jobId);
        if (row) { row.status = 'failed'; row.error = message; row.duration = Date.now() - started; row.finishedAt = new Date().toISOString(); }
        const current = state.installations.find(row => row.id === job.installationId);
        if (current && JSON.stringify(current.inputSnapshot) === JSON.stringify(installation?.inputSnapshot)) {
          current.failures++; current.lastError = message;
          current.nextRunAt = new Date(Date.now() + Math.min(3600000, 60000 * 2 ** Math.min(current.failures, 6))).toISOString();
          if (current.failures === 1 || current.failures === 3) state.notifications.push({ id: randomUUID(), userId: current.userId, title: '订阅源抓取失败', body: `${state.plugins.find(row => row.id === current.pluginId)?.manifest.name}：${message}`, read: false, createdAt: new Date().toISOString() });
        }
        state.logs.push({ id: randomUUID(), jobId, level: 'error', message, createdAt: new Date().toISOString() });
      });
    } finally { this.active.delete(job.installationId); }
  }
  async close() {
    this.stopped = true;
    clearInterval(this.interval);
    await this.worker?.close();
    while (this.running) await new Promise(resolve => setTimeout(resolve, 50));
    await this.queue?.close();
  }
}
