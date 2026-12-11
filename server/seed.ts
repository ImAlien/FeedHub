import { randomUUID } from 'node:crypto';
import { loadBuiltins } from './plugins/catalog';
import { checksum, sign } from './plugins/signing';
import { hashPassword } from './auth';
import { validateConfig } from '../shared/manifest';
import type { State, FeedItem } from '../shared/types';

const stories = [
  ['hacker-news', '让软件重新变得简单：小而美的工具，正在回归', '当软件越来越复杂，我们开始重新思考真正需要什么。这个演示故事带你发现专注、克制的产品设计。', '开发', 'code', 1280],
  ['sspai', '我的数字花园：用一个周末，整理散落各处的灵感', '从书签、笔记到稍后阅读，建立一套低负担的信息整理习惯，让有价值的内容真正留下来。', '效率', 'garden', 960],
  ['github-trending', '开源周刊：这些项目让开发的日常更有趣', '轻量工具、优雅的交互与实用的开发体验。本周的开源探索从一个小小的好奇心开始。', '开源', 'code', 2480],
  ['zhihu-hot', '信息越来越多，我们该如何保持独立思考？', '从主动选择信息源开始，给阅读留出空间。这里是产品演示摘要，点击来源可前往公开站点。', '思考', '', 3600],
  ['hupu-hot', '运动之外，球场教会了我们什么？', '关于团队、耐心与那些值得反复回味的瞬间。一场比赛，也可以是一种生活方式。', '体育', 'court', 1780],
  ['hacker-news', 'Show HN：一个只做一件事的开源阅读器', '没有复杂的推荐算法，没有无休止的通知。把你关心的网站放在一起，按自己的节奏阅读。', '开源', '', 840],
  ['sspai', '把桌面留给专注：我的工作空间减法实践', '一束自然光，一张干净的桌面，还有随手可用的工具。让环境帮助你进入心流。', '生活', 'desk', 720],
  ['github-trending', '从零理解 WebAssembly：浏览器之外的可能性', '用一个小项目认识可移植运行时，以及它在插件隔离和服务端计算中的实际用途。', '开发', '', 1560],
  ['rss-reader', '慢下来读一篇长文，也是一种生产力', '在碎片化的信息之间，留一段完整的阅读时间。重新发现 RSS 和个人博客的独特价值。', '生活', 'garden', 560],
  ['hacker-news', '为什么我们仍然喜欢个人网站', '在个人域名里，收藏自己的作品、想法和生活片段。开放网络的活力，来自每一个独立的声音。', '设计', '', 690],
  ['sspai', '不追求完美的笔记系统，反而坚持了下来', '不用每一条笔记都井井有条。一个简单的收集入口，可能比十种分类方法更有用。', '效率', '', 430],
  ['github-trending', '构建可访问的界面，从这几个小细节开始', '键盘导航、对比度与清晰的反馈。好的体验，应该让每个人都能顺畅使用。', '设计', 'code', 1140],
  ['zhihu-hot', '有什么值得长期坚持的微小习惯？', '每天走一段路，读几页书，记录一件值得记住的事。改变往往发生在不经意的日常里。', '生活', '', 2900],
  ['hupu-hot', '周末约球指南：找到属于你的运动节奏', '从热身到赛后拉伸，用更轻松的方式享受运动。这是一条明确标注的演示内容。', '体育', '', 980],
  ['rss-reader', '开放网络漫游：独立博客依然精彩', '通过订阅，让信息主动来到你的阅读清单。好的内容，值得一个安静的入口。', '思考', '', 380],
  ['hacker-news', '用更少的代码，解决更真实的问题', '先理解问题，再选择工具。简单的实现与清晰的边界，是长期维护的起点。', '开发', '', 780],
  ['sspai', '走出屏幕，寻找生活里的留白', '在一个没有待办清单的下午，散步、拍照、观察季节。给自己一点不被安排的时间。', '生活', 'garden', 610],
  ['github-trending', '一份写给未来自己的 README', '说明项目为什么存在、如何启动、怎样贡献。文档，是给每个后来者留下的一盏灯。', '开源', '', 990],
] as const;

export async function seedState(demo: boolean): Promise<State> {
  const now = new Date().toISOString();
  const admin = { id: 'admin', name: '管理员', email: process.env.ADMIN_EMAIL || 'admin@feedhub.local', passwordHash: await hashPassword(process.env.ADMIN_PASSWORD || randomUUID()), role: 'admin' as const, createdAt: now };
  const state: State = { users: [admin], sessions: [], plugins: [], versions: [], installations: [], items: [], deliveries: [], interactions: [], jobs: [], logs: [], reports: [], notifications: [], ratings: [], events: [], blockedDomains: [] };
  if (demo) state.users.push({ id: 'demo', name: '林间', email: 'reader@feedhub.local', passwordHash: '', role: 'reader', createdAt: now });
  for (const { manifest, code } of await loadBuiltins()) {
    const hash = checksum(manifest, code);
    state.plugins.push({ id: manifest.id, manifest, ownerId: 'admin', status: 'published', activeVersion: manifest.version, verified: true, createdAt: now });
    state.versions.push({ id: `${manifest.id}@${manifest.version}`, pluginId: manifest.id, manifest, code, checksum: hash, signature: sign(hash), status: 'approved', reviewNote: '内置适配器；知乎、虎扑为合规示例骨架。', createdAt: now });
    if (demo && !manifest.permissions.input) state.installations.push({ id: `demo-${manifest.id}`, userId: 'demo', pluginId: manifest.id, version: manifest.version, enabled: true, config: validateConfig(manifest, {}), lastFetchedAt: null, nextRunAt: new Date(Date.now() + 30 * 60000).toISOString(), failures: 0, lastError: null });
  }
  if (demo) {
    state.items = stories.map(([sourcePluginId, title, summary, tag, art, hotScore], i): FeedItem => ({
      id: `demo-story-${i + 1}`, sourcePluginId, sourceName: state.plugins.find(p => p.id === sourcePluginId)!.manifest.name,
      title, summary, url: state.plugins.find(p => p.id === sourcePluginId)!.manifest.homepage || 'https://example.com',
      coverUrl: art ? `/art/${art}.svg` : undefined, author: ['FeedHub 编辑部', '生活实验室', '开源观察'][i % 3],
      publishedAt: new Date(Date.now() - (i * 23 + 8) * 60000).toISOString(), tags: [tag, '精选'], hotScore,
      raw: {}, demo: true, createdAt: now,
    }));
    state.deliveries = state.items.map(item => ({ id: `demo-${item.id}`, itemId: item.id, installationId: `demo-${item.sourcePluginId}` }));
    state.notifications.push({ id: randomUUID(), userId: 'demo', title: '欢迎来到 FeedHub', body: '这里的初始内容是演示数据。点击刷新即可通过已安装插件获取真实公开内容。', read: false, createdAt: now });
  }
  return state;
}

/** Add newly shipped sources to existing databases without changing installed versions or reviews. */
export async function addMissingBuiltins(state: State) {
  for (const { manifest, code } of await loadBuiltins()) {
    if (state.plugins.some(plugin => plugin.id === manifest.id)) continue;
    const createdAt = new Date().toISOString();
    const hash = checksum(manifest, code);
    state.plugins.push({ id: manifest.id, manifest, ownerId: 'admin', status: 'published', activeVersion: manifest.version, verified: true, createdAt });
    state.versions.push({ id: `${manifest.id}@${manifest.version}`, pluginId: manifest.id, manifest, code, checksum: hash, signature: sign(hash), status: 'approved', reviewNote: '随应用提供的内置插件。', createdAt });
  }
}
