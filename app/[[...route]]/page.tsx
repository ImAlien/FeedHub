import { Suspense } from 'react';
import { FeedHub } from '@/components/feedhub';
export default function Page() { return <Suspense fallback={<div className="boot">FeedHub<span>正在连接你的信息世界…</span></div>}><FeedHub /></Suspense>; }
