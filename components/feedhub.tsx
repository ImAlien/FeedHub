'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, Bell, BookOpen, Bookmark, Check, ChevronDown, ChevronRight, Clock3, Code2, Compass, ExternalLink, Flame, Grid2X2, Heart, History, LayoutList, LogOut, Menu, Moon, Plus, Puzzle, RefreshCw, Search, Settings2, Share2, ShieldCheck, Sparkles, Sun, TrendingUp, X } from 'lucide-react';
import { api, compactNumber, json, relativeTime } from '@/lib/api';
import type { ItemView, PluginView, PublicUser, Notification, FetchJob } from '@/shared/types';
import { Empty, ErrorMessage, Logo, Modal, SafeCover, Skeleton, SourceIcon, Spinner } from './ui';
import { Marketplace, PluginDetail, Subscriptions, ConfigModal } from './plugins';
import { Developer } from './developer';
import { Admin } from './admin';
import { QimaiRanks } from './qimai';
import '@/app/qimai.css';

export interface AppActions { notify: (message: string) => void; reload: () => Promise<void>; login: () => void; user: PublicUser | null }
interface Stats { subscriptions: number; enabled: number; saved: number; read: number; items: number; successRate: number | null; recentSources: { pluginId: string; lastFetchedAt: string | null; lastError: string | null; enabled: boolean }[] }
const sections = [{ href: '/', label: '我的信息流', icon: LayoutList }, { href: '/marketplace', label: '发现插件', icon: Compass }, { href: '/saved', label: '我的收藏', icon: Bookmark }, { href: '/history', label: '阅读历史', icon: History }];
const titles: Record<string, string> = { '/': '我的信息流', '/marketplace': '插件市场', '/saved': '我的收藏', '/history': '阅读历史', '/subscriptions': '我的订阅', '/developer': '开发者中心', '/admin': '管理后台' };

export function FeedHub() {
  const path = usePathname(); const router = useRouter(); const params = useSearchParams();
  const [user, setUser] = useState<PublicUser | null>(null); const [demo, setDemo] = useState(false);
  const [plugins, setPlugins] = useState<PluginView[]>([]); const [stats, setStats] = useState<Stats | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]); const [modal, setModal] = useState<'login' | 'notifications' | 'about' | null>(null);
  const [config, setConfig] = useState<PluginView | null>(null); const [q, setQ] = useState(''); const [query, setQuery] = useState('');
  const [toast, setToast] = useState(''); const [dark, setDark] = useState(false); const [mobile, setMobile] = useState(false); const [ready, setReady] = useState(false); const [bootError, setBootError] = useState('');
  const [refreshing, setRefreshing] = useState(false); const [revision, setRevision] = useState(0);
  const search = useRef<HTMLInputElement>(null); const mounted = useRef(true);
  const notify = useCallback((message: string) => setToast(message), []);
  const reload = useCallback(async () => {
    const [profile, catalog] = await Promise.all([api<{ user: PublicUser | null; demo: boolean }>('/me'), api<{ plugins: PluginView[] }>('/plugins')]);
    if (!mounted.current) return;
    setUser(profile.user); setDemo(profile.demo); setPlugins(catalog.plugins);
    if (profile.user) {
      const [stats, notes, subscriptions] = await Promise.all([api<Stats>('/stats'), api<{ notifications: Notification[] }>('/notifications'), api<{ plugins: PluginView[] }>('/subscriptions')]);
      if (!mounted.current) return;
      setStats(stats); setNotifications(notes.notifications); setPlugins([...catalog.plugins, ...subscriptions.plugins.filter(plugin => !catalog.plugins.some(item => item.id === plugin.id))]);
    } else { setStats(null); setNotifications([]); }
    setRevision(value => value + 1);
  }, []);
  useEffect(() => {
    mounted.current = true;
    reload().catch(error => setBootError(error.message)).finally(() => setReady(true));
    const stored = localStorage.getItem('feedhub-theme') === 'dark'; setDark(stored); document.documentElement.dataset.theme = stored ? 'dark' : 'light';
    const handler = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); search.current?.focus(); } };
    document.addEventListener('keydown', handler);
    return () => { mounted.current = false; document.removeEventListener('keydown', handler); };
  }, [reload]);
  useEffect(() => { const timer = setTimeout(() => setQuery(q), 300); return () => clearTimeout(timer); }, [q]);
  useEffect(() => { setMobile(false); }, [path, params]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4200); return () => clearTimeout(timer); }, [toast]);
  const actions: AppActions = { notify, reload, login: () => setModal('login'), user };
  const source = params.get('source') || '';
  const current = path.startsWith('/plugins/') ? '插件详情' : path.startsWith('/items/') ? '内容详情' : titles[path] || '页面未找到';
  const subscriptions = plugins.filter(plugin => plugin.installation);
  const toggleTheme = () => { const value = !dark; setDark(value); localStorage.setItem('feedhub-theme', value ? 'dark' : 'light'); document.documentElement.dataset.theme = value ? 'dark' : 'light'; };
  const refresh = async () => {
    if (!user) return setModal('login');
    setRefreshing(true);
    try {
      const { jobs } = await api<{ jobs: FetchJob[] }>('/refresh', { method: 'POST', body: json(source ? { pluginId: source } : {}) });
      if (!jobs.length) { notify('先安装并启用一个信息源，再开始同步吧'); return; }
      notify(`正在同步 ${jobs.length} 个信息源…`);
      const ids = new Set(jobs.map(job => job.id));
      const deadline = Date.now() + 90000;
      let finished: FetchJob[] = [];
      while (Date.now() < deadline && mounted.current) {
        const result = await api<{ jobs: FetchJob[] }>('/jobs');
        finished = result.jobs.filter(job => ids.has(job.id));
        if (finished.length === ids.size && finished.every(job => ['success', 'failed'].includes(job.status))) break;
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      if (mounted.current) {
        await reload();
        const success = finished.filter(job => job.status === 'success'); const failed = finished.filter(job => job.status === 'failed');
        notify(finished.some(job => ['queued', 'running'].includes(job.status)) ? '任务仍在后台同步，可在我的订阅查看进度' : `${success.length} 个来源同步完成${failed.length ? `，${failed.length} 个来源暂不可用，详情见我的订阅` : ''}`);
      }
    } catch (error) { notify((error as Error).message); } finally { if (mounted.current) setRefreshing(false); }
  };
  return <div className="app-shell">
    {mobile && <button className="sidebar-overlay" aria-label="关闭导航" onClick={() => setMobile(false)}/>}
    <aside className={`sidebar ${mobile ? 'is-open' : ''}`}>
      <Link href="/" className="brand"><Logo/><span>FeedHub<small>让好内容，流向你</small></span></Link>
      <div className="space-switch"><span className="space-symbol">L</span><span>我的阅读空间<small>PERSONAL WORKSPACE</small></span><ChevronDown size={14}/></div>
      <nav aria-label="主导航" className="main-nav">{sections.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={`nav-link ${path === href && !source ? 'active' : ''}`}><Icon size={19}/><span>{label}</span>{href === '/saved' && !!stats?.saved && <b>{stats.saved}</b>}{href === '/marketplace' && <span className="nav-new">NEW</span>}</Link>)}</nav>
      <div className="sidebar-section"><div className="section-caption"><span>我的订阅源</span><Link href="/marketplace" aria-label="添加订阅源"><Plus size={16}/></Link></div>
        <nav aria-label="订阅源">{subscriptions.map(plugin => <Link href={`/?source=${plugin.id}`} key={plugin.id} className={`source-nav ${source === plugin.id && path === '/' ? 'active' : ''}`}><SourceIcon id={plugin.id} icon={plugin.manifest.icon}/><span>{plugin.manifest.name}</span><i className={`status-dot ${!plugin.installation?.enabled ? 'off' : plugin.installation?.lastError ? 'warning' : 'live'}`}/></Link>)}</nav>
        {!subscriptions.length && <p className="sidebar-hint">从插件市场添加<br/>你的第一个信息源</p>}
        <Link href="/subscriptions" className={`manage-link ${path === '/subscriptions' ? 'selected' : ''}`}><Settings2 size={15}/>管理订阅<ChevronRight size={14}/></Link>
      </div>
      <div className="sidebar-bottom"><div className="build-card"><div><span className="tiny-spark"><Sparkles size={15}/></span><b>信息的入口，由你定义</b></div><p>把喜欢的网站，变成你的专属信息源。</p><Link href="/developer">创建你的第一个插件<ArrowUpRightIcon/></Link></div>
        <Link className={`nav-link quiet ${path === '/developer' ? 'active' : ''}`} href="/developer"><Code2 size={18}/>开发者中心</Link>
        <Link className={`nav-link quiet ${path === '/admin' ? 'active' : ''}`} href="/admin"><ShieldCheck size={18}/>管理后台</Link>
        <div className="profile-row"><button className="profile-button" onClick={() => setModal('login')}><span className="avatar">{user?.name.charAt(0) || '访'}</span><span><b>{user?.name || '开始你的阅读'}</b><small>{user ? user.role === 'admin' ? '管理员' : demo && user.id === 'demo' ? '本地体验空间' : '个人账户' : '登录 / 注册'}</small></span></button><button className="icon-button theme-toggle" aria-label={dark ? '切换浅色主题' : '切换深色主题'} onClick={toggleTheme}>{dark ? <Sun size={18}/> : <Moon size={18}/>}</button></div>
      </div>
    </aside>
    <div className="main-shell"><header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-menu" aria-label="打开导航" onClick={() => setMobile(true)}><Menu size={20}/></button><span>工作空间</span><ChevronRight size={13}/><b>{current}</b></div><div className="topbar-actions"><div className="search-box"><Search size={16}/><input ref={search} value={q} onChange={e => { setQ(e.target.value); if (!['/', '/marketplace', '/saved', '/history'].includes(path)) router.push('/'); }} placeholder={path === '/marketplace' ? '搜索插件…' : '搜索你关心的内容…'} aria-label="搜索"/><kbd>⌘ K</kbd></div><button className="icon-button notification-button" aria-label="通知" onClick={() => setModal('notifications')}><Bell size={19}/>{notifications.some(row => !row.read) && <i/>}</button><span className="topbar-divider"/><button className="top-avatar avatar" onClick={() => setModal('login')} aria-label="账户">{user?.name.charAt(0) || '访'}</button></div></header>
      <main className="main-content">
        {bootError ? <Empty error title="暂时没有连接上服务" description={bootError} action={<button className="button primary" onClick={() => { setBootError(''); void reload().catch(e => setBootError(e.message)); }}>重新连接</button>}/> : !ready ? <Skeleton/> : <>
          {['/', '/saved', '/history'].includes(path) ? <div className="content-columns"><section className="feed-main"><div className="page-heading"><div><div className="eyebrow">{path === '/saved' ? 'YOUR COLLECTION' : path === '/history' ? 'READING JOURNEY' : 'YOUR DAILY INSPIRATION'}</div><h1>{path === '/saved' ? '值得留下的，都在这里。' : path === '/history' ? '每一次阅读，都有迹可循。' : source ? plugins.find(p => p.id === source)?.manifest.name || '来源信息流' : '世界很大，关心的事在这里。'}</h1><p>{path === '/saved' ? '收藏不止于保存，让好内容成为自己的灵感。' : path === '/history' ? '重温那些让你停下来的观点与灵感。' : '汇聚你喜欢的信息源，把时间留给值得阅读的内容。'}</p></div><button aria-label={refreshing ? '正在刷新内容' : source === 'qimai-rank' ? '重新处理快照' : '刷新内容'} className={`button refresh-button ${refreshing ? 'working' : ''}`} onClick={refresh} disabled={refreshing}><RefreshCw size={15} className={refreshing ? 'spin' : ''}/><span>{refreshing ? '同步中' : source === 'qimai-rank' ? '重新处理快照' : '刷新内容'}</span></button></div>
            {demo && source !== 'qimai-rank' && <div className="demo-strip"><span><Sparkles size={14}/>演示空间 <i/>初始文章为示例，刷新可获取公开来源内容</span><Link href="/subscriptions">查看来源<ArrowRight size={13}/></Link></div>}
            {source === 'qimai-rank' && path === '/' ? <QimaiRanks actions={actions} revision={revision}/> : <FeedList mode={path === '/saved' ? 'saved' : path === '/history' ? 'history' : 'all'} source={source} plugins={plugins} query={query} revision={revision} actions={actions} refreshing={refreshing}/>}
          </section><RightRail plugins={plugins} stats={stats} actions={actions}/></div> : null}
          {path === '/marketplace' && <Marketplace plugins={plugins} query={query} actions={actions}/>}
          {path === '/subscriptions' && <Subscriptions plugins={plugins} actions={actions} onConfigure={setConfig}/>}
          {path.startsWith('/plugins/') && <PluginDetail id={decodeURIComponent(path.slice(9))} actions={actions} revision={revision} onConfigure={setConfig}/>}
          {path.startsWith('/items/') && <ItemDetail id={decodeURIComponent(path.slice(7))} actions={actions}/>}
          {path === '/developer' && <Developer actions={actions}/>}
          {path === '/admin' && <Admin actions={actions} demo={demo}/>}
          {!titles[path] && !path.startsWith('/plugins/') && !path.startsWith('/items/') && <Empty title="这个页面还没有内容" action={<Link href="/" className="button primary">回到首页</Link>}/>}
        </>}
      </main><footer className="site-footer"><span>© {new Date().getFullYear()} FeedHub <i/> 保持好奇，保持连接。</span><button onClick={() => setModal('about')}>关于 FeedHub</button><span className="footer-status"><i/>开放的信息，自由的阅读</span></footer>
    </div>
    {toast && <div role="status" className="toast"><Check size={17}/>{toast}<button aria-label="关闭提示" onClick={() => setToast('')}><X size={14}/></button></div>}
    {modal === 'login' && <AuthModal user={user} demo={demo} onClose={() => setModal(null)} actions={actions}/>}
    {modal === 'notifications' && <Modal title="通知" onClose={() => setModal(null)}><div className="modal-body">{notifications.length ? <><div className="row end"><button className="text-button" onClick={async () => { try { await api('/notifications/read', { method: 'POST' }); await reload(); } catch (e) { notify((e as Error).message); } }}>全部标为已读</button></div>{notifications.map(note => <div className={`notification-item ${note.read ? '' : 'unread'}`} key={note.id}><Bell size={17}/><div><b>{note.title}</b><p>{note.body}</p><small>{relativeTime(note.createdAt)}</small></div></div>)}</> : <Empty title="暂时没有新通知" description="订阅动态与审核结果会出现在这里。"/>}</div></Modal>}
    {modal === 'about' && <Modal title="关于 FeedHub" onClose={() => setModal(null)}><div className="modal-body prose"><Logo/><h2>让好内容，流向你。</h2><p>FeedHub 是一个开放的信息流聚合平台。通过可配置的插件，连接你的阅读世界。内容来自公开 API、RSS 或经过授权的公开页面。</p><p>我们只展示摘要，完整内容归原作者所有。点击来源链接，支持原创。知乎与虎扑插件目前为合规适配器骨架。</p><p className="muted">MVP 0.1 · Next.js + Fastify · 插件隔离执行</p></div></Modal>}
    {config && <ConfigModal plugin={config} onClose={() => setConfig(null)} actions={actions}/>}
  </div>;
}
function ArrowUpRightIcon() { return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 18 18 6M6 6h12v12"/></svg>; }

function FeedList({ mode, source, plugins, query, revision, actions, refreshing }: { mode: string; source: string; plugins: PluginView[]; query: string; revision: number; actions: AppActions; refreshing: boolean }) {
  const [items, setItems] = useState<ItemView[]>([]); const [total, setTotal] = useState(0); const [sort, setSort] = useState('latest'); const [tag, setTag] = useState('');
  const [cursor, setCursor] = useState<string | null>(null); const [loading, setLoading] = useState(true); const [more, setMore] = useState(false); const [error, setError] = useState(''); const [grid, setGrid] = useState(false); const [retry, setRetry] = useState(0);
  const sentinel = useRef<HTMLDivElement>(null); const generation = useRef(0); const loadingMore = useRef(false);
  const makeUrl = useCallback((after?: string) => `/feed?${new URLSearchParams({ mode, source, q: query, sort, tag, limit: '10', ...(after ? { cursor: after } : {}) })}`, [mode, source, query, sort, tag]);
  useEffect(() => {
    const current = ++generation.current; setLoading(true); setError(''); setCursor(null); loadingMore.current = false; setMore(false);
    if (!actions.user) { setItems([]); setTotal(0); setLoading(false); return; }
    api<{ items: ItemView[]; total: number; nextCursor: string | null }>(makeUrl()).then(result => { if (current === generation.current) { setItems(result.items); setTotal(result.total); setCursor(result.nextCursor); } }).catch(e => { if (current === generation.current) setError(e.message); }).finally(() => { if (current === generation.current) setLoading(false); });
    return () => { generation.current++; };
  }, [makeUrl, revision, retry, actions.user]);
  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore.current || loading || error) return;
    const current = generation.current; loadingMore.current = true; setMore(true);
    try { const result = await api<{ items: ItemView[]; nextCursor: string | null }>(makeUrl(cursor)); if (current === generation.current) { setItems(items => [...items, ...result.items.filter(row => !items.some(item => item.id === row.id))]); setCursor(result.nextCursor); } }
    catch (e) { if (current === generation.current) setError((e as Error).message); }
    finally { if (current === generation.current) { loadingMore.current = false; setMore(false); } }
  }, [cursor, loading, error, makeUrl]);
  useEffect(() => { const observer = new IntersectionObserver(entries => { if (entries[0].isIntersecting) void loadMore(); }, { rootMargin: '160px' }); if (sentinel.current) observer.observe(sentinel.current); return () => observer.disconnect(); }, [loadMore]);
  const touchY = useRef(0);
  return <div onTouchStart={e => { touchY.current = e.touches[0].clientY; }} onTouchEnd={e => { if (window.scrollY < 5 && e.changedTouches[0].clientY - touchY.current > 100 && !refreshing) document.querySelector<HTMLButtonElement>('.refresh-button')?.click(); }}>
    <div className="feed-toolbar"><div className="feed-tabs" role="tablist" aria-label="排序"><button role="tab" aria-selected={sort === 'latest'} onClick={() => setSort('latest')} className={sort === 'latest' ? 'active' : ''}><Clock3 size={15}/>最新动态</button><button role="tab" aria-selected={sort === 'hot'} onClick={() => setSort('hot')} className={sort === 'hot' ? 'active' : ''}><Flame size={15}/>热门内容</button></div><div className="view-options"><span>{total} 条内容</span><button aria-label="列表视图" aria-pressed={!grid} onClick={() => setGrid(false)} className={!grid ? 'selected' : ''}><LayoutList size={17}/></button><button aria-label="网格视图" aria-pressed={grid} onClick={() => setGrid(true)} className={grid ? 'selected' : ''}><Grid2X2 size={16}/></button></div></div>
    <div className="filter-bar"><div className="filter-chips">{['', '科技', '开发', '开源', '效率', '生活', '设计', '体育'].map(value => <button className={tag === value ? 'active' : ''} key={value} onClick={() => setTag(value)}>{value || '全部内容'}</button>)}</div>{source && <Link className="clear-source" href="/"><X size={12}/>{plugins.find(p => p.id === source)?.manifest.name}</Link>}</div>
    {query && <div className="search-summary">“{query}” 的搜索结果<span>{total} 条</span></div>}
    {!actions.user ? <Empty title="你的信息世界，从这里开始" description="登录后订阅感兴趣的信息源，拥有自己的阅读空间。" action={<button className="button primary" onClick={actions.login}>登录 / 注册<ArrowRight size={16}/></button>}/> : loading ? <Skeleton/> : error && !items.length ? <Empty error title="内容加载失败" description={error} action={<button className="button" onClick={() => setRetry(value => value + 1)}>重试</button>}/> : !items.length ? <Empty title={query || source || tag ? '没有找到匹配的内容' : mode === 'saved' ? '遇到喜欢的内容，就把它留下' : mode === 'history' ? '还没有阅读记录' : '准备好开启第一段阅读了吗？'} description={query || tag ? '试试其他关键词，或切换分类。' : mode === 'all' ? '前往插件市场，添加你关心的信息源。' : '在信息流中发现下一份灵感。'} action={<Link href={mode === 'all' ? '/marketplace' : '/'} className="button primary">{mode === 'all' ? '探索插件市场' : '去看看信息流'}<ArrowRight size={15}/></Link>}/> : <div className={`feed-cards ${grid ? 'grid-view' : ''}`}>{items.map((item, index) => <FeedCard key={item.id} item={item} featured={index === 0 && !query && mode === 'all'} actions={actions} onUpdate={next => setItems(rows => rows.map(row => row.id === next.id ? next : row).filter(row => mode !== 'saved' || row.saved))}/>)}</div>}
    {!loading && items.length > 0 && <div ref={sentinel} className="load-more">{error ? <><p>{error}</p><button className="button" onClick={() => { setError(''); void loadMore(); }}>重试加载</button></> : more ? <><Spinner/>正在加载更多好内容…</> : cursor ? <button className="text-button" onClick={loadMore}>加载更多<ArrowDown size={14}/></button> : <><span className="end-line"/><Sparkles size={14}/>你已经读到这里的全部了<span className="end-line"/></>}</div>}
  </div>;
}

export function FeedCard({ item, featured = false, actions, onUpdate }: { item: ItemView; featured?: boolean; actions: AppActions; onUpdate: (item: ItemView) => void }) {
  const [busy, setBusy] = useState(false); const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => { if (entries[0].isIntersecting) { void api('/events', { method: 'POST', body: json({ itemId: item.id, kind: 'impression' }) }).catch(() => {}); observer.disconnect(); } }, { threshold: 0.5 });
    if (ref.current) observer.observe(ref.current); return () => observer.disconnect();
  }, [item.id]);
  const update = async (key: 'saved' | 'liked') => {
    if (busy) return; setBusy(true);
    try { const result = await api<{ item: ItemView }>(`/items/${item.id}/interaction`, { method: 'PATCH', body: json({ [key]: !item[key] }) }); onUpdate(result.item); if (key === 'saved') { actions.notify(result.item.saved ? '已收藏，留给下一次灵感' : '已取消收藏'); await actions.reload(); } }
    catch (e) { actions.notify((e as Error).message); } finally { setBusy(false); }
  };
  const share = async () => { try { await navigator.clipboard.writeText(`${location.origin}/items/${item.id}`); actions.notify('内容链接已复制'); } catch { actions.notify('复制失败，可在详情页复制浏览器地址'); } };
  return <article ref={ref} className={`feed-card ${featured ? 'featured' : ''} ${item.readAt ? 'has-read' : ''}`}>
    <div className="card-source"><Link href={`/?source=${item.sourcePluginId}`}><SourceIcon id={item.sourcePluginId}/><b>{item.sourceName}</b></Link><span className="meta-dot">·</span><time dateTime={item.publishedAt}>{relativeTime(item.publishedAt)}</time>{featured && <span className="editor-pick"><Sparkles size={11}/>值得一读</span>}{item.demo && <span className="demo-label">示例</span>}</div>
    <div className="card-content"><div className="card-copy"><Link href={`/items/${item.id}`} className="article-title"><h2>{item.title}</h2></Link><p>{item.summary}</p></div>{item.coverUrl?.startsWith('/art/') && <Link tabIndex={-1} aria-hidden="true" href={`/items/${item.id}`} className="card-cover"><SafeCover src={item.coverUrl} alt=""/></Link>}</div>
    <div className="card-bottom"><div className="card-tags">{item.tags.slice(0, 2).map(tag => <span key={tag}>{tag}</span>)}<span className="hot-score"><Flame size={12}/>{compactNumber(item.hotScore)}</span></div><div className="card-actions"><button title={item.liked ? '取消点赞' : '点赞'} aria-label={item.liked ? '取消点赞' : '点赞'} aria-pressed={item.liked} disabled={busy} className={item.liked ? 'liked' : ''} onClick={() => update('liked')}><Heart size={16} fill={item.liked ? 'currentColor' : 'none'}/></button><button aria-label={item.saved ? '取消收藏' : '收藏'} title={item.saved ? '取消收藏' : '收藏'} aria-pressed={item.saved} disabled={busy} className={item.saved ? 'saved' : ''} onClick={() => update('saved')}><Bookmark size={16} fill={item.saved ? 'currentColor' : 'none'}/></button><button title="分享" aria-label="分享" onClick={share}><Share2 size={15}/></button><a href={item.url} target="_blank" rel="noopener noreferrer" aria-label="查看原文" title="查看原文" onClick={() => { void api('/events', { method: 'POST', body: json({ itemId: item.id, kind: 'outbound' }) }).catch(() => {}); }}><ExternalLink size={15}/></a></div></div>
  </article>;
}

function RightRail({ plugins, stats }: { plugins: PluginView[]; stats: Stats | null; actions: AppActions }) {
  const [date, setDate] = useState('');
  useEffect(() => setDate(new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'Asia/Shanghai' }).format(new Date())), []);
  const [monthDay, week] = date.split('星期');
  return <aside className="right-rail"><div className="date-caption"><span>{monthDay}</span><span>{week ? `星期${week}` : ''}</span></div><div className="reading-card"><span className="card-eyebrow"><span className="live-pulse"/> YOUR READING SPACE</span><h2>信息有序，<br/>阅读从容。</h2><p>让每一次打开，都有所收获。</p><div className="reading-illustration" aria-hidden="true"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="floating-paper paper-one"><div/><div/><div/></div><div className="floating-paper paper-two"><Bookmark size={22}/></div><div className="floating-paper paper-three"><Sparkles size={20}/></div><div className="orbit-dot"/></div><div className="reading-stats"><div><strong>{stats?.subscriptions || 0}<small>个</small></strong><span>已订阅来源</span></div><i/><div><strong>{stats?.read || 0}<small>篇</small></strong><span>已阅读内容</span></div></div></div>
    <div className="rail-block"><div className="rail-heading"><h3><span className="heading-mark"/>来源动态</h3><Link href="/subscriptions">管理<ChevronRight size={13}/></Link></div><div className="source-status-list">{plugins.filter(p => p.installation).slice(0, 6).map(plugin => <Link href={`/plugins/${plugin.id}`} className="source-status" key={plugin.id}><SourceIcon id={plugin.id}/><div><b>{plugin.manifest.name}</b><span>{plugin.installation?.lastError ? '暂时无法同步' : plugin.installation?.lastFetchedAt ? `${relativeTime(plugin.installation.lastFetchedAt)}更新` : '等待首次同步'}</span></div><span className={`source-state ${plugin.installation?.lastError ? 'warning' : !plugin.installation?.enabled ? 'muted' : ''}`}><i/>{plugin.installation?.lastError ? '异常' : !plugin.installation?.enabled ? '已暂停' : '已订阅'}</span></Link>)}</div>{!plugins.some(p => p.installation) && <p className="muted">你订阅的来源将在这里显示。</p>}</div>
    <Link href="/marketplace" className="discover-callout"><span className="discover-icon"><Puzzle size={24}/></span><div><h3>你的世界，不止于此</h3><p>去插件市场，发现更多可能</p></div><ArrowRight size={16}/></Link>
    <div className="rail-note"><span>“</span><p>我们塑造自己的信息环境，<br/>信息环境也在塑造我们。</p><small>少一点噪音，多一点好奇。</small></div>
  </aside>;
}

function ItemDetail({ id, actions }: { id: string; actions: AppActions }) {
  const [item, setItem] = useState<ItemView | null>(null); const [loadCover, setLoadCover] = useState(false); const [related, setRelated] = useState<ItemView[]>([]); const [error, setError] = useState('');
  useEffect(() => { let active = true; setItem(null); setLoadCover(false); setError(''); api<{ item: ItemView; related: ItemView[] }>(`/items/${id}`).then(async result => { if (!active) return; setItem(result.item); setRelated(result.related); await api(`/items/${id}/interaction`, { method: 'PATCH', body: json({ read: true }) }); await api('/events', { method: 'POST', body: json({ itemId: id, kind: 'click' }) }); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [id]);
  if (error) return <Empty error title="内容暂不可用" description={error} action={<Link className="button" href="/">回到信息流</Link>}/>;
  if (!item) return <Skeleton count={2}/>;
  return <div className="detail-layout"><Link className="back-link" href="/"><ArrowLeft size={16}/>返回信息流</Link><div className="article-detail"><div className="card-source"><SourceIcon id={item.sourcePluginId}/><b>{item.sourceName}</b><span>·</span><span>{relativeTime(item.publishedAt)}</span>{item.demo && <span className="demo-label">演示内容</span>}</div><h1>{item.title}</h1><div className="detail-byline"><span>作者 · {item.author}</span><span><Flame size={14}/>{compactNumber(item.hotScore)} 热度</span></div>{item.coverUrl && (item.coverUrl.startsWith('/art/') || loadCover ? <SafeCover className="detail-cover" src={item.coverUrl} alt="文章封面"/> : <button className="button remote-cover-button" onClick={() => setLoadCover(true)}>加载来源封面<ExternalLink size={14}/></button>)}<p className="detail-summary">{item.summary}</p>{item.sourcePluginId === 'qimai-rank' && <Link href="/?source=qimai-rank" className="button qimai-source-link">查看分榜排名与采集日期<ArrowRight size={15}/></Link>}<div className="source-notice"><BookOpen size={20}/><div><b>{item.demo ? '这是一篇演示文章' : '好内容，值得完整阅读'}</b><p>{item.demo ? '标题与摘要用于展示产品体验，来源按钮将打开对应站点首页。' : 'FeedHub 只展示公开摘要，点击下方按钮前往作者的原始页面。'}</p></div></div><div className="detail-actions"><a className="button primary" href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => { void api('/events', { method: 'POST', body: json({ itemId: id, kind: 'outbound' }) }).catch(() => {}); }}>{item.demo ? '访问来源网站' : '阅读原文'}<ExternalLink size={16}/></a><button className="button" onClick={async () => { try { const result = await api<{ item: ItemView }>(`/items/${id}/interaction`, { method: 'PATCH', body: json({ saved: !item.saved }) }); setItem(result.item); await actions.reload(); } catch (e) { actions.notify((e as Error).message); } }}><Bookmark size={16} fill={item.saved ? 'currentColor' : 'none'}/>{item.saved ? '已收藏' : '收藏文章'}</button></div></div>{related.length > 0 && <section className="related"><h2>继续探索<small>你可能也会感兴趣</small></h2>{related.map(row => <FeedCard item={row} key={row.id} actions={actions} onUpdate={next => setRelated(items => items.map(item => item.id === next.id ? next : item))}/>)}</section>}</div>;
}

function AuthModal({ user, demo, actions, onClose }: { user: PublicUser | null; demo: boolean; actions: AppActions; onClose: () => void }) {
  const [register, setRegister] = useState(false); const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [name, setName] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent) { event.preventDefault(); setBusy(true); setError(''); try { await api(`/auth/${register ? 'register' : 'login'}`, { method: 'POST', body: json({ email, password, ...(register ? { name } : {}) }) }); await actions.reload(); onClose(); actions.notify(register ? '欢迎加入，开始订阅你的第一个信息源吧' : '欢迎回来'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  return <Modal title={user && user.id !== 'demo' ? '我的账户' : register ? '创建你的阅读空间' : '欢迎来到 FeedHub'} onClose={onClose}><div className="modal-body">{user && user.id !== 'demo' ? <div className="account-info"><span className="avatar large">{user.name.charAt(0)}</span><h3>{user.name}</h3><p>{user.email}</p><span className="pill">{user.role === 'admin' ? '管理员' : '个人账户'}</span><button className="button" disabled={busy} onClick={async () => { setBusy(true); try { await api('/auth/logout', { method: 'POST' }); await actions.reload(); onClose(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}><LogOut size={16}/>退出登录</button></div> : <><p className="muted">连接你关心的世界，拥有自己的阅读节奏。</p><form onSubmit={submit} className="form">{register && <label>昵称<input required minLength={2} maxLength={40} value={name} onChange={e => setName(e.target.value)} placeholder="怎么称呼你？" autoComplete="nickname"/></label>}<label>邮箱<input required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email"/></label><label>密码<input required type="password" minLength={register ? 10 : 1} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} placeholder={register ? '至少 10 个字符' : '输入你的密码'} autoComplete={register ? 'new-password' : 'current-password'}/></label><ErrorMessage message={error}/><button className="button primary full" disabled={busy}>{busy ? <Spinner/> : null}{register ? '注册并开始阅读' : '登录'}</button></form><div className="auth-switch">{register ? '已有账户？' : '还没有账户？'}<button className="text-button" onClick={() => { setRegister(!register); setError(''); }}>{register ? '直接登录' : '创建账户'}</button></div></>}{demo && user?.role !== 'admin' && <button className="button subtle full demo-admin" disabled={busy} onClick={async () => { setBusy(true); try { await api('/auth/demo-admin', { method: 'POST' }); await actions.reload(); onClose(); actions.notify('已进入本地管理员体验'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}><ShieldCheck size={16}/>体验本地管理员</button>}</div></Modal>;
}
