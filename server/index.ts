import 'dotenv/config';
import { createStore } from './store';
import { buildApp } from './app';

if (process.env.NODE_ENV === 'production') {
  if (!process.env.PLUGIN_SIGNING_KEY || process.env.PLUGIN_SIGNING_KEY.length < 32) throw new Error('生产环境必须设置至少 32 字符的 PLUGIN_SIGNING_KEY');
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12) throw new Error('生产环境必须设置至少 12 字符的 ADMIN_PASSWORD');
  if (process.env.SEED_DEMO === 'true') throw new Error('生产环境不能启用演示账号');
}
const store = await createStore();
const app = await buildApp(store);
await app.listen({ port: Number(process.env.PORT) || 4000, host: process.env.HOST || '127.0.0.1' });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void app.close().then(() => process.exit(0)); });
