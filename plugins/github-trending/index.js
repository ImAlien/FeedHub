export async function fetchFeed(config, context) {
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const query = 'created:>' + since + (config.language === 'all' ? '' : ' language:' + config.language);
  const data = await (await context.fetch('https://api.github.com/search/repositories?q=' + encodeURIComponent(query) + '&sort=stars&order=desc&per_page=' + config.limit)).json();
  return (data.items || []).map(repo => ({ title: repo.full_name, summary: repo.description || '探索这个公开开源项目。', url: repo.html_url,
    author: repo.owner.login, publishedAt: repo.created_at, tags: ['开源', repo.language || '开发'], hotScore: repo.stargazers_count }));
}
