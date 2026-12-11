// Compliance skeleton only. No private endpoints, cookies or bypass logic.
// 1. Obtain an authorized public API or permission to access a public page.
// 2. Declare its hostname in manifest.permissions.network; submit for review.
// 3. Use context.fetch (which checks robots, DNS, redirects and rate limits).
// 4. Stop on 401/403/429 or a login/challenge/paywall; never retry to evade.
// 5. Map permitted fields to title, summary, url, publishedAt, tags, hotScore.
export async function fetchFeed(config, context) {
  context.logger.info('Zhihu adapter is awaiting an authorized public data source.');
  throw new Error('知乎适配器为合规示例骨架，尚未配置已授权的公开数据源。');
}
