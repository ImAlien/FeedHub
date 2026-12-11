import { z } from 'zod';

export const QIMAI_ID = 'qimai-rank';
export const countryNames = { cn: '中国', us: '美国' } as const;
export const categoryNames = { apps: '应用', games: '游戏' } as const;
export const chartNames = { free: '免费榜', grossing: '畅销榜' } as const;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, '榜单日期无效');
const entry = z.object({
  rank: z.number().int().min(1).max(10), appId: z.string().regex(/^\d{5,20}$/),
  name: z.string().trim().min(1).max(200).refine(value => value !== '暂无数据', '榜单含缺失条目'),
}).strict();
export const qimaiBoardSchema = z.object({
  country: z.enum(['cn', 'us']), category: z.enum(['apps', 'games']), chart: z.enum(['free', 'grossing']),
  entries: z.array(entry).length(10),
}).strict().superRefine((board, ctx) => {
  if (new Set(board.entries.map(row => row.appId)).size !== 10 || board.entries.some((row, i) => row.rank !== i + 1)) {
    ctx.addIssue({ code: 'custom', message: '每榜必须包含不重复的应用，名次按 1–10 排列' });
  }
});
export const qimaiSnapshotSchema = z.object({
  schemaVersion: z.literal(1), source: z.literal('https://www.qimai.cn/rank/globalrank'),
  date, device: z.literal('iphone'), capturedAt: z.iso.datetime({ offset: true }),
  boards: z.array(qimaiBoardSchema).length(8),
}).strict().superRefine((snapshot, ctx) => {
  if (new Set(snapshot.boards.map(row => `${row.country}:${row.category}:${row.chart}`)).size !== 8) {
    ctx.addIssue({ code: 'custom', message: '必须完整包含中国、美国的应用/游戏免费榜与畅销榜，共 8 榜' });
  }
  const captured = new Date(snapshot.capturedAt).getTime();
  if (captured > Date.now() + 5 * 60000 || new Date(snapshot.date + 'T00:00:00+08:00').getTime() > captured) {
    ctx.addIssue({ code: 'custom', message: '采集时间或榜单日期不能晚于实际时间' });
  }
});
export type QimaiSnapshot = z.infer<typeof qimaiSnapshotSchema>;
export type QimaiBoard = z.infer<typeof qimaiBoardSchema>;
export function qimaiSourceUrl(snapshot: Pick<QimaiSnapshot, 'date' | 'device'>, board: QimaiBoard) {
  return `https://www.qimai.cn/rank/globalrank/date/${snapshot.date}/genre/${board.category === 'apps' ? '5000' : '6014'}/device/${snapshot.device}/area/0/brand/${board.chart}`;
}
