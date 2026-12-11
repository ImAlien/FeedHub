import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import { randomUUID, randomBytes } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import { z, ZodError } from 'zod';
import type { Storage } from './store';
import type { User, State, FeedItem, PluginView, ItemView, Manifest, PluginVersion } from '../shared/types';
import { manifestSchema, validateConfig } from '../shared/manifest';
import { hashPassword, sessionHash, verifyPassword } from './auth';
import { checksum, sign } from './plugins/signing';
import { runPlugin } from './plugins/runner';
import { Scheduler } from './scheduler';
import { QIMAI_ID, qimaiSnapshotSchema } from '../shared/qimai';

declare module 'fastify' { interface FastifyRequest { user: User | null } }
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
function fail(status: number, message: string): never { throw new HttpError(status, message); }
const now = () => new Date().toISOString();
function requireUser(request: FastifyRequest): User { return request.user || fail(401, '请先登录'); }
function requireAdmin(request: FastifyRequest): User { const user = requireUser(request); if (user.role !== 'admin') fail(403, '仅管理员可以执行此操作'); return user; }
const param = (request: FastifyRequest, key = 'id') => z.string().max(150).parse((request.params as Record<string, string>)[key]);
const publicUser = (user: User | null) => user ? { id: user.id, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt } : null;
function pluginView(state: State, pluginId: string, userId?: string): PluginView {
  const plugin = state.plugins.find(p => p.id === pluginId) || fail(404, '插件不存在');
  const ratings = state.ratings.filter(row => row.pluginId === pluginId);
  return { ...plugin, installation: state.installations.find(row => row.pluginId === pluginId && row.userId === userId), installs: state.installations.filter(row => row.pluginId === pluginId).length,
    rating: ratings.length ? ratings.reduce((sum, row) => sum + row.score, 0) / ratings.length : 0, ratingCount: ratings.length };
}
function visibleItems(state: State, userId: string, library = false) {
  const installations = new Set(state.installations.filter(row => row.userId === userId && (library || row.enabled)).map(row => row.id));
  const ids = new Set(state.deliveries.filter(row => installations.has(row.installationId)).map(row => row.itemId));
  if (library) for (const row of state.interactions.filter(row => row.userId === userId && (row.saved || row.readAt))) ids.add(row.itemId);
  return state.items.filter(row => ids.has(row.id) && state.plugins.some(p => p.id === row.sourcePluginId && p.status === 'published'));
}
function viewItem(state: State, item: FeedItem, userId: string): ItemView {
  const interaction = state.interactions.find(row => row.userId === userId && row.itemId === item.id);
  return { ...item, saved: interaction?.saved || false, liked: interaction?.liked || false, readAt: interaction?.readAt || null };
}
function assertItem(state: State, userId: string, itemId: string) {
  return visibleItems(state, userId, true).find(row => row.id === itemId) || fail(404, '内容不存在或不可访问');
}

export async function buildApp(store: Storage, options: { logger?: boolean; demo?: boolean; scheduler?: boolean } = {}) {
  const demo = options.demo ?? (process.env.SEED_DEMO !== 'false' && process.env.NODE_ENV !== 'production');
  const app = Fastify({ logger: options.logger ?? true, bodyLimit: 600 * 1024, trustProxy: false });
  const scheduler = new Scheduler(store);
  const inputRuns = new Set<string>();
  await app.register(cookie);
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(rateLimit, { max: 240, timeWindow: '1 minute' });
  await app.register(multipart, { limits: { files: 1, fileSize: 256 * 1024, fields: 0 } });
  app.decorateRequest('user', null);
  app.addHook('preHandler', async request => {
    const origin = request.headers.origin;
    const allowed = new Set([process.env.APP_ORIGIN || 'http://localhost:3000']);
    if (process.env.NODE_ENV !== 'production') { allowed.add('http://127.0.0.1:3000'); allowed.add('http://localhost:3000'); }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && !allowed.has(origin)) fail(403, '请求来源不受信任');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && request.headers['sec-fetch-site'] === 'cross-site') fail(403, '不允许跨站写入');
    const token = request.cookies.feedhub_session;
    const session = token ? store.read().sessions.find(row => row.id === sessionHash(token) && row.expiresAt > now()) : undefined;
    request.user = session ? store.read().users.find(row => row.id === session.userId) || null : demo ? store.read().users.find(row => row.id === 'demo') || null : null;
  });
  app.setErrorHandler((error, request, reply) => {
    const status = error instanceof ZodError ? 400 : (error as { statusCode?: number }).statusCode || 500;
    if (status >= 500) request.log.error(error);
    reply.status(status).send({ error: status >= 500 ? '服务暂时不可用，请稍后重试' : error instanceof ZodError ? error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('；').slice(0, 700) : (error as Error).message });
  });
  async function issueSession(userId: string) {
    const token = randomBytes(32).toString('hex');
    await store.change(state => { state.sessions = state.sessions.filter(row => row.expiresAt > now()); state.sessions.push({ id: sessionHash(token), userId, expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() }); });
    return token;
  }
  const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.COOKIE_SECURE === 'true', path: '/', maxAge: 7 * 86400 };
  app.get('/api/health', async () => ({ status: 'ok', storage: process.env.STORAGE_DRIVER === 'postgres' ? 'postgres' : 'file', queue: process.env.REDIS_URL ? 'redis' : 'local', demo }));
  app.get('/api/me', async request => ({ user: publicUser(request.user), demo }));
  app.post('/api/auth/register', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (request, reply) => {
    const body = z.object({ name: z.string().trim().min(2).max(40), email: z.email().max(200).transform(s => s.toLowerCase()), password: z.string().min(10).max(128) }).parse(request.body);
    const passwordHash = await hashPassword(body.password);
    const user = await store.change(state => {
      if (state.users.some(row => row.email === body.email)) fail(409, '此邮箱已注册');
      const user: User = { id: randomUUID(), name: body.name, email: body.email, passwordHash, role: 'reader', createdAt: now() }; state.users.push(user); return user;
    });
    reply.setCookie('feedhub_session', await issueSession(user.id), cookieOptions);
    return { user: publicUser(user) };
  });
  app.post('/api/auth/login', { config: { rateLimit: { max: 15, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const body = z.object({ email: z.email().max(200), password: z.string().min(1).max(128) }).parse(request.body);
    const user = store.read().users.find(row => row.email === body.email.toLowerCase());
    const valid = await verifyPassword(body.password, user?.passwordHash || '00000000000000000000000000000000:' + '0'.repeat(128));
    if (!user || !valid) fail(401, '邮箱或密码错误');
    reply.setCookie('feedhub_session', await issueSession(user.id), cookieOptions);
    return { user: publicUser(user) };
  });
  app.post('/api/auth/demo-admin', async (_request, reply) => {
    if (!demo || process.env.NODE_ENV === 'production') fail(404, '此功能仅在本地演示模式开放');
    reply.setCookie('feedhub_session', await issueSession('admin'), cookieOptions);
    return { user: publicUser(store.read().users.find(row => row.id === 'admin')!) };
  });
  app.post('/api/auth/logout', async (request, reply) => {
    if (request.cookies.feedhub_session) await store.change(state => { state.sessions = state.sessions.filter(row => row.id !== sessionHash(request.cookies.feedhub_session!)); });
    reply.clearCookie('feedhub_session', { path: '/' }); return { ok: true };
  });

  app.get('/api/plugins', async request => {
    const { q = '', category = '' } = z.object({ q: z.string().max(200).optional(), category: z.string().max(30).optional() }).parse(request.query);
    const state = store.read();
    return { plugins: state.plugins.filter(p => p.status === 'published' && (!category || p.manifest.category === category) && `${p.manifest.name} ${p.manifest.description}`.toLowerCase().includes(q.toLowerCase())).map(p => pluginView(state, p.id, request.user?.id)) };
  });
  app.get('/api/plugins/:id', async request => {
    const state = store.read(); const plugin = pluginView(state, param(request), request.user?.id);
    if (plugin.status !== 'published' && request.user?.id !== plugin.ownerId && request.user?.role !== 'admin') fail(404, '插件不存在');
    return { plugin, versions: state.versions.filter(row => row.pluginId === plugin.id && row.status === 'approved').map(({ manifest, createdAt, reviewNote }) => ({ version: manifest.version, createdAt, reviewNote })) };
  });
  app.get('/api/subscriptions', async request => ({ plugins: store.read().installations.filter(row => row.userId === requireUser(request).id).map(row => pluginView(store.read(), row.pluginId, request.user!.id)) }));
  app.get('/api/sources/qimai', async request => {
    const user = requireUser(request);
    const installation = store.read().installations.find(row => row.userId === user.id && row.pluginId === QIMAI_ID);
    return { snapshot: installation?.inputSnapshot || null };
  });
  app.post('/api/sources/qimai/import', async request => {
    const user = requireUser(request);
    const snapshot = qimaiSnapshotSchema.parse(request.body);
    const state = store.read();
    const plugin = state.plugins.find(row => row.id === QIMAI_ID && row.status === 'published') || fail(404, '七麦插件不可用');
    const existing = state.installations.find(row => row.userId === user.id && row.pluginId === QIMAI_ID);
    const version = state.versions.find(row => row.pluginId === QIMAI_ID && row.manifest.version === (existing?.version || plugin.activeVersion) && row.status === 'approved') || fail(409, '插件版本不可用');
    const installationId = existing?.id || randomUUID();
    const config = existing?.config || validateConfig(version.manifest, {});
    const started = Date.now();
    if (inputRuns.has(user.id) || inputRuns.size >= 2) fail(429, '已有导入正在处理，请稍后重试');
    inputRuns.add(user.id);
    let result: Awaited<ReturnType<typeof runPlugin>>;
    try { result = await runPlugin(version, config, { input: snapshot, inputScope: installationId }); }
    finally { inputRuns.delete(user.id); }
    await store.change(state => {
      if (!state.plugins.some(row => row.id === QIMAI_ID && row.status === 'published')) fail(409, '七麦插件已下架');
      let installation = state.installations.find(row => row.userId === user.id && row.pluginId === QIMAI_ID);
      if (installation && (installation.id !== installationId || installation.version !== version.manifest.version || JSON.stringify(installation.config) !== JSON.stringify(config))) fail(409, '订阅已改变，请重新导入');
      if (installation?.inputSnapshot && new Date(String(installation.inputSnapshot.capturedAt)).getTime() > new Date(snapshot.capturedAt).getTime()) fail(409, '已有更新的采集数据，旧快照未覆盖');
      if (!installation) {
        if (existing) fail(409, '订阅已卸载，请重新导入');
        installation = { id: installationId, userId: user.id, pluginId: QIMAI_ID, version: version.manifest.version, enabled: true, config, lastFetchedAt: null, nextRunAt: now(), failures: 0, lastError: null };
        state.installations.push(installation);
      }
      installation.inputSnapshot = snapshot;
      installation.lastFetchedAt = now(); installation.lastError = null; installation.failures = 0;
      installation.nextRunAt = new Date(Date.now() + Math.max(installation.refreshMinutes || 0, version.manifest.schedule.intervalMinutes) * 60000).toISOString();
      state.deliveries = state.deliveries.filter(row => row.installationId !== installationId);
      for (const item of result.items) {
        const index = state.items.findIndex(row => row.id === item.id);
        if (index < 0) state.items.push(item); else state.items[index] = { ...item, createdAt: state.items[index].createdAt };
        state.deliveries.push({ id: `${installationId}:${item.id}`, installationId, itemId: item.id });
      }
      const jobId = randomUUID();
      state.jobs.push({ id: jobId, installationId, userId: user.id, pluginId: QIMAI_ID, status: 'success', count: result.items.length, duration: Date.now() - started, error: null, createdAt: now(), finishedAt: now() });
      for (const log of result.logs) state.logs.push({ ...log, id: randomUUID(), jobId, createdAt: now() });
    });
    return { ok: true, boards: 8, entries: 80, feedItems: result.items.length, snapshot };
  });
  app.get('/api/subscriptions/:id/manifest', async request => {
    const user = requireUser(request);
    const installation = store.read().installations.find(row => row.id === param(request) && row.userId === user.id) || fail(404, '订阅不存在');
    const version = store.read().versions.find(row => row.pluginId === installation.pluginId && row.manifest.version === installation.version) || fail(404, '版本不存在');
    return { manifest: version.manifest };
  });
  app.post('/api/plugins/:id/install', async request => {
    const user = requireUser(request); const id = param(request);
    const installation = await store.change(state => {
      const plugin = state.plugins.find(row => row.id === id && row.status === 'published') || fail(404, '插件不可安装');
      const existing = state.installations.find(row => row.pluginId === id && row.userId === user.id);
      if (existing) return existing;
      const version = state.versions.find(row => row.pluginId === id && row.manifest.version === plugin.activeVersion && row.status === 'approved') || fail(409, '没有可安装版本');
      const row = { id: randomUUID(), userId: user.id, pluginId: id, version: plugin.activeVersion, enabled: true, config: validateConfig(version.manifest, {}), lastFetchedAt: null, nextRunAt: now(), failures: 0, lastError: null };
      state.installations.push(row); return row;
    });
    await scheduler.enqueue(installation.id); return { installation };
  });
  app.patch('/api/subscriptions/:id', async request => {
    const user = requireUser(request); const id = param(request);
    const body = z.object({ enabled: z.boolean().optional(), config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(), version: z.string().optional(), refreshMinutes: z.number().int().min(5).max(10080).optional() }).strict().parse(request.body);
    return { installation: await store.change(state => {
      const row = state.installations.find(row => row.id === id && row.userId === user.id) || fail(404, '订阅不存在');
      const plugin = state.plugins.find(p => p.id === row.pluginId)!;
      if (plugin.status !== 'published' && (body.enabled || body.config || body.version)) fail(409, '插件已下架');
      const version = state.versions.find(v => v.pluginId === row.pluginId && v.manifest.version === (body.version || row.version) && v.status === 'approved') || fail(400, '版本不可用');
      try { row.config = validateConfig(version.manifest, body.config || row.config); } catch (e) { fail(400, (e as Error).message); }
      if (body.enabled !== undefined) row.enabled = body.enabled;
      if (body.version) row.version = body.version;
      if (body.refreshMinutes !== undefined) {
        if (body.refreshMinutes < version.manifest.schedule.intervalMinutes) fail(400, '刷新间隔不能小于插件声明的最小间隔');
        row.refreshMinutes = body.refreshMinutes;
      }
      row.nextRunAt = new Date(Date.now() + Math.max(row.refreshMinutes || 0, version.manifest.schedule.intervalMinutes) * 60000).toISOString();
      row.lastError = null; row.failures = 0;
      return row;
    }) };
  });
  app.delete('/api/subscriptions/:id', async request => {
    const user = requireUser(request); const id = param(request);
    await store.change(state => {
      if (!state.installations.some(row => row.id === id && row.userId === user.id)) fail(404, '订阅不存在');
      state.installations = state.installations.filter(row => row.id !== id);
      state.deliveries = state.deliveries.filter(row => row.installationId !== id);
    }); return { ok: true };
  });
  app.post('/api/refresh', async request => {
    const user = requireUser(request);
    const body = z.object({ pluginId: z.string().optional() }).parse(request.body || {});
    const installations = store.read().installations.filter(row => row.userId === user.id && row.enabled && (!body.pluginId || row.pluginId === body.pluginId));
    const jobs = [];
    for (const installation of installations) { const job = await scheduler.enqueue(installation.id); if (job) jobs.push(job); }
    return { jobs };
  });
  app.get('/api/jobs', async request => ({ jobs: store.read().jobs.filter(row => row.userId === requireUser(request).id).slice(-50).reverse() }));
  app.get('/api/jobs/:id/logs', async request => {
    const user = requireUser(request); const id = param(request);
    if (!store.read().jobs.some(row => row.id === id && (row.userId === user.id || user.role === 'admin'))) fail(404, '任务不存在');
    return { logs: store.read().logs.filter(row => row.jobId === id) };
  });

  app.get('/api/feed', async request => {
    const user = requireUser(request);
    const query = z.object({ q: z.string().max(200).default(''), source: z.string().max(60).default(''), tag: z.string().max(40).default(''), sort: z.enum(['latest', 'hot']).default('latest'), mode: z.enum(['all', 'saved', 'history']).default('all'), cursor: z.string().max(1000).optional(), limit: z.coerce.number().int().min(1).max(50).default(10) }).parse(request.query);
    const state = store.read();
    let items = visibleItems(state, user.id, query.mode !== 'all').map(item => viewItem(state, item, user.id)).filter(item => (!query.source || item.sourcePluginId === query.source) && (!query.tag || item.tags.includes(query.tag)) && `${item.title} ${item.summary} ${item.tags.join(' ')}`.toLowerCase().includes(query.q.toLowerCase()) && (query.mode !== 'saved' || item.saved) && (query.mode !== 'history' || item.readAt));
    const compare = (a: Pick<ItemView, 'hotScore' | 'publishedAt' | 'id' | 'readAt'>, b: Pick<ItemView, 'hotScore' | 'publishedAt' | 'id' | 'readAt'>) => (query.mode === 'history' ? (b.readAt || '').localeCompare(a.readAt || '') : query.sort === 'hot' ? b.hotScore - a.hotScore : b.publishedAt.localeCompare(a.publishedAt)) || a.id.localeCompare(b.id);
    items.sort(compare);
    const total = items.length;
    if (query.cursor) {
      let cursor;
      try { cursor = z.object({ id: z.string(), publishedAt: z.string(), hotScore: z.number(), readAt: z.string().nullable() }).parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString())); } catch { fail(400, '分页游标无效'); }
      items = items.filter(item => compare(item, cursor!) > 0);
    }
    const page = items.slice(0, query.limit);
    const last = page.at(-1);
    const nextCursor = items.length > query.limit && last ? Buffer.from(JSON.stringify({ id: last.id, publishedAt: last.publishedAt, hotScore: last.hotScore, readAt: last.readAt })).toString('base64url') : null;
    return { items: page, total, nextCursor };
  });
  app.get('/api/items/:id', async request => {
    const user = requireUser(request); const state = store.read(); const item = assertItem(state, user.id, param(request));
    return { item: viewItem(state, item, user.id), related: visibleItems(state, user.id).filter(row => row.id !== item.id && row.tags.some(tag => item.tags.includes(tag))).slice(0, 3).map(row => viewItem(state, row, user.id)) };
  });
  app.patch('/api/items/:id/interaction', async request => {
    const user = requireUser(request); const itemId = param(request);
    const body = z.object({ saved: z.boolean().optional(), liked: z.boolean().optional(), read: z.boolean().optional() }).strict().parse(request.body);
    return store.change(state => {
      const item = assertItem(state, user.id, itemId);
      let row = state.interactions.find(row => row.userId === user.id && row.itemId === itemId);
      if (!row) { row = { id: `${user.id}:${itemId}`, userId: user.id, itemId, saved: false, liked: false, readAt: null }; state.interactions.push(row); }
      if (body.saved !== undefined) row.saved = body.saved;
      if (body.liked !== undefined) row.liked = body.liked;
      if (body.read !== undefined) row.readAt = body.read ? now() : null;
      return { item: viewItem(state, item, user.id) };
    });
  });
  app.post('/api/events', async request => {
    const user = requireUser(request);
    const body = z.object({ itemId: z.string(), kind: z.enum(['impression', 'click', 'outbound']) }).parse(request.body);
    await store.change(state => {
      assertItem(state, user.id, body.itemId);
      if (state.events.some(row => row.userId === user.id && row.itemId === body.itemId && row.kind === body.kind && row.createdAt.slice(0, 10) === now().slice(0, 10))) return;
      state.events.push({ id: randomUUID(), userId: user.id, ...body, createdAt: now() });
      state.events = state.events.slice(-20000);
    }); return { ok: true };
  });
  app.get('/api/stats', async request => {
    const user = requireUser(request); const state = store.read(); const jobs = state.jobs.filter(row => row.userId === user.id && ['success', 'failed'].includes(row.status));
    return { subscriptions: state.installations.filter(row => row.userId === user.id).length, enabled: state.installations.filter(row => row.userId === user.id && row.enabled).length,
      saved: state.interactions.filter(row => row.userId === user.id && row.saved).length, read: state.interactions.filter(row => row.userId === user.id && row.readAt).length,
      items: visibleItems(state, user.id).length, successRate: jobs.length ? Math.round(jobs.filter(row => row.status === 'success').length / jobs.length * 100) : null,
      recentSources: state.installations.filter(row => row.userId === user.id).map(row => ({ pluginId: row.pluginId, lastFetchedAt: row.lastFetchedAt, lastError: row.lastError, enabled: row.enabled })) };
  });
  app.get('/api/notifications', async request => ({ notifications: store.read().notifications.filter(row => row.userId === requireUser(request).id).slice(-30).reverse() }));
  app.post('/api/notifications/read', async request => { const user = requireUser(request); await store.change(state => { state.notifications.filter(row => row.userId === user.id).forEach(row => { row.read = true; }); }); return { ok: true }; });
  app.post('/api/plugins/:id/rating', async request => {
    const user = requireUser(request); const pluginId = param(request); const { score } = z.object({ score: z.number().int().min(1).max(5) }).parse(request.body);
    await store.change(state => {
      if (!state.installations.some(row => row.userId === user.id && row.pluginId === pluginId)) fail(400, '安装后可评价插件');
      const existing = state.ratings.find(row => row.userId === user.id && row.pluginId === pluginId);
      if (existing) existing.score = score; else state.ratings.push({ id: `${user.id}:${pluginId}`, userId: user.id, pluginId, score });
    }); return { ok: true };
  });
  app.post('/api/plugins/:id/reports', async request => {
    const user = requireUser(request); const pluginId = param(request); const { reason } = z.object({ reason: z.string().trim().min(5).max(1000) }).parse(request.body);
    await store.change(state => { if (!state.plugins.some(row => row.id === pluginId)) fail(404, '插件不存在'); state.reports.push({ id: randomUUID(), userId: user.id, pluginId, reason, status: 'open', createdAt: now() }); }); return { ok: true };
  });

  async function createVersion(user: User, manifestInput: unknown, source: unknown) {
    const manifest = manifestSchema.parse(manifestInput) as Manifest;
    const code = z.string().min(10).max(128000).parse(source);
    if (!/export\s+async\s+function\s+fetchFeed\s*\(/.test(code)) fail(400, '入口必须导出 async function fetchFeed(config, context)');
    try { validateConfig(manifest, {}); } catch (e) { fail(400, `配置需要可用默认值：${(e as Error).message}`); }
    const hash = checksum(manifest, code);
    const version: PluginVersion = { id: `${manifest.id}@${manifest.version}`, pluginId: manifest.id, manifest, code, checksum: hash, signature: sign(hash), status: 'draft', reviewNote: '', createdAt: now() };
    return store.change(state => {
      const plugin = state.plugins.find(row => row.id === manifest.id);
      if (plugin && plugin.ownerId !== user.id) fail(403, '不能覆盖其他开发者的插件');
      if (state.versions.some(row => row.id === version.id)) fail(409, '此版本已存在，请增加版本号');
      if (!plugin) state.plugins.push({ id: manifest.id, manifest, ownerId: user.id, status: 'unlisted', activeVersion: '', verified: false, createdAt: now() });
      state.versions.push(version); return version;
    });
  }
  app.get('/api/developer/plugins', async request => {
    const user = requireUser(request); const plugins = store.read().plugins.filter(row => row.ownerId === user.id);
    return { plugins, versions: store.read().versions.filter(row => plugins.some(plugin => plugin.id === row.pluginId)) };
  });
  app.post('/api/developer/plugins', async request => {
    const user = requireUser(request); const body = z.object({ manifest: z.unknown(), code: z.string() }).parse(request.body);
    return { version: await createVersion(user, body.manifest, body.code) };
  });
  app.post('/api/developer/upload', async request => {
    const user = requireUser(request); const file = await request.file();
    if (!file) fail(400, '请选择 ZIP 插件包');
    const bytes = await file.toBuffer();
    let total = 0, count = 0;
    let entries: ReturnType<typeof unzipSync>;
    try {
      entries = unzipSync(bytes, { filter: entry => {
        total += entry.originalSize; count++;
        if (total > 512 * 1024 || count > 3 || !['manifest.json', 'index.js', 'README.md'].includes(entry.name)) throw new Error('插件包仅允许根目录 manifest.json、index.js、README.md，总解压大小不超过 512 KB');
        return true;
      } });
    } catch (e) { fail(400, `ZIP 无效：${(e as Error).message}`); }
    if (!entries!['manifest.json'] || !entries!['index.js']) fail(400, '缺少 manifest.json 或 index.js');
    let manifest;
    try { manifest = JSON.parse(strFromU8(entries!['manifest.json'])); } catch { fail(400, 'manifest.json 格式无效'); }
    return { version: await createVersion(user, manifest, strFromU8(entries!['index.js'])) };
  });
  const testSlots = new Set<string>();
  app.post('/api/developer/versions/:id/test', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async request => {
    const user = requireUser(request); const id = param(request); const state = store.read();
    const version = state.versions.find(row => row.id === id) || fail(404, '版本不存在');
    if (!state.plugins.some(row => row.id === version.pluginId && row.ownerId === user.id) && user.role !== 'admin') fail(403, '无权测试此插件');
    if (testSlots.size >= 2 || testSlots.has(user.id)) fail(429, '测试运行繁忙，请稍后重试');
    const body = z.object({ config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}) }).parse(request.body || {});
    testSlots.add(user.id);
    try { return { ok: true, ...await runPlugin(version, body.config, { allowDraft: true, blocked: state.blockedDomains.map(row => row.domain) }) }; }
    catch (e) { return { ok: false, error: (e as Error).message, items: [], logs: [] }; }
    finally { testSlots.delete(user.id); }
  });
  app.post('/api/developer/versions/:id/submit', async request => {
    const user = requireUser(request); const id = param(request);
    return store.change(state => {
      const version = state.versions.find(row => row.id === id) || fail(404, '版本不存在');
      if (!state.plugins.some(row => row.id === version.pluginId && row.ownerId === user.id)) fail(403, '无权提交此插件');
      if (!['draft', 'rejected'].includes(version.status)) fail(409, '此版本不处于可提交状态');
      version.status = 'pending'; version.reviewNote = '';
      return { version };
    });
  });
  app.get('/api/admin', async request => {
    requireAdmin(request); const state = store.read(); const finished = state.jobs.filter(row => ['success', 'failed'].includes(row.status));
    const impressions = state.events.filter(row => row.kind === 'impression').length;
    const clicks = state.events.filter(row => row.kind === 'click').length;
    return { pending: state.versions.filter(row => row.status === 'pending'), plugins: state.plugins.map(p => pluginView(state, p.id)), reports: state.reports, blockedDomains: state.blockedDomains, jobs: state.jobs.slice(-80).reverse(),
      metrics: { users: state.users.length, plugins: state.plugins.filter(row => row.status === 'published').length, jobs: finished.length, successRate: finished.length ? Math.round(finished.filter(row => row.status === 'success').length / finished.length * 100) : null,
        averageLatency: finished.length ? Math.round(finished.reduce((sum, row) => sum + row.duration, 0) / finished.length) : null,
        impressions, clicks, outbound: state.events.filter(row => row.kind === 'outbound').length, saves: state.interactions.filter(row => row.saved).length, clickRate: impressions ? Math.round(clicks / impressions * 100) : null },
      sourceMetrics: state.plugins.map(plugin => { const jobs = finished.filter(row => row.pluginId === plugin.id); return { id: plugin.id, name: plugin.manifest.name, runs: jobs.length, successRate: jobs.length ? Math.round(jobs.filter(row => row.status === 'success').length / jobs.length * 100) : null, latency: jobs.length ? Math.round(jobs.reduce((sum, row) => sum + row.duration, 0) / jobs.length) : null }; }) };
  });
  app.post('/api/admin/versions/:id/review', async request => {
    requireAdmin(request); const id = param(request); const body = z.object({ approved: z.boolean(), note: z.string().trim().min(5).max(1000) }).parse(request.body);
    return store.change(state => {
      const version = state.versions.find(row => row.id === id && row.status === 'pending') || fail(404, '待审核版本不存在');
      const plugin = state.plugins.find(row => row.id === version.pluginId)!;
      version.status = body.approved ? 'approved' : 'rejected'; version.reviewNote = body.note;
      if (body.approved) { plugin.manifest = version.manifest; plugin.activeVersion = version.manifest.version; plugin.status = 'published'; }
      state.notifications.push({ id: randomUUID(), userId: plugin.ownerId, title: `插件审核${body.approved ? '通过' : '未通过'}`, body: `${plugin.manifest.name} ${version.manifest.version}：${body.note}`, read: false, createdAt: now() });
      return { version };
    });
  });
  app.patch('/api/admin/plugins/:id', async request => {
    requireAdmin(request); const id = param(request); const body = z.object({ status: z.enum(['published', 'unlisted']).optional(), version: z.string().optional() }).strict().parse(request.body);
    return store.change(state => {
      const plugin = state.plugins.find(row => row.id === id) || fail(404, '插件不存在');
      const version = state.versions.find(row => row.pluginId === id && row.manifest.version === (body.version || plugin.activeVersion) && row.status === 'approved');
      if ((body.version || body.status === 'published') && !version) fail(400, '需要已批准的版本');
      if (body.status) plugin.status = body.status;
      if (body.version && version) { plugin.activeVersion = body.version; plugin.manifest = version.manifest; }
      return { plugin };
    });
  });
  app.post('/api/admin/reports/:id/resolve', async request => { requireAdmin(request); const id = param(request); await store.change(state => { const report = state.reports.find(row => row.id === id) || fail(404, '举报不存在'); report.status = 'resolved'; }); return { ok: true }; });
  app.post('/api/admin/blocklist', async request => {
    requireAdmin(request); const body = z.object({ domain: z.string().regex(/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/), reason: z.string().trim().min(5).max(300) }).parse(request.body);
    await store.change(state => { if (!state.blockedDomains.some(row => row.domain === body.domain)) state.blockedDomains.push({ id: randomUUID(), ...body, createdAt: now() }); }); return { ok: true };
  });
  app.delete('/api/admin/blocklist/:id', async request => { requireAdmin(request); await store.change(state => { state.blockedDomains = state.blockedDomains.filter(row => row.id !== param(request)); }); return { ok: true }; });
  if (options.scheduler !== false) await scheduler.start();
  app.addHook('onClose', async () => { await scheduler.close(); await store.close(); });
  return app;
}
