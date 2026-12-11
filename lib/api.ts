export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, { ...options, credentials: 'same-origin', headers: { ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(data.error || '网络连接失败，请稍后重试', response.status);
  return data as T;
}
export const json = (data: unknown) => JSON.stringify(data);
export function relativeTime(input: string | null) {
  if (!input) return '尚未同步';
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(input).getTime()) / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)} 天前`;
  return new Date(input).toLocaleDateString('zh-CN');
}
export const compactNumber = (number: number) => number >= 1000 ? `${(number / 1000).toFixed(1)}k` : String(number);
