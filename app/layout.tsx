import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'FeedHub · 让好内容，流向你', description: '连接你关心的信息源。一个安静、开放、由你掌控的信息流。' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN" suppressHydrationWarning><body>{children}</body></html>;
}
