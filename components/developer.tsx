'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, Code2, Download, FileArchive, FileCode2, FlaskConical, Play, Plus, Send, ShieldCheck, Terminal, Upload } from 'lucide-react';
import { strToU8, zipSync } from 'fflate';
import type { AppActions } from './feedhub';
import type { FeedItem, Manifest, PluginVersion } from '@/shared/types';
import { api, json, relativeTime } from '@/lib/api';
import { Empty, ErrorMessage, SourceIcon, Spinner } from './ui';

export const templateManifest: Manifest = { id: 'my-first-feed', name: '我的第一个信息源', version: '1.0.0', author: '独立开发者', description: '一个最小的 FeedHub 插件示例，返回一条用于验证运行时的测试内容。', entry: 'index.js', runtime: 'quickjs', permissions: { network: [] }, configSchema: { type: 'object', properties: { title: { type: 'string', title: '内容标题', default: '你好，FeedHub！这是一条插件测试内容。' } } }, schedule: { intervalMinutes: 30, cacheTtlSeconds: 300 }, outputMapping: { title: 'title', summary: 'summary', url: 'url' }, icon: 'F', license: 'MIT', category: '开发', homepage: 'https://example.com' };
export const templateCode = `// 插件只能通过 context 访问平台提供的能力。
// 需要网络时，先在 manifest.permissions.network 声明域名。
export async function fetchFeed(config, context) {
  context.logger.info('开始运行我的第一个插件');

  return [{
    title: config.title,
    summary: '这是一条插件测试内容。接入真实数据时，请使用已获准的公开 API 或 RSS。',
    url: 'https://example.com',
    author: '独立开发者',
    publishedAt: new Date().toISOString(),
    tags: ['开发'],
    hotScore: 0
  }];
}`;
const labels: Record<string, string> = { draft: '草稿', pending: '待审核', approved: '已发布', rejected: '未通过' };

export function Developer({ actions }: { actions: AppActions }) {
  const [manifest, setManifest] = useState(JSON.stringify(templateManifest, null, 2)); const [code, setCode] = useState(templateCode); const [tab, setTab] = useState('manifest');
  const [versions, setVersions] = useState<PluginVersion[]>([]); const [selected, setSelected] = useState<PluginVersion | null>(null);
  const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [result, setResult] = useState<{ ok: boolean; error?: string; items: FeedItem[]; logs: { level: string; message: string }[] } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => { if (!actions.user) return; const data = await api<{ versions: PluginVersion[] }>('/developer/plugins'); setVersions(data.versions.reverse()); }, [actions.user]);
  useEffect(() => { load().catch(e => setError(e.message)); }, [load]);
  const select = (version: PluginVersion) => { setSelected(version); setManifest(JSON.stringify(version.manifest, null, 2)); setCode(version.code); setError(''); setResult(null); };
  const save = async () => {
    if (!actions.user) return actions.login();
    setBusy('save'); setError('');
    try { const data = await api<{ version: PluginVersion }>('/developer/plugins', { method: 'POST', body: json({ manifest: JSON.parse(manifest), code }) }); setSelected(data.version); await load(); actions.notify('插件草稿已保存，可开始隔离试运行'); }
    catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const test = async () => {
    if (!selected) return; setBusy('test'); setResult(null); setError('');
    try { const data = await api<NonNullable<typeof result>>(`/developer/versions/${encodeURIComponent(selected.id)}/test`, { method: 'POST', body: json({ config: {} }) }); setResult(data); }
    catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const submit = async () => {
    if (!selected) return; setBusy('submit'); setError('');
    try { const data = await api<{ version: PluginVersion }>(`/developer/versions/${encodeURIComponent(selected.id)}/submit`, { method: 'POST' }); setSelected(data.version); await load(); actions.notify('已提交审核，通过后会发布到插件市场'); }
    catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const download = () => {
    const zip = zipSync({ 'manifest.json': strToU8(JSON.stringify(templateManifest, null, 2)), 'index.js': strToU8(templateCode) });
    const url = URL.createObjectURL(new Blob([new Uint8Array(zip)], { type: 'application/zip' })); const link = document.createElement('a'); link.href = url; link.download = 'feedhub-plugin-template.zip'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const dirty = selected && (manifest !== JSON.stringify(selected.manifest, null, 2) || code !== selected.code);
  return <div className="developer-page"><div className="page-heading"><div><div className="eyebrow">BUILD SOMETHING WORTH READING</div><h1>把你的发现，连接给更多人。</h1><p>一份声明，一个取数函数。让你喜欢的信息源触手可及。</p></div><button className="button" onClick={download}><Download size={16}/>下载插件模板</button></div>
    <div className="developer-steps">{[{ n:'01', icon:FileCode2, title:'定义你的信息源', text:'编写 Manifest 与取数逻辑' },{ n:'02', icon:FlaskConical, title:'在隔离环境中测试', text:'检查输出格式与运行日志' },{ n:'03', icon:ShieldCheck, title:'审核后分享给大家', text:'公开透明的权限与版本管理' }].map(({ n, icon:Icon, title, text }, i) => <div key={n}><span className="step-number">{n}</span><Icon size={21}/><section><h3>{title}</h3><p>{text}</p></section>{i < 2 && <ArrowRight size={15}/>}</div>)}</div>
    {!actions.user ? <Empty title="登录后开始创建" description="你的插件草稿、版本与审核记录将保存在账户中。" action={<button className="button primary" onClick={actions.login}>登录 / 注册</button>}/> : <div className="developer-layout"><section className="editor-panel panel"><div className="editor-header"><div><Code2 size={18}/><h2>{selected ? `${selected.manifest.name} · v${selected.manifest.version}` : '创建新插件'}</h2>{selected && <span className={`pill ${selected.status === 'pending' ? 'amber' : ''}`}>{labels[selected.status]}</span>}</div><button className="text-button" onClick={() => { setSelected(null); setManifest(JSON.stringify({ ...templateManifest, id: `my-feed-${Date.now().toString(36)}` }, null, 2)); setCode(templateCode); setResult(null); setError(''); }}><Plus size={15}/>新建</button></div>
      <div className="editor-tabs"><button className={tab === 'manifest' ? 'active' : ''} onClick={() => setTab('manifest')}><FileCode2 size={14}/>manifest.json</button><button className={tab === 'code' ? 'active' : ''} onClick={() => setTab('code')}><Code2 size={14}/>index.js</button><button className="upload-tab" onClick={() => fileInput.current?.click()} disabled={!!busy}><Upload size={14}/>上传 ZIP</button><input ref={fileInput} hidden type="file" accept=".zip,application/zip" aria-label="上传插件 ZIP" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; setBusy('upload'); setError(''); try { const form = new FormData(); form.append('file', file); const data = await api<{ version: PluginVersion }>('/developer/upload', { method: 'POST', body: form }); select(data.version); await load(); actions.notify('插件包已上传并保存为草稿'); } catch (e) { setError((e as Error).message); } finally { setBusy(''); e.target.value = ''; } }}/></div>
      <div className="code-editor"><div className="line-numbers" aria-hidden="true">{(tab === 'manifest' ? manifest : code).split('\n').map((_, i) => <div key={i}>{i + 1}</div>)}</div><textarea spellCheck={false} aria-label={tab === 'manifest' ? 'Manifest 编辑器' : '插件代码编辑器'} value={tab === 'manifest' ? manifest : code} onChange={e => { if (tab === 'manifest') setManifest(e.target.value); else setCode(e.target.value); }} onKeyDown={e => { if (e.key === 'Tab') { e.preventDefault(); const target = e.currentTarget; const value = target.value; const start = target.selectionStart; const next = value.slice(0, start) + '  ' + value.slice(target.selectionEnd); if (tab === 'manifest') setManifest(next); else setCode(next); requestAnimationFrame(() => { target.selectionStart = target.selectionEnd = start + 2; }); } }}/></div>
      <div className="editor-status"><span><i/>JavaScript · QuickJS 隔离运行时</span><span>UTF-8</span></div><div className="editor-controls"><ErrorMessage message={error}/>{dirty && <p className="muted">已修改内容。请增加 Manifest 版本号并保存为新版本，再运行或提交。</p>}<div className="row"><button className="button" disabled={!!busy || (!!selected && !dirty)} onClick={save}>{busy === 'save' ? <Spinner/> : <Check size={15}/ >}{selected ? '保存新版本' : '保存草稿'}</button><button className="button" disabled={!!busy || !selected || !!dirty} onClick={test}>{busy === 'test' ? <Spinner/> : <Play size={15}/>}试运行</button><button className="button primary" disabled={!!busy || !selected || !!dirty || !['draft','rejected'].includes(selected.status)} onClick={submit}>{busy === 'submit' ? <Spinner/> : <Send size={15}/>}提交审核</button></div></div>
      <div className="test-console"><h3><Terminal size={16}/>运行结果{result && <span className={`pill ${result.ok ? '' : 'amber'}`}>{result.ok ? '测试通过' : '运行失败'}</span>}</h3>{busy === 'test' ? <p><Spinner/>隔离运行中，最长约 20 秒…</p> : result ? <><p>{result.ok ? `返回 ${result.items.length} 条标准化内容` : result.error}</p>{result.logs.map((log, i) => <pre key={i}>[{log.level}] {log.message}</pre>)}{result.items.length > 0 && <pre className="result-json">{JSON.stringify(result.items.slice(0, 3), null, 2)}</pre>}</> : <p className="console-placeholder">保存草稿后点击“试运行”，这里会显示标准化结果和日志。</p>}</div>
    </section><aside className="developer-aside"><section className="panel"><div className="section-title"><h2>我的插件版本</h2><span>{versions.length}</span></div>{versions.length ? <div className="version-list">{versions.map(version => <button key={version.id} className={version.id === selected?.id ? 'selected' : ''} onClick={() => select(version)}><SourceIcon id={version.pluginId} icon={version.manifest.icon}/><div><b>{version.manifest.name}</b><span>v{version.manifest.version} · {labels[version.status]}</span></div></button>)}</div> : <p className="muted">你的第一个信息源，就从左侧的模板开始。</p>}</section>
      <section className="panel sdk-guide"><h3><BookOpen size={17}/>开发小贴士</h3><p>插件只负责取数与标准化，界面由平台统一渲染。</p><dl><dt>context.fetch(url)</dt><dd>声明域名内的 HTTPS GET，自动检查 robots、响应大小与频率。</dd><dt>context.parseFeed(xml)</dt><dd>将 RSS / Atom 转成标准条目。</dd><dt>context.logger.info(msg)</dt><dd>输出可查看的运行日志。</dd><dt>context.cache.get / set</dt><dd>按版本和配置隔离的限额缓存。</dd></dl><div className="notice"><ShieldCheck size={17}/><span>不注入前端代码，不访问宿主文件或秘密。只接入公开且获准的数据源。</span></div><small>ZIP 根目录：manifest.json、index.js，可选 README.md。最大 256 KB。</small></section>{selected?.reviewNote && <div className="panel review-note"><h3>审核意见</h3><p>{selected.reviewNote}</p><small>{relativeTime(selected.createdAt)}</small></div>}</aside></div>}
  </div>;
}
