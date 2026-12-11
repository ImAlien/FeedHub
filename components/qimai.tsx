'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Download, ExternalLink, Upload, CheckCircle2, Clock3 } from 'lucide-react';
import { api, json } from '@/lib/api';
import { qimaiSnapshotSchema, qimaiSourceUrl, countryNames, categoryNames, chartNames, type QimaiSnapshot } from '@/shared/qimai';
import type { AppActions } from './feedhub';
import { ErrorMessage, Skeleton, Spinner } from './ui';

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function QimaiRanks({ actions, revision }: { actions: AppActions; revision: number }) {
  const [snapshot, setSnapshot] = useState<QimaiSnapshot | null>(null);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [draft, setDraft] = useState(''); const [paste, setPaste] = useState(false);
  const [country, setCountry] = useState('all'); const [category, setCategory] = useState('all'); const [chart, setChart] = useState('all');
  useEffect(() => {
    let active = true;
    if (!actions.user) { setSnapshot(null); setLoading(false); return; }
    api<{ snapshot: QimaiSnapshot | null }>('/sources/qimai').then(result => { if (active) { setSnapshot(result.snapshot); setError(''); } }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision, actions.user]);
  const importData = async () => {
    if (!actions.user) return actions.login();
    setBusy(true); setError('');
    try {
      const parsed = qimaiSnapshotSchema.parse(JSON.parse(draft));
      const result = await api<{ snapshot: QimaiSnapshot }>('/sources/qimai/import', { method: 'POST', body: json(parsed) });
      setSnapshot(result.snapshot); setDraft(''); setPaste(false); await actions.reload(); actions.notify('已导入 8 个榜单，共 80 个名次');
    } catch (e) { setError(e instanceof SyntaxError ? 'JSON 格式不正确，请选择采集脚本生成的文件。' : (e as Error).message); }
    finally { setBusy(false); }
  };
  const visible = snapshot?.boards.filter(board => (country === 'all' || board.country === country) && (category === 'all' || board.category === category) && (chart === 'all' || board.chart === chart)) || [];
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const stale = snapshot && (snapshot.date < today || Date.now() - new Date(snapshot.capturedAt).getTime() > 86400000);
  const exportCsv = () => {
    if (!snapshot) return;
    const cell = (value: string | number) => '"' + String(value).replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""') + '"';
    const rows: (string | number)[][] = [['榜单日期','采集时间','国家','类别','榜单','设备','名次','应用','App ID','七麦链接']];
    for (const board of visible) for (const entry of board.entries) rows.push([snapshot.date,snapshot.capturedAt,countryNames[board.country],categoryNames[board.category],chartNames[board.chart],'iPhone',entry.rank,entry.name,entry.appId,`https://www.qimai.cn/app/rank/appid/${entry.appId}/country/${board.country}`]);
    download(`qimai-${snapshot.date}.csv`, '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
  };
  return <section className="qimai-section" aria-label="七麦中美榜单">
    <div className="qimai-intro"><div><span className="eyebrow">APP STORE · CHINA & UNITED STATES</span><h2>中美榜单，一眼看清。</h2><p>iPhone · 应用与游戏独立排名 · 每榜前 10</p></div><a className="button small" href="https://www.qimai.cn/rank/globalrank" target="_blank" rel="noopener noreferrer">七麦原榜<ExternalLink size={14}/></a></div>
    <details className="panel qimai-import" open={!snapshot || undefined}><summary><Upload size={16}/>采集与导入榜单<span>浏览器登录后采集</span></summary><div className="qimai-import-body"><p>在项目目录运行 <code>npm run qimai:collect</code>，在弹出的专用浏览器中登录七麦。采集完成后，选择 <code>data/qimai/latest.json</code> 并导入。</p><p className="muted">当前浏览器的登录不会自动传给采集脚本。专用浏览器会在本机保留登录状态；榜单文件仅包含排名，不含 Cookie 或密码。FeedHub 的定时同步只处理最近导入的数据。</p><div className="qimai-import-actions"><label className="button"><Upload size={15}/>选择 JSON 文件<input aria-label="选择七麦榜单 JSON 文件" type="file" accept=".json,application/json" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; if (file.size > 128 * 1024) { setError('文件不能超过 128 KB'); return; } setDraft(await file.text()); setError(''); }}/></label><button className="text-button" onClick={() => setPaste(value => !value)}>{paste ? '收起文本框' : '粘贴 JSON'}</button><button className="button primary" onClick={importData} disabled={busy || !draft.trim()}>{busy ? <Spinner size={15}/> : <CheckCircle2 size={15}/>}校验并导入</button>{draft && <small>已读取，等待导入</small>}</div>{paste && <textarea aria-label="七麦榜单 JSON" className="qimai-json" value={draft} maxLength={131072} onChange={e => setDraft(e.target.value)} placeholder="粘贴完整的榜单 JSON"/>}</div></details>
    <ErrorMessage message={error}/>
    {loading ? <Skeleton count={2}/> : snapshot ? <>
      <div className="qimai-snapshot"><span><Clock3 size={15}/>榜单日期 <b>{snapshot.date}</b></span><span>采集于 {new Date(snapshot.capturedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}（北京时间）</span><span className={`pill ${stale ? 'amber' : ''}`}>{stale ? '历史快照' : '今日快照'}</span></div>
      {stale && <div className="notice amber">当前保留的是已标注日期的快照。重新运行采集脚本并导入，可更新榜单。</div>}
      <div className="qimai-toolbar"><div className="qimai-filters"><label>国家<select aria-label="筛选国家" value={country} onChange={e => setCountry(e.target.value)}><option value="all">中美两国</option>{Object.entries(countryNames).map(([key,value]) => <option value={key} key={key}>{value}</option>)}</select></label><label>类别<select aria-label="筛选类别" value={category} onChange={e => setCategory(e.target.value)}><option value="all">应用与游戏</option>{Object.entries(categoryNames).map(([key,value]) => <option value={key} key={key}>{value}</option>)}</select></label><label>榜单<select aria-label="筛选榜单" value={chart} onChange={e => setChart(e.target.value)}><option value="all">免费与畅销</option>{Object.entries(chartNames).map(([key,value]) => <option value={key} key={key}>{value}</option>)}</select></label></div><div className="row"><button className="button small" onClick={exportCsv}><Download size={14}/>导出 CSV</button><button className="text-button" onClick={() => download(`qimai-${snapshot.date}.json`,JSON.stringify(snapshot,null,2),'application/json')}>JSON</button></div></div>
      <div className="qimai-totals"><b>{visible.length} 个榜单</b><span>{visible.length * 10} 个名次</span><span>{new Set(visible.flatMap(board => board.entries.map(entry => entry.appId))).size} 款去重产品</span></div>
      <div className="qimai-grid">{[...visible].sort((a,b) => a.country.localeCompare(b.country) || a.category.localeCompare(b.category) || a.chart.localeCompare(b.chart)).map(board => <article className="qimai-board panel" key={`${board.country}-${board.category}-${board.chart}`}><header><div><span className="qimai-country">{board.country.toUpperCase()}</span><h3>{countryNames[board.country]} · {categoryNames[board.category]}</h3></div><span className={`pill ${board.chart === 'grossing' ? 'amber' : 'blue'}`}>{chartNames[board.chart]}</span></header><ol>{board.entries.map(entry => <li key={entry.appId}><span className={`qimai-rank ${entry.rank <= 3 ? 'top' : ''}`}>{String(entry.rank).padStart(2,'0')}</span><a href={`https://www.qimai.cn/app/rank/appid/${entry.appId}/country/${board.country}`} target="_blank" rel="noopener noreferrer"><b>{entry.name}</b><small>App ID {entry.appId}</small></a><ExternalLink size={13}/></li>)}</ol><footer><span>TOP 10 · iPhone</span><a href={qimaiSourceUrl(snapshot,board)} target="_blank" rel="noopener noreferrer">查看原榜<ExternalLink size={12}/></a></footer></article>)}</div>
    </> : !loading && <div className="panel qimai-empty"><h3>准备好你的第一份中美榜单</h3><p>导入后将显示 8 个独立榜单，每榜保留原始前 10 名，并生成信息流摘要。</p><Link href="/plugins/qimai-rank" className="text-button">查看插件说明 →</Link></div>}
  </section>;
}
