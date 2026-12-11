// Compliance skeleton only. A site-approved public source is required.
// Pseudocode: fetch the permitted page with context.fetch -> extract public
// title/link/excerpt -> normalize -> return summary + source URL.
// Stop on authentication, a challenge, a paywall or an explicit prohibition.
// Selectors must be reviewed against the authorized public page at integration.
export async function fetchFeed(config, context) {
  context.logger.info('Hupu adapter is awaiting an authorized public data source.');
  throw new Error('虎扑适配器为合规示例骨架，尚未配置已授权的公开数据源。');
}
