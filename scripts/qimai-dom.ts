/** Runs in a rendered, logged-in page. Reads only the ranking table and selected filters. */
export function readQimaiPage() {
  const path = window.location.pathname.match(/^\/rank\/globalrank\/date\/(\d{4}-\d{2}-\d{2})\/genre\/(5000|6014)\/device\/iphone\/area\/0\/brand\/(free|grossing)\/?$/);
  if (!path) throw new Error('请选择 iPhone、全球、全部应用或全部游戏，以及免费或畅销榜。');
  const [date, genre, chart] = path.slice(1);
  const active = Array.from(document.querySelectorAll('a.active')).map(el => ({ type: el.getAttribute('data-type'), text: el.textContent?.trim() }));
  // Avoid captured helpers: Playwright serializes this function into the browser.
  const required = [['genre', genre === '5000' ? '全部应用' : '全部游戏'], ['brand', chart === 'free' ? '免费' : '畅销'], ['device','iPhone'], ['area','全球']];
  if (required.some(([type,text]) => !active.some(el => el.type === type && el.text === text))) throw new Error('筛选条件与当前地址不一致，请等待榜单加载完成。');
  const rows = Array.from(document.querySelectorAll('tr'));
  const header = rows.find(row => row.querySelector('td,th')?.textContent?.trim() === '国家/地区');
  if (!header || Array.from(header.querySelectorAll('td,th')).slice(1).map(el => el.textContent?.trim()).join(',') !== '#1,#2,#3,#4,#5,#6,#7,#8,#9,#10') throw new Error('榜单表头发生变化，停止采集。');
  const boards = ([['cn','中国'],['us','美国']] as const).map(([country,label]) => {
    const matching = rows.filter(row => row.querySelector('td')?.textContent?.trim() === label);
    if (matching.length !== 1) throw new Error(`没有唯一的${label}榜单，可能尚未登录或正在加载。`);
    const cells = Array.from(matching[0].querySelectorAll('td')).slice(1);
    if (cells.length !== 10) throw new Error(`${label}榜单不是完整的前 10 名。`);
    const entries = cells.map((cell, i) => {
      const link = cell.querySelector('a.global-icon');
      const appId = link?.getAttribute('data-appid') || '';
      const name = cell.querySelector('.name')?.textContent?.trim() || '';
      if (!/^\d{5,20}$/.test(appId) || !name || name === '暂无数据' || link?.getAttribute('href') !== `/app/rank/appid/${appId}/country/${country}`) throw new Error(`${label}第 ${i + 1} 名数据不完整。`);
      return { rank: i + 1, appId, name };
    });
    return { country, category: genre === '5000' ? 'apps' as const : 'games' as const, chart: chart as 'free'|'grossing', entries };
  });
  return { date, boards };
}
