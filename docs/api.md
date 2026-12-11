# API 参考

基路径 `/api`。JSON 请求使用 `Content-Type: application/json`；上传为 multipart。Cookie 由浏览器同源自动发送。非演示模式下，除健康检查、市场和认证入口，业务接口需要登录。

## 账号

| 方法 / 路径 | 请求 / 说明 |
| --- | --- |
| GET `/health` | 存储/队列模式、健康状态、演示开关 |
| GET `/me` | `{ user, demo }`，不会返回密码哈希 |
| POST `/auth/register` | `{ name, email, password }`，密码至少 10 字符；注册并签发会话 |
| POST `/auth/login` | `{ email, password }` |
| POST `/auth/logout` | 撤销当前会话；本地演示环境回到演示读者 |
| POST `/auth/demo-admin` | 仅非生产且 demo=true 可用；生产 404 |

## 市场与订阅

| 方法 / 路径 | 请求 / 响应 |
| --- | --- |
| GET `/plugins?q=&category=` | `{ plugins: PluginView[] }` |
| GET `/plugins/:id` | 插件信息与已批准版本列表；下架版本只对所有者/管理员可见 |
| POST `/plugins/:id/install` | 幂等安装当前市场版本，创建抓取任务 |
| POST `/plugins/:id/rating` | `{ score: 1..5 }`，安装者可评分 |
| POST `/plugins/:id/reports` | `{ reason }`，至少 5 字符 |
| GET `/subscriptions` | 当前用户的插件及安装状态 |
| GET `/subscriptions/:id/manifest` | 实际安装版本的配置声明 |
| PATCH `/subscriptions/:id` | 可选 `{ enabled, config, version, refreshMinutes }`；验证配置、所有权、批准版本与刷新下限 |
| DELETE `/subscriptions/:id` | 卸载；删除其 Delivery，保留个人收藏/历史和任务日志 |
| POST `/refresh` | 可选 `{ pluginId }`，返回 `{ jobs }`；已在执行的任务合并，30 秒去抖 |
| GET `/jobs` | 当前用户最近 50 条任务 |
| GET `/jobs/:id/logs` | 当前用户或管理员可以查看 |

`PluginView` 包含 Manifest、安装状态、实际安装数、实际平均评分与评分人数；不使用伪造的市场统计。

## 阅读与交互

```http
GET /api/feed?source=hacker-news&tag=开发&q=工具&sort=latest&mode=all&limit=10
```

- `sort`: latest / hot；`mode`: all / saved / history。
- `limit`: 1..50；`cursor`: 上次返回的 `nextCursor`。按主排序值 + ID 稳定排序，继续读取下一页；不要自行构造游标。
- 返回 `{ items: ItemView[], total, nextCursor }`。每条包含来源、title、summary、url、coverUrl、author、publishedAt、tags、hotScore、demo 与当前用户 saved/liked/readAt。
- 用户只能读取自身订阅收到的内容、已保存或已读的条目。暂停订阅从普通流隐藏，收藏/历史仍可访问；下架来源从所有流隐藏。

| 方法 / 路径 | 请求 / 响应 |
| --- | --- |
| GET `/items/:id` | `{ item, related }` |
| PATCH `/items/:id/interaction` | 可选 `{ saved: boolean, liked: boolean, read: boolean }`；设置而非盲目翻转，可安全重试 |
| POST `/events` | `{ itemId, kind: 'impression' \| 'click' \| 'outbound' }`；按 UTC 日期去重 |
| GET `/stats` | 当前用户订阅、内容、阅读、收藏和抓取状态统计 |
| GET `/notifications` | 最近 30 条通知 |
| POST `/notifications/read` | 当前用户通知全部已读 |

## 七麦导入数据源

以下接口都要求登录（本地演示模式使用当前演示读者），沿用 Origin/跨站写入限制。

| 方法 / 路径 | 请求 / 响应 |
| --- | --- |
| GET `/sources/qimai` | `{ snapshot: QimaiSnapshot \| null }`，只读当前用户的订阅输入 |
| POST `/sources/qimai/import` | 完整快照，格式见 `shared/qimai.ts`；返回 `{ ok, boards: 8, entries: 80, feedItems, snapshot }` |

导入先校验 8 个维度组合、每榜 10 条、连续名次、榜内唯一 App ID、合法日期和完整字段，再运行已审核插件，原子写入当前用户的订阅/快照/摘要/任务日志。首次导入自动安装；不会覆盖其他用户的数据。缺项或额外字段返回 400，旧采集时间或处理中订阅改变返回 409；失败保留此前数据。定时同步读取此快照，不访问登录网站。

## 开发者

| 方法 / 路径 | 请求 / 说明 |
| --- | --- |
| GET `/developer/plugins` | 当前用户拥有的插件及完整版本 |
| POST `/developer/plugins` | `{ manifest, code }`；新建不可变草稿；同 ID 同版本 409，不得占用其他开发者 ID |
| POST `/developer/upload` | 一个 ZIP 文件；规则见 SDK；只存受控数据，不解压文件到宿主目录 |
| POST `/developer/versions/:id/test` | `{ config: {} }`；默认合并 Manifest 默认值；返回 `{ ok, items, logs, error? }` |
| POST `/developer/versions/:id/submit` | draft/rejected → pending |

版本 ID 为 `plugin-id@1.0.0`，作为 URL 路径段时使用 `encodeURIComponent`。全平台最多同时 2 个测试运行，每用户最多 1 个；测试源不会直接写入读者的信息流。

## 管理员

| 方法 / 路径 | 请求 / 说明 |
| --- | --- |
| GET `/admin` | 审核队列、插件、举报、来源黑名单、最近任务、全站及分来源统计 |
| POST `/admin/versions/:id/review` | `{ approved, note }`；意见至少 5 字符；通过即上架并更新市场默认版本 |
| PATCH `/admin/plugins/:id` | `{ status?: 'published' \| 'unlisted', version?: '1.0.0' }`；只允许已批准版本 |
| POST `/admin/reports/:id/resolve` | 标记举报已处理 |
| POST `/admin/blocklist` | `{ domain, reason }`；精确域名及其子域名禁止访问 |
| DELETE `/admin/blocklist/:id` | 解除来源封禁 |

## 错误与限制

错误格式 `{ "error": "可读说明" }`。客户端输入错误不暴露栈；服务错误记入 Fastify 日志。执行器错误在试运行结果或任务记录中给出。生产依赖在不可用时不会静默回退到文件模式。

请求体 600 KB，API 一般限流 240 次/分钟；登录 15 次/15 分钟，注册 10 次/小时。API 自身默认不信任任意代理头；反向代理/多用户部署应在边缘实现按用户/真实 IP 的限流并明确设置可信代理，避免所有请求共用代理出口配额。
