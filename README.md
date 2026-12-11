# FeedHub

让好内容，流向你。一个可运行的中文插件化信息流聚合平台，按照 [plan.txt](plan.txt) 实现。

## 快速启动

需要 Node.js 22.12+（推荐 Node.js 24 LTS）和 npm。

```bash
npm install
npm run db:generate
npm run dev
```

打开 **http://localhost:3000**。Next.js 在 3000 端口，Fastify 在 4000 端口；浏览器统一通过 `/api` 访问后端。

Windows PowerShell 如果 npm.ps1 被执行策略限制，使用 `npm.cmd`。开发服务默认只绑定本机。

首次启动无需数据库、Redis 或环境变量：默认文件持久化到 `data/feedhub.json`，提供明确标注的演示文章与本地体验账号。收藏、订阅、版本、日志和审核记录重启后保留。**本地文件模式只运行一个 API 实例。** 不要同时运行 `dev` 与 `start` 指向同一个数据文件。

默认是读者体验空间。点击右上角头像 → **体验本地管理员**，可查看审核与运维功能。生产模式完全关闭这条演示入口。真实管理员密码通过 `ADMIN_PASSWORD` 在第一次初始化之前设置；未设置时生成随机密码，不存在固定默认管理员密码。

## 可以做什么

- 信息流：来源/标签筛选、搜索、最新/热门排序、游标分页与自动加载、移动端下拉同步、列表/网格切换。
- 阅读：摘要详情、相关推荐、原文链接、收藏、点赞、分享链接、阅读历史。
- 插件：市场与详情、安装/卸载/启停、按 Manifest 动态生成配置、可调整刷新间隔、切换已批准版本、评分与举报。
- 开发：模板下载、Manifest/代码编辑、ZIP 上传、保存草稿、隔离试运行、结果和日志、提交审核。
- 管理：查看源代码和权限、试运行、批准发布/退回、上下架、默认版本回滚、举报处理、域名黑名单、抓取日志和统计。
- 调度：并发限制、定时扫描、手动刷新去抖、TTL 缓存、结果去重、失败退避、异常通知。
- 运行时：Worker + QuickJS/WASM，受控 HTTPS 代理、robots 检查、DNS 地址固定、内网阻断、大小/频率/内存/执行时间限制。

## 信息源的实际状态

| 插件 | 实现与边界 |
| --- | --- |
| Hacker News | 官方 Firebase API，榜单可配置，最多 20 条/次 |
| 少数派 | 公开 RSS，支持条数和关键词 |
| RSS 订阅器 | RSS 2.0/Atom；内置允许 Rust Blog、少数派域名；增加域名需提交版本审核 |
| GitHub 开源趋势 | 官方搜索 API，按近期创建仓库的 star 排序；不是 GitHub Trending 页面的精确复制；受 robots、未认证配额和目标站点可达性限制 |
| 知乎热榜 / 虎扑热帖 | 按需求提供**合规适配器骨架**。尚无已授权数据源，真实抓取会明确失败，不会伪造成功或绕过限制 |

演示文章是本项目编写的示例摘要，标记“示例”。来源按钮指向对应站点首页；真实抓取成功后加入真实内容，不会将示例伪装成新闻。

## 七麦中美榜单插件

在 [榜单入口](http://localhost:3000/?source=qimai-rank) 查看中国、美国的 iPhone 应用/游戏免费榜和畅销榜：8 榜，每榜 10 名，支持筛选与 CSV/JSON 导出。

```bash
npm run qimai:collect
```

脚本打开专用 Chrome，首次需在该浏览器中登录七麦，后续复用本机会话。完成后在榜单页导入 `data/qimai/latest.json`，自动安装插件并生成信息流摘要。FeedHub 里的定时刷新只处理已导入快照；更新排名需重新采集并导入。浏览器登录目录、榜单数据均在忽略的 `data/` 中。

已有 PostgreSQL 部署升级时先运行 `npm run db:migrate`，新增的 `Installation.inputSnapshot` 保存当前用户的导入数据。文件存储无需迁移；新内置插件会在重启后加入已有市场。

详细使用方式、来源口径与限制：[七麦插件说明](plugins/qimai-rank/README.md)。

## PostgreSQL + Redis 本地开发

```bash
docker compose -f compose.dev.yaml up -d --wait
```

把 `.env.example` 复制为 `.env`，设置：

```dotenv
STORAGE_DRIVER=postgres
DATABASE_URL=postgresql://feedhub:feedhub-local-dev@localhost:55432/feedhub
REDIS_URL=redis://localhost:56379
SEED_DEMO=true
```

```bash
npm run db:migrate
npm run dev
```

PostgreSQL 使用关系表、外键、唯一约束和事务。进程持有 PostgreSQL advisory lock，禁止第二个 API 实例同时加载同一份状态。Redis 使用 BullMQ 队列与抓取结果缓存；定时器在 API 进程内扫描数据库中的 `nextRunAt`。本 MVP 是**单 API 副本架构**，不是可直接横向扩容的集群实现。

## Docker Compose 部署

复制 `.env.example` 到 `.env`，至少设置以下变量。数据库密码使用 URL 安全字符；管理员密码至少 12 字符，签名密钥至少 32 字符。

```dotenv
POSTGRES_PASSWORD=replace-with-a-long-random-database-password
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=replace-with-a-unique-administrator-password
PLUGIN_SIGNING_KEY=replace-with-at-least-32-random-characters
APP_ORIGIN=http://localhost:3000
WEB_PORT=3000
COOKIE_SECURE=false
```

```bash
docker compose up --build -d --wait
```

Compose 会依次启动 PostgreSQL/Redis、应用数据库迁移、启动 API 与 Web。生产容器不生成演示账号或文章，初始化管理员后通过邮箱/密码登录。只有 Web 的 3000 端口映射到 `127.0.0.1`；API 和数据库仅在容器网络中可见。

公网部署需要 TLS 反向代理、正确的 `APP_ORIGIN`、`COOKIE_SECURE=true` 和访问策略。生产签名密钥必须持久保存；改变密钥后旧包签名会失效。首次初始化完成后修改 `ADMIN_PASSWORD` 不会覆盖数据库里的密码。

不使用 Docker 时可运行 `npm run build`、`npm run start`。API 是否启用生产保护由其 `NODE_ENV` 决定：正式运行必须设置 `NODE_ENV=production` 与相应配置。

## 验证

```bash
npm run typecheck
npm test
npm run build
npm audit

# 已启动 compose.dev.yaml 且执行迁移后：
npm run test:infra
```

`npm test` 在独立内存/临时文件中测试账号、权限、发布流程、抓取、收藏、分页、ZIP、网络边界与插件隔离，不修改你的本地体验数据。基础设施测试使用 `compose.dev.yaml` 的专用数据库及 Redis DB 1，写入唯一测试插件并在成功后清理。

另提供 `npm run test:deployment` 用于**专用本地验收容器**：设置 `SMOKE_BASE_URL`（默认 `http://127.0.0.1:3100`）及对应的 `ADMIN_EMAIL` / `ADMIN_PASSWORD`。它会创建唯一测试插件，完成登录、审核、抓取和收藏流程，然后卸载并下架测试插件，保留测试审计记录；不要在实际使用的数据空间运行这个写入型验收脚本。

更多：

- [完整产品与技术方案（按 plan.txt 的 12 个章节）](docs/implementation.md)
- [API 参考](docs/api.md)
- [插件开发契约](docs/plugin-sdk.md)
- [验收结果与已知边界](docs/acceptance.md)

## 目录

```text
app/                         Next.js App Router + Tailwind/CSS
components/                  信息流、插件、开发者、管理与公共组件
shared/                      共享模型、Manifest 与配置校验
server/app.ts                Fastify API、身份与权限
server/store.ts              原子文件存储 / PostgreSQL 事务适配器
server/scheduler.ts          调度、BullMQ、缓存、去重和退避
server/plugins/              QuickJS Worker、网络代理、标准化、签名
plugins/<id>/                manifest.json + index.js
prisma/                      数据库 Schema 与可部署迁移
tests/                       业务、安全与基础设施测试
docs/                        产品、架构、接口、SDK 与验收文档
public/art/                  本项目制作的轻量 SVG 插画
```
