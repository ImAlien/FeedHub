# 七麦中美榜单 1.0.0

从 [七麦全球榜单](https://www.qimai.cn/rank/globalrank) 获取中国、美国的 iPhone 应用/游戏免费榜与畅销榜，每榜前 10 名，共 8 榜、80 个名次。同一产品可出现在多个榜单，保留各榜原始名次，并额外统计去重产品数。

## 使用

1. 启动 FeedHub，打开 `http://localhost:3000/?source=qimai-rank`。插件也可从市场安装。
2. 在项目目录执行 `npm run qimai:collect`，在打开的专用 Chrome 浏览器中登录七麦。检测到榜单后自动完成 4 次分类页面采集（每页含中国、美国两行）。
3. 在榜单页面选择 `data/qimai/latest.json`，点击「校验并导入」。首次导入会自动安装插件。
4. 查看独立榜单、筛选国家/类别/榜单，或导出 CSV、JSON。信息流同时生成 8 条榜单摘要，支持收藏。

Windows PowerShell 如禁用了脚本执行，可使用 `npm.cmd run qimai:collect`。

默认使用已安装的 Chrome，也可运行 `npm run qimai:collect -- --browser=msedge`。使用 Playwright Chromium 时先执行 `npx playwright install chromium`，再传 `--browser=chromium`。已登录后可使用 `--headless`；登录过期时应回到可见浏览器重新登录。

## 更新边界

这是「浏览器采集 + 插件处理」的数据源。FeedHub 的 QuickJS 插件不会共享 ChatGPT 内置浏览器或个人 Chrome 的登录状态，也不会自动读取 Cookie。专用浏览器使用 `data/qimai-browser/` 保存自己的会话，整个 `data/` 已排除 Git 和 Docker 构建上下文。不要上传该浏览器目录。

采集脚本读取正常登录后渲染的 DOM，不逆向七麦签名、不复制登录凭据、不伪造 API 参数、不绕过验证码或会员限制。遇到登录失效、访问限制、缺项、页面变化时停止，保留上一份完整文件。采集脚本依赖本机浏览器；生产 Web 容器不包含浏览器。

**定时刷新只重新处理最近导入的快照，不会从七麦获取新数据。** 获取新排名需重新采集并导入。页面显示榜单日期、采集时间；过期数据标记为历史快照。当前仅支持 iPhone，不混入 iPad。

## 榜单口径

| 维度 | 参数或规则 |
| --- | --- |
| 应用 | `genre/5000`，页面「应用 → 全部应用」 |
| 游戏 | `genre/6014`，页面「游戏 → 全部游戏」 |
| 免费榜 | `brand/free` |
| 畅销榜 | `brand/grossing`，不是付费榜 |
| 国家 | 表格第一列精确匹配「中国」「美国」，排除中国香港/台湾/澳门 |
| 名次 | 表头 `#1` 至 `#10`，完整保留，不混合排序 |
| 日期 | 固定为采集开始时的北京时间日期，4 页必须一致 |

每条记录包含名次、应用名称、App ID；七麦详情链接由 App ID 和国家构造。导入只接受完整 8 榜、每榜 10 条、名次连续且榜内 App ID 不重复的快照。拒绝额外字段（包括 Cookie）和不合法日期。不同订阅的输入、缓存、内容 ID 相互隔离。

配置中的国家、类别、榜单用于筛选信息流摘要；榜单面板支持独立即时筛选。重新导入后，普通信息流只保留本次快照对应的摘要，已收藏的历史日期摘要仍可阅读。同一天的重复导入更新该日摘要。

## 文件格式

`schemaVersion: 1`，`source: "https://www.qimai.cn/rank/globalrank"`，`date: "YYYY-MM-DD"`，`device: "iphone"`，`capturedAt` 为 ISO 时间。`boards` 共 8 个对象：`country` 为 `cn/us`，`category` 为 `apps/games`，`chart` 为 `free/grossing`，`entries` 共 10 个 `{rank, appId, name}`。完整约束见 `shared/qimai.ts`。

平台内输入权限为 `permissions.input: true`，插件通过 `await context.input()` 读取当前订阅的快照，无网络权限。输入数据由平台校验并保存到 Installation，不进入插件源码、Manifest 或普通配置。

## 本次验证

2026-12-11：通过用户已登录的七麦页面实际读取四组筛选结果，共 80 个名次、72 款去重产品，并通过 FeedHub 文件上传入口导入。验证中美/应用游戏/免费畅销筛选、CSV 导出（筛选后 10 行数据）、移动布局及页面错误日志。后续采集器的 DOM 提取逻辑和持久化导入有自动测试；独立浏览器首次登录需在运行脚本时完成。
