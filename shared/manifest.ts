import { z } from 'zod';
import type { Manifest, PluginConfig } from './types';

const domain = z.string().max(253).regex(/^(?!.*\.\.)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/);
const field = z.object({
  type: z.enum(['string', 'number', 'boolean']), title: z.string().min(1).max(80),
  description: z.string().max(300).optional(), default: z.union([z.string().max(2000), z.number(), z.boolean()]).optional(),
  enum: z.array(z.string().max(100)).max(30).optional(), minimum: z.number().optional(), maximum: z.number().optional(), format: z.literal('uri').optional(),
}).strict();
export const manifestSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{2,59}$/), name: z.string().min(2).max(60),
  version: z.string().regex(/^\d+\.\d+\.\d+$/), author: z.string().min(1).max(80),
  description: z.string().min(10).max(1000), entry: z.literal('index.js'), runtime: z.literal('quickjs'),
  permissions: z.object({ network: z.array(domain).max(10), input: z.boolean().optional() }).strict(),
  configSchema: z.object({ type: z.literal('object'), properties: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/), field), required: z.array(z.string()).optional() }).strict(),
  schedule: z.object({ intervalMinutes: z.number().int().min(5).max(10080), cacheTtlSeconds: z.number().int().min(60).max(86400) }).strict(),
  outputMapping: z.record(z.string().max(40), z.string().regex(/^[a-zA-Z][\w.]{0,100}$/)),
  icon: z.string().min(1).max(4), license: z.string().min(1).max(40), category: z.string().min(1).max(30),
  homepage: z.url().startsWith('https://').optional(),
}).strict().superRefine((value, ctx) => {
  if (Object.keys(value.configSchema.properties).length > 20) ctx.addIssue({ code: 'custom', message: '配置最多 20 个字段' });
  for (const key of value.configSchema.required || []) if (!Object.hasOwn(value.configSchema.properties, key)) ctx.addIssue({ code: 'custom', message: `required 字段不存在: ${key}` });
  for (const [key, item] of Object.entries(value.configSchema.properties)) {
    if (['constructor', 'prototype', '__proto__'].includes(key)) ctx.addIssue({ code: 'custom', message: '保留字段名' });
    if (item.minimum !== undefined && item.maximum !== undefined && item.minimum > item.maximum) ctx.addIssue({ code: 'custom', message: `${key} 的最小值超过最大值` });
    if (item.default !== undefined && typeof item.default !== item.type) ctx.addIssue({ code: 'custom', message: `${key} 默认值类型错误` });
  }
});

export function validateConfig(manifest: Manifest, input: unknown): PluginConfig {
  const data = z.record(z.string(), z.union([z.string().max(2000), z.number().finite(), z.boolean()])).parse(input);
  const output: PluginConfig = {};
  for (const key of Object.keys(data)) if (!Object.hasOwn(manifest.configSchema.properties, key)) throw new Error(`未知配置字段：${key}`);
  for (const [key, rule] of Object.entries(manifest.configSchema.properties)) {
    const value = data[key] ?? rule.default;
    if (value === undefined) {
      if (manifest.configSchema.required?.includes(key)) throw new Error(`${rule.title}不能为空`);
      continue;
    }
    if (typeof value !== rule.type) throw new Error(`${rule.title}类型不正确`);
    if (rule.enum && !rule.enum.includes(String(value))) throw new Error(`${rule.title}不在可选范围内`);
    if (typeof value === 'number' && (!Number.isFinite(value) || !Number.isInteger(value) || value < (rule.minimum ?? -Infinity) || value > (rule.maximum ?? Infinity))) throw new Error(`${rule.title}超出允许范围或不是整数`);
    if (rule.format === 'uri') {
      const url = new URL(String(value));
      if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !manifest.permissions.network.includes(url.hostname)) throw new Error(`${rule.title}必须使用已声明域名的 HTTPS 地址`);
    }
    output[key] = value;
  }
  return output;
}
