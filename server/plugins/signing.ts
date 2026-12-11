import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Manifest } from '../../shared/types';
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
export const checksum = (manifest: Manifest, code: string) => createHash('sha256').update(canonical(manifest)).update('\n').update(code).digest('hex');
export function sign(hash: string) { return createHmac('sha256', process.env.PLUGIN_SIGNING_KEY || 'local-development-only-key').update(hash).digest('hex'); }
export function verifySignature(manifest: Manifest, code: string, hash: string, signature: string) {
  const actual = checksum(manifest, code);
  const expected = Buffer.from(sign(actual));
  const supplied = Buffer.from(signature);
  return actual === hash && expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
