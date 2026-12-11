export async function fetchFeed(config, context) {
  const xml = await (await context.fetch(config.url)).text();
  const items = await context.parseFeed(xml);
  context.logger.info('Parsed ' + items.length + ' feed entries');
  return items.slice(0, config.limit);
}
