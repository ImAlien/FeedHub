import { createHash } from 'node:crypto';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { FeedItem, Manifest } from '../../shared/types';
import { isIP } from 'node:net';
import { isPublicAddress } from './network';

export function plainText(input: unknown, max = 1200) {
  return String(input ?? '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim().slice(0, max);
}
export function canonicalUrl(input: unknown) {
  const url = new URL(String(input));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('内容链接必须为公开 HTTP(S) 地址');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (hostname === 'localhost' || /\.(localhost|local|internal)$/.test(hostname) || (!hostname.includes('.') && !isIP(hostname)) || (isIP(hostname) && !isPublicAddress(hostname))) throw new Error('不允许本地或私有网络内容链接');
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.href;
}
function pathValue(value: Record<string, unknown>, path: string) {
  return path.split('.').reduce<unknown>((current, key) => {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) return undefined;
    return current !== null && typeof current === 'object' && Object.hasOwn(current, key) ? (current as Record<string, unknown>)[key] : undefined;
  }, value);
}
export function normalizeItems(input: unknown, manifest: Manifest): FeedItem[] {
  if (!Array.isArray(input) || input.length > 100) throw new Error('插件必须返回最多 100 条内容的数组');
  const items = new Map<string, FeedItem>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const get = (key: string) => pathValue(raw, manifest.outputMapping[key] || key);
    try {
      const title = plainText(get('title'), 240);
      if (!title) continue;
      const url = canonicalUrl(get('url'));
      const id = createHash('sha256').update(`${manifest.id}:${url}`).digest('hex').slice(0, 32);
      const candidate = new Date(String(get('publishedAt') || new Date().toISOString()));
      const date = Number.isFinite(candidate.getTime()) && candidate.getTime() < Date.now() + 86400000 ? candidate : new Date();
      let coverUrl: string | undefined;
      try { if (get('coverUrl')) coverUrl = canonicalUrl(get('coverUrl')); } catch { /* Invalid optional covers are discarded. */ }
      items.set(id, { id, sourcePluginId: manifest.id, sourceName: manifest.name, title, summary: plainText(get('summary')), url, coverUrl,
        author: plainText(get('author') || manifest.name, 100), publishedAt: date.toISOString(),
        tags: Array.isArray(get('tags')) ? [...new Set((get('tags') as unknown[]).slice(0, 6).map(tag => plainText(tag, 30)).filter(Boolean))] : [manifest.category],
        hotScore: Math.max(0, Math.min(Number(get('hotScore')) || 0, 1e12)), raw: {}, demo: false, createdAt: new Date().toISOString() });
    } catch { /* One malformed item does not discard otherwise valid content. */ }
  }
  if (input.length && !items.size) throw new Error('插件输出没有有效的标题和来源链接');
  return [...items.values()];
}
export function parseFeed(xml: string) {
  if (xml.length > 2 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('不支持 DTD、实体或超过限制的 XML');
  if (XMLValidator.validate(xml) !== true) throw new Error('RSS / Atom 格式无效');
  const data = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: false }).parse(xml);
  const rows = data.rss?.channel?.item ?? data.feed?.entry ?? data['rdf:RDF']?.item ?? [];
  return (Array.isArray(rows) ? rows : [rows]).slice(0, 100).map((row: Record<string, unknown>) => {
    const links = Array.isArray(row.link) ? row.link : [row.link];
    const link = links.find(link => typeof link === 'object' && link?.['@_rel'] === 'alternate') || links[0];
    const author = row.author as Record<string, unknown> | string | undefined;
    const text = (value: unknown) => value && typeof value === 'object' ? (value as Record<string, unknown>)['#text'] || '' : value;
    const media = row['media:thumbnail'] as Record<string, unknown> | undefined;
    const enclosure = row.enclosure as Record<string, unknown> | undefined;
    const coverUrl = media?.['@_url'] || (String(enclosure?.['@_type'] || '').startsWith('image/') ? enclosure?.['@_url'] : undefined);
    return { title: text(row.title),
      url: typeof link === 'object' ? link?.['@_href'] || link?.['#text'] : link,
      summary: plainText(text(row.description || row.summary || row['content:encoded'] || row.content || '')),
      coverUrl,
      author: typeof author === 'object' ? author.name : author || row['dc:creator'],
      publishedAt: row.pubDate || row.published || row.updated, tags: ['阅读'], hotScore: 0 };
  });
}
