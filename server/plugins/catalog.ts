import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Manifest } from '../../shared/types';
import { manifestSchema } from '../../shared/manifest';

export const builtinIds = ['hacker-news', 'github-trending', 'sspai', 'rss-reader', 'zhihu-hot', 'hupu-hot', 'qimai-rank'];
export async function loadBuiltins() {
  return Promise.all(builtinIds.map(async id => ({
    manifest: manifestSchema.parse(JSON.parse(await readFile(resolve('plugins', id, 'manifest.json'), 'utf8'))) as Manifest,
    code: await readFile(resolve('plugins', id, 'index.js'), 'utf8'),
  })));
}
