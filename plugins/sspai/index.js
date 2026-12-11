export async function fetchFeed(config, context) {
  const xml = await (await context.fetch('https://sspai.com/feed')).text();
  const items = await context.parseFeed(xml);
  return items.filter(item => !config.keyword || (item.title + item.summary).includes(config.keyword)).slice(0, config.limit);
}
