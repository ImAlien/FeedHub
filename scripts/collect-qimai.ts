import { chromium } from '@playwright/test';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { qimaiSnapshotSchema, type QimaiBoard } from '../shared/qimai';
import { readQimaiPage } from './qimai-dom';

const directory = resolve('data/qimai');
const headless = process.argv.includes('--headless');
const browserArg = process.argv.find(arg => arg.startsWith('--browser='))?.split('=')[1] || 'chrome';
if (!['chrome','msedge','chromium'].includes(browserArg)) throw new Error('--browser 只支持 chrome、msedge、chromium');
await mkdir(directory, { recursive: true });
const context = await chromium.launchPersistentContext(resolve('data/qimai-browser'), {
  ...(browserArg === 'chromium' ? {} : { channel: browserArg }), headless,
  viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  acceptDownloads: false, chromiumSandbox: true,
});
try {
  const page = context.pages()[0] || await context.newPage();
  await page.goto('https://www.qimai.cn/rank/globalrank', { waitUntil: 'domcontentloaded' });
  console.log(headless ? '检查已保存的七麦登录状态…' : '请在专用浏览器中登录七麦。检测到榜单后会自动采集；最多等待 5 分钟。');
  await page.getByRole('cell', { name:'中国', exact:true }).waitFor({ state:'visible', timeout: headless ? 20000 : 300000 });
  // Freeze the date so a capture crossing midnight cannot mix two ranking dates.
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Shanghai' }).format(new Date());
  const boards: QimaiBoard[] = [];
  for (const genre of ['5000','6014']) for (const chart of ['free','grossing']) {
    const url = `https://www.qimai.cn/rank/globalrank/date/${date}/genre/${genre}/device/iphone/area/0/brand/${chart}`;
    const response = await page.goto(url, { waitUntil:'domcontentloaded' });
    if (response && !response.ok()) throw new Error(`页面返回 HTTP ${response.status()}，采集停止。`);
    await page.getByRole('cell', { name:'中国', exact:true }).waitFor({ state:'visible', timeout:30000 });
    await page.getByRole('cell', { name:'美国', exact:true }).waitFor({ state:'visible', timeout:30000 });
    const result = await page.evaluate(readQimaiPage);
    if (result.date !== date) throw new Error('榜单日期不一致，采集停止。');
    boards.push(...result.boards);
    console.log(`已读取 ${genre === '5000' ? '应用' : '游戏'}${chart === 'free' ? '免费榜' : '畅销榜'}：中美各 10 名。`);
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  const snapshot = qimaiSnapshotSchema.parse({ schemaVersion:1, source:'https://www.qimai.cn/rank/globalrank', date, device:'iphone', capturedAt:new Date().toISOString(), boards });
  const output = resolve(directory, 'latest.json');
  await writeFile(output + '.tmp', JSON.stringify(snapshot,null,2), { mode:0o600 });
  await rename(output + '.tmp', output);
  console.log(`已采集 8 榜 / 80 个名次：${output}\n在 FeedHub 的「七麦中美榜单」页面导入此文件。`);
} catch (error) {
  console.error('采集未完成，原 latest.json 未被覆盖。登录过期、验证码、权限不足或页面变化时，请打开浏览器处理后重试。');
  throw error;
} finally { await context.close(); }
