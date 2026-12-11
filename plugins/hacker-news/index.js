export async function fetchFeed(config, context) {
  const base = 'https://hacker-news.firebaseio.com/v0/';
  const response = await context.fetch(base + config.section + '.json');
  const ids = await response.json();
  const items = [];
  for (const id of ids.slice(0, config.limit)) {
    const item = await (await context.fetch(base + 'item/' + id + '.json')).json();
    if (!item || item.deleted || item.dead || !item.title) continue;
    items.push({ id: String(item.id), title: item.title, summary: item.text || '来自 Hacker News 的公开讨论。点击查看原文与社区观点。',
      url: item.url || 'https://news.ycombinator.com/item?id=' + item.id,
      author: item.by || 'Hacker News', publishedAt: new Date(item.time * 1000).toISOString(), tags: ['科技', '开发'], hotScore: item.score || 0 });
  }
  context.logger.info('Fetched ' + items.length + ' public stories');
  return items;
}
