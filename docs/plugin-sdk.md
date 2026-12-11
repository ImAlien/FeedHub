# FeedHub 插件 SDK v1

## 最小目录

```text
my-feed/
  manifest.json
  index.js
  README.md     # 可选
```

ZIP 必须直接包含这些根目录文件，不要再包一层文件夹。压缩包最大 256 KB，声明的解压总量最大 512 KB。不能包含路径穿越、依赖目录、可执行文件或任意静态前端资源。

## 声明示例

```json
{
  "id": "my-public-feed",
  "name": "我的公开信息源",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "通过已获准的公开 API 获取简短摘要与来源链接。",
  "entry": "index.js",
  "runtime": "quickjs",
  "permissions": { "network": ["example.com"] },
  "configSchema": {
    "type": "object",
    "properties": {
      "limit": { "type": "number", "title": "数量", "minimum": 1, "maximum": 20, "default": 10 }
    }
  },
  "schedule": { "intervalMinutes": 30, "cacheTtlSeconds": 300 },
  "outputMapping": { "title": "headline", "summary": "excerpt", "url": "link" },
  "icon": "F",
  "license": "MIT",
  "category": "阅读",
  "homepage": "https://example.com"
}
```

ID 为 3–60 位小写字母、数字、连字符且字母开头；version 为 `x.y.z`；域名精确匹配，不支持 `*`。时间间隔 5–10080 分钟，缓存 TTL 60–86400 秒。所有必需配置要有可用默认值，方便安装后启动；字符串≤2000 字符，最多 20 个字段。URI 字段只能使用声明域名的 HTTPS 地址。

不要把密码、Token 或 Cookie 放入配置。当前 SDK 不提供凭据存储和第三方登录代理。

## 入口与受限 context

```js
export async function fetchFeed(config, context) {
  const response = await context.fetch('https://example.com/public-feed.json');
  const rows = await response.json();
  await context.logger.info(`Fetched ${rows.length} rows`);
  return rows.slice(0, config.limit);
}
```

这个 URL 仅是结构示例，并非声称存在对应接口。实际插件应使用已经确认获准的数据源。

| 能力 | 约束 |
| --- | --- |
| `context.fetch(url)` | 仅 GET，无自定义 headers/body/cookies；返回 `{ ok, status, text(), json() }`；非 2xx 抛错 |
| `context.input()` | 需声明 `permissions.input: true`；读取当前订阅导入的数据，没有数据时返回 null，未授权时抛错；最多 128 KB，不提供文件/凭据访问 |
| `context.logger.info/warn/error(message)` | 每运行最多记录 50 条，每条截断到 1000 字符；返回 Promise |
| `context.cache.get(key)` | 不存在/过期返回 null；包摘要与配置自动隔离 |
| `context.cache.set(key, value, ttl=300)` | JSON 可序列化、每条≤64 KB，TTL 最大 3600 秒，返回 Promise |
| `context.parseFeed(xml)` | 公共 RSS/Atom → 标准条目；拒绝 DTD/实体和过大文档 |
| `context.env` | 空只读对象，不包含宿主秘密 |
| `context.timeout` | 当前运行时间预算（毫秒） |
| `context.rateLimit` | 只读 `{ maxRequests: 25 }` |

QuickJS 没有 Node 的 process/require/fs，也没有浏览器 window、DOM、fetch 和 setTimeout。外部 import 会拒绝。使用常规 ECMAScript 的数组、对象、JSON、Date、Promise 等能力。网络、XML 解析和缓存必须走 context。

## 标准化输出

`fetchFeed` 返回最多 100 个对象。`outputMapping` 支持安全的点分隔对象路径，例如 `"title":"data.headline"`；未指定映射时使用同名字段。字段说明：

| 字段 | 平台处理 |
| --- | --- |
| id | 平台根据插件 ID + 规范 URL 生成，忽略来源随意 ID；输入型插件额外按订阅 ID 隔离 |
| sourcePluginId / sourceName | 平台根据审核 Manifest 设置 |
| title | 必须非空，去标签，最多 240 字符 |
| summary | 纯文本最多 1200 字符；不渲染源站 HTML |
| url | 必需 HTTP(S) 公开来源链接；拒绝 JavaScript/data、凭据和本地地址 |
| coverUrl | 可选公开图片链接；界面默认不自动加载外站图片 |
| author | 最多 100 字符，默认来源名 |
| publishedAt | 合法 ISO 时间；无效或明显未来时间改为抓取时间 |
| tags | 最多 6 个、每个 30 字符、去重 |
| hotScore | 有限非负数，最多 1e12 |
| raw | 模型保留此字段，MVP 标准化时清空，避免保存不必要原始数据 |

无效单条会跳过；非空数组全部无效则任务失败。统一卡片的来源、摘要、收藏等交互均由平台渲染。

## 发布与更新

### 登录网站的导入型数据源

七麦适配器声明 `permissions: { network: [], input: true }`，通过当前订阅的 `inputSnapshot` 读取经校验的榜单。浏览器采集程序独立运行，登录状态只保留在本机；平台没有第三方 Cookie 代理。当前导入入口只支持七麦的严格快照格式，普通开发者试运行不会自动注入任何其他订阅的数据。

平台按包摘要、配置、订阅及输入内容隔离输入型插件的缓存与内容 ID，防止两个用户互相覆盖。输入更新后旧任务结果会被丢弃。普通流只包含本次结果，已收藏或已读的历史条目继续保留。定时同步仅重新处理现有快照，不应宣称它会刷新网站数据。

### 审核流程

开发者中心保存草稿 → 试运行 → 提交 → 管理员检查授权/域名/源码/输出 → 审核通过。修改包时增加版本号重新创建，不覆盖已保存版本。

平台在保存时对规范化 Manifest 与源码计算摘要和 HMAC，运行时重新验证。只有已批准版本才能通过订阅调度运行；草稿仅可由所有者或管理员在有并发限制的测试入口运行。

## 合规来源

访问公开不代表无条件允许抓取。确认来源条款、robots、频率和版权要求。只返回必要摘要和原文链接。遇到登录、验证码、付费墙、401、403、429 或明确禁止规则时停止，记录原因。内置知乎/虎扑骨架遵循这一原则，等待实际授权后再实现适配。
