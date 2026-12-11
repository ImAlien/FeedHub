import https from 'node:https';
import { lookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import robotsParser from 'robots-parser';

const AGENT = 'FeedHubBot/0.1';
const MAX_BYTES = 2 * 1024 * 1024;
const robotsCache = new Map<string, { text: string; expires: number }>();
const rateWindows = new Map<string, { start: number; count: number; last: number }>();
export function isPublicAddress(address: string): boolean {
  try {
    const parsed = ipaddr.process(address);
    return parsed.range() === 'unicast';
  } catch { return false; }
}
export function checkUrl(input: string, allowed: string[], blocked: string[] = []) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('仅允许无凭据的 HTTPS 请求');
  if (!allowed.includes(url.hostname)) throw new Error(`域名未授权：${url.hostname}`);
  if (blocked.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) throw new Error('该来源已被平台禁止访问');
  if (ipaddr.isValid(url.hostname.replace(/^\[|\]$/g, ''))) throw new Error('不允许 IP 地址');
  return url;
}

function limit(host: string, crawlDelay = 0) {
  const now = Date.now();
  const current = rateWindows.get(host) || { start: now, count: 0, last: 0 };
  if (now - current.start >= 60000) { current.start = now; current.count = 0; }
  if (current.count >= 60 || (crawlDelay && now - current.last < crawlDelay * 1000)) throw new Error('来源频率限制，请稍后重试');
  current.count++; current.last = now; rateWindows.set(host, current);
}

async function request(url: URL, signal: AbortSignal): Promise<{ status: number; body: string; location?: string }> {
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(row => !isPublicAddress(row.address))) throw new Error('禁止访问私有、保留或本地网络');
  const pinned = addresses[0];
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'GET', signal, timeout: 8000,
      headers: { 'User-Agent': AGENT, Accept: 'application/json, application/rss+xml, application/atom+xml, text/xml, text/plain;q=0.8', 'Accept-Encoding': 'identity' },
      // Pin the validated address: the request never performs a second DNS lookup.
      lookup: (_host, _options, callback) => callback(null, [{ address: pinned.address, family: pinned.family }]),
    }, res => {
      let size = 0;
      const chunks: Buffer[] = [];
      if (Number(res.headers['content-length']) > MAX_BYTES) { res.destroy(new Error('响应超过 2 MB')); return; }
      res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_BYTES) res.destroy(new Error('响应超过 2 MB')); else chunks.push(chunk); });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode || 500, body: Buffer.concat(chunks).toString('utf8'), location: res.headers.location }));
    });
    req.on('timeout', () => req.destroy(new Error('网络请求超时')));
    req.on('error', reject);
    req.end();
  });
}

export async function safeFetch(input: string, allowed: string[], blocked: string[], signal: AbortSignal, redirects = 0): Promise<{ status: number; body: string }> {
  if (redirects > 3) throw new Error('重定向次数过多');
  const url = checkUrl(input, allowed, blocked);
  let robots = robotsCache.get(url.origin);
  if (!robots || robots.expires <= Date.now()) {
    limit(url.hostname);
    const response = await request(new URL('/robots.txt', url), signal);
    if (response.status !== 404 && response.status !== 410 && response.status !== 200) throw new Error(`无法确认 robots.txt 许可（HTTP ${response.status}）`);
    robots = { text: response.status === 200 ? response.body : '', expires: Date.now() + 3600000 };
    robotsCache.set(url.origin, robots);
  }
  const rules = robotsParser(`${url.origin}/robots.txt`, robots.text);
  if (rules.isAllowed(url.href, AGENT) === false) throw new Error('robots.txt 不允许抓取此路径');
  limit(url.hostname, rules.getCrawlDelay(AGENT) || 0);
  const result = await request(url, signal);
  if ([301, 302, 303, 307, 308].includes(result.status) && result.location) return safeFetch(new URL(result.location, url).href, allowed, blocked, signal, redirects + 1);
  if (result.status < 200 || result.status >= 300) throw new Error(`来源返回 HTTP ${result.status}；不会绕过访问限制`);
  return { status: result.status, body: result.body };
}
