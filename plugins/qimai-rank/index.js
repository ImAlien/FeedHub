export async function fetchFeed(config, context) {
  const snapshot = await context.input();
  if (!snapshot) throw new Error('请先在七麦中美榜单页面导入浏览器采集的 JSON 数据。');
  if (snapshot.schemaVersion !== 1 || snapshot.device !== 'iphone' || !Array.isArray(snapshot.boards) || snapshot.boards.length !== 8) throw new Error('七麦快照格式无效，需要完整的 8 个 iPhone 榜单。');
  const countries = { cn: '中国', us: '美国' };
  const categories = { apps: '应用', games: '游戏' };
  const charts = { free: '免费榜', grossing: '畅销榜' };
  if (Date.now() - new Date(snapshot.capturedAt).getTime() > 86400000) await context.logger.warn('快照采集已超过 24 小时，请重新采集；当前展示的仍是原榜单日期。');
  const selected = snapshot.boards.filter(board =>
    (config.country === '全部' || countries[board.country] === config.country) &&
    (config.category === '全部' || categories[board.category] === config.category) &&
    (config.chart === '全部' || charts[board.chart] === config.chart));
  const items = selected.map(board => {
    if (!countries[board.country] || !categories[board.category] || !charts[board.chart] || board.entries.length !== 10 || board.entries.some((entry, i) => entry.rank !== i + 1 || !entry.name)) throw new Error('榜单缺失名次，不能生成完整 Top 10。');
    const label = countries[board.country] + ' · ' + categories[board.category] + ' · ' + charts[board.chart];
    const sourceUrl = 'https://www.qimai.cn/rank/globalrank/date/' + snapshot.date + '/genre/' + (board.category === 'apps' ? '5000' : '6014') + '/device/iphone/area/0/brand/' + board.chart;
    return {
      title: label + ' TOP 10 · ' + snapshot.date,
      summary: 'iPhone｜榜单日期 ' + snapshot.date + '｜' + board.entries.map(entry => entry.rank + '. ' + entry.name).join('；'),
      // Country distinguishes two rows on the same global chart page.
      url: sourceUrl + '?country=' + board.country,
      author: '七麦数据 · App Store 榜单', publishedAt: snapshot.capturedAt,
      tags: [countries[board.country], categories[board.category], charts[board.chart], 'iPhone'], hotScore: 0
    };
  });
  await context.logger.info('读取 ' + items.length + ' 个榜单、' + items.length * 10 + ' 个名次；日期 ' + snapshot.date + '，采集时间 ' + snapshot.capturedAt);
  return items;
}
