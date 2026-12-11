# FeedHub 产品与技术实现

本文按 `plan.txt` 的 12 项输出顺序组织；对应代码已经在项目中实现。

## 1. 确认问题与已采用默认值

已向用户确认并接受：名称 **FeedHub**，中文 Web MVP，信息流、市场/配置、收藏、开发者中心、管理审核，不接入支付。

其他默认值：面向读者、独立开发者和内容运营；图文摘要优先，视频可作为原文链接；本地体验无需外部账号；正式环境使用邮箱/密码；不预设知乎/虎扑抓取授权；不接入登录绕过、验证码处理或付费内容获取。账号邮箱验证、OAuth、评论、会员、移动原生端留到后续迭代。

## 2. 产品需求与 MVP 范围

核心读者流程：发现插件 → 检查权限与安装 → 调整偏好 → 手动/定时同步 → 搜索、筛选、阅读 → 收藏或访问原文。

核心开发者流程：下载模板/编写入口 → 保存草稿或上传 ZIP → QuickJS 隔离试运行 → 查看标准化输出/日志 → 提交审核 → 管理员审查 → 发布到市场。升级创建新版本，不覆盖旧包；用户可选择已批准版本。

P0：上述核心闭环、持久化、隔离、域名权限、错误反馈。P1：评分/举报/通知、行为统计、黑名单与回滚，已经提供最小实现。P2：多副本、独立调度服务、OAuth、全文检索、推荐算法、商业化；本次不宣称这些能力已完成。

## 3. 系统架构

```mermaid
flowchart LR
  U[浏览器 · 中文响应式界面] --> W[Next.js · 统一卡片 / 动态配置]
  W -->|同源 /api| A[Fastify · 会话 / RBAC / 校验]
  A --> S[事务状态仓库]
  S --> P[(PostgreSQL + Prisma)]
  S -. 本地体验 .-> F[(原子 JSON 文件)]
  A --> D[调度器 · nextRunAt / 退避]
  D --> Q[(Redis + BullMQ / TTL)]
  D -. 无 Redis .-> L[本地限并发队列]
  Q --> R[Worker · QuickJS WASM]
  L --> R
  R -->|序列化 RPC| N[受控网络代理]
  N -->|HTTPS / robots / 域名 / DNS 固定| E[公开 API / RSS]
  R --> M[字段映射 / 标准化 / 去重]
  M --> S
```

采用 Next.js 16、React 19、TypeScript、Tailwind 4、Fastify 5、Prisma 7、PostgreSQL、BullMQ 和 Redis。客户端不直接访问源网站 API。插件无法直接操作数据库、宿主文件或 UI。

两个存储模式共用业务逻辑，文件模式也会真实保存更改。PostgreSQL 版本具有完整表结构和外键；为控制 MVP 复杂度，API 持有状态快照，所有写入串行、差异行落库、事务成功后再更新内存。数据库 advisory lock 强制只运行一个 API 实例。后续扩容时须改为逐查询 Repository 和分布式调度租约。

## 4. Manifest 与运行时契约

详见 [SDK](plugin-sdk.md) 与 `shared/manifest.ts`。必填字段覆盖 `id/name/version/author/description/entry/runtime/permissions.network/configSchema/schedule/outputMapping/icon/license`；增加 `category/homepage` 服务市场展示。

入口固定 `index.js`，导出 `async function fetchFeed(config, context)`，运行在 QuickJS。平台提供 HTTPS GET、结构化日志、限额缓存、RSS/Atom 解析、空白 env、超时与请求额度。输出最多 100 条统一 `FeedItem`；不接受 JSX、组件、任意宿主模块导入或自定义前端代码。

`configSchema` 实现有界 JSON Schema 子集（string/number/boolean、enum、default、required、数值范围、URI）。不是完整 JSON Schema 实现，未支持的关键字会被拒绝。UI 与后端共享声明和规则。

## 5. 数据库设计

完整可执行版本在 `prisma/schema.prisma`，初始化迁移在 `prisma/migrations/20261211000000_init`。

| 表 | 关键字段 / 约束 |
| --- | --- |
| User / Session | 邮箱唯一、scrypt 哈希、reader/admin；会话只存随机 token 的 SHA-256 与到期时间 |
| Plugin | ownerId、市场状态、activeVersion、manifest、verified |
| PluginVersion | `pluginId@version` 唯一 ID、源码、声明、摘要、HMAC、审核状态与意见；版本不可覆盖 |
| Installation | `(userId, pluginId)` 唯一；安装版本、enabled、config JSON、refreshMinutes、nextRunAt、失败次数 |
| FeedItem | 插件 ID + 规范 URL 的 SHA-256；标准内容字段、标签、热度、demo、raw |
| Delivery | `(installationId, itemId)` 唯一；保证不同用户/配置结果的可见性边界 |
| Interaction | `(userId, itemId)` 唯一；收藏、点赞、readAt；卸载不清除收藏 |
| FetchJob / FetchLog | 用户、插件、安装记录 ID、任务状态、计数、耗时、错误、结构化日志 |
| Report / Rating | 举报处理状态；每用户每插件一条评分 |
| Notification | 用户级通知与已读状态 |
| AnalyticsEvent | 曝光/详情点击/原文跳转，按用户/条目/类型/UTC 日期去重 |
| BlockedDomain | 唯一域名与封禁原因 |

时间按标准 ISO-8601 UTC 字符串保存（可排序，跨文件/PG 一致）；索引支持用户任务、安装到期、来源热度与发布时间。关系采用外键；任务保留安装 ID 作为审计快照，卸载后仍可查询历史。多种真实来源的数据可以共享内容行，但 Delivery 明确限制来源配置与用户访问范围。

## 6. API 设计

详见 [API 参考](api.md)。分组为 `/auth`、`/plugins`、`/subscriptions`、`/feed`、`/items`、`/refresh`、`/jobs`、`/developer`、`/admin`。会话 Cookie 为 HttpOnly、SameSite=Strict，生产 TLS 使用 Secure；后端逐路由检查所有权和角色，UI 隐藏按钮不是安全边界。

读列表使用 GET；修改为 POST/PATCH/DELETE。错误统一 `{ error: string }`；参数/配置 400、未登录 401、越权 403、不存在 404、版本冲突 409、限流 429。网络抓取失败进入持久化任务状态，不导致整个信息流接口失败。

## 7. 调度、缓存、去重与重试

- 每 15 秒扫描 `nextRunAt`；用户可延长声明的刷新间隔，不能降低最小间隔。
- 无 Redis 时使用本地队列；有 Redis 时使用 BullMQ，运行并发 2，队列全局启动限制 10 次/分钟。
- 同一安装同时最多一个在途任务；手动刷新 30 秒去抖。配置、版本或启停变化时丢弃过期结果。
- `feedhub:result:sha256(packageChecksum + configJSON)` 为结果缓存键；不包含用户秘密，只有公共数据。命中不会延长原 TTL。无 Redis 的结果缓存进程内最多 200 项。
- `context.cache` 为进程内轻量缓存，按包摘要与配置隔离，最多 500 项、每项 64 KB、TTL ≤ 1 小时。它不是跨重启持久缓存。
- 内容去重：去除 URL fragment、UTM/fbclid/gclid，查询参数排序；对插件 ID + URL 生成稳定 ID。跨插件保留来源归属；同一插件内不同配置通过 Delivery 关联，不泄露其他用户的结果。
- 失败退避：首次约 2 分钟，之后指数增长，最大 1 小时。首次及第 3 次失败发站内通知；日志显示错误。调度时间落库，重启后恢复。
- 重启将未完成任务标记为中断，下一次扫描按安装状态重新抓取。暂停/卸载不执行新任务，正在执行的旧结果不会写回。

## 8. 隔离、审核与风险控制

| 方案 | 取舍 |
| --- | --- |
| 仅 Node Worker | 能隔离崩溃和限制 V8 堆，但仍具备 Node 权限，不能单独当作不可信代码安全边界 |
| 仅子进程 | 进程级故障隔离较好；默认仍可访问网络、文件和环境，需要额外 OS 权限配置 |
| Deno | 可按权限运行，适合后续独立服务；增加部署运行时 |
| WASM/QuickJS | 默认没有 Node/浏览器宿主能力；只注入明确 RPC；适合本 MVP 的纯 JS 适配器 |
| 独立容器/微虚拟机 | 更强 OS 边界与租户资源限制；成本和运维复杂度较高，适合公开大规模插件市场 |

当前组合：Worker 执行可信桥接代码，QuickJS/WASM 执行插件源码。限制 QuickJS 堆 32 MB、栈 512 KB、宿主 Worker 堆 96 MB，通常 20 秒 deadline + 1.5 秒父进程兜底。禁止外部模块导入；桥接仅传递序列化数据，宿主函数/对象不会暴露给插件。

网络：精确域名白名单、HTTPS、无用户凭据、禁止自定义端口，DNS 所有解析结果须为公网单播，连接固定到校验后的地址。重定向每一跳重新检查。遵守 robots 与 crawl-delay；无法确认 robots 许可时拒绝，401/403/429 不绕过。2 MB 响应上限、8 秒网络超时、每运行 25 次请求、每域名 60 次/分钟、每运行最多 150 次桥接调用。网络缓存和黑名单都在宿主控制。

包安全：ZIP 不解压到磁盘，仅接受根目录 3 个固定文件，压缩大小≤256 KB，声明解压总量≤512 KB；源码≤128 KB。规范化 Manifest 与源码计算 SHA-256，平台 HMAC 签名后存储，执行前再次验证。此 HMAC 是**平台完整性封签，不是开发者身份公钥签名**。

审核员查看权限、代码、授权信息并试运行，填写原因后发布。审核不等于自动获得第三方网站授权。下架阻止新安装、抓取和信息流展示；平台默认版本可回滚，现有用户固定版本保持不变，可自行切换。生产限制已声明在启动检查与 Compose 中；WASM 不能替代对解释器漏洞的维护，公开大规模执行应进一步采用独立容器/微虚拟机和网络代理服务。

设计依据：[Node 官方明确 vm 不是安全机制](https://nodejs.org/api/vm.html)；[QuickJS 运行时支持内存、栈和中断限制](https://github.com/justjake/quickjs-emscripten/blob/main/README.md)。

## 9. 前端页面与组件

`FeedHub` 负责外壳、身份、搜索、主题、通知与同步反馈；`FeedList/FeedCard/ItemDetail` 负责统一阅读体验；`Marketplace/PluginDetail/Subscriptions/DynamicFields` 负责插件操作；`Developer/Admin` 负责贡献与治理；`Modal/Empty/Skeleton` 提供可复用状态。

布局采用白/灰/品牌蓝，固定侧栏、内容主栏与阅读状态栏，窄屏切为单栏和抽屉导航。支持键盘搜索、弹窗焦点约束、Escape 关闭、语义按钮、减少动画偏好、深色主题。用户内容仅作文本渲染，不使用 `dangerouslySetInnerHTML`。

## 10. 关键代码与结构

可直接检查以下实现，而非只有伪代码：

- `server/plugins/catalog.ts`：加载内置 Manifest/代码。
- `server/plugins/runner.ts` + `worker.mjs`：签名校验、Worker 生命周期、QuickJS 运行时与 RPC。
- `server/plugins/network.ts`：域名/DNS/robots/限流/重定向控制。
- `server/plugins/normalize.ts`：内容清理、URL 规范化、字段映射、RSS/Atom 解析。
- `server/scheduler.ts`：扫描、队列、缓存、去重、退避与日志。
- `server/app.ts`：业务 API、身份、权限、配置和开发审核。
- `components/feedhub.tsx`：信息流、卡片与详情。
- `prisma/schema.prisma` 与 migrations：完整关系模型及迁移。

## 11. 知乎与虎扑合规骨架

`plugins/zhihu-hot` 与 `plugins/hupu-hot` 含完整 Manifest 和可执行的“尚未授权数据源”错误分支。注释中的适配步骤如下：

```text
确认官方公开 API 或获取公开页面抓取许可
→ 确认站点条款与 robots 允许访问
→ 声明精确域名并重新审核插件版本
→ context.fetch(获准地址)，遇登录/验证/付费/403/429 立即停止
→ 对获准公开内容解析 title/link/excerpt/time
→ 返回标题、短摘要、来源 URL 与热度，不镜像完整付费正文
```

没有包含私有接口、登录 Cookie、代理绕过、验证码处理或反爬规避逻辑。

## 12. 验收、风险与下一步

详见 [验收记录](acceptance.md)。当前交付完整 MVP 闭环和部署文件；真实来源可用性由网络、配额、robots 与授权决定。数据量增长时内存状态与本地扫描会成为瓶颈；切换到数据库分页/检索、分布式队列调度、保留策略与独立插件执行服务后再扩容。

建议顺序：邮箱验证与密码重置 → 按需扩展已授权来源 → 全文检索与数据保留策略 → 每租户独立容器和出口代理 → 多副本部署与告警投递 → 个性化订阅与商业化。真实用户公开注册前还需补充运营规则、备份恢复、邮件服务与站点条款审核。
