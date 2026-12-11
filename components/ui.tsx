'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, LoaderCircle, AlertCircle, Inbox, Check, Rss } from 'lucide-react';

export function Logo({ small = false }: { small?: boolean }) {
  return <span className={`logo ${small ? 'small' : ''}`} aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M8 10h9a7 7 0 0 1 7 7v7M8 17h3a6 6 0 0 1 6 6v1" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round"/><circle cx="8.5" cy="24" r="2" fill="currentColor"/></svg></span>;
}
export function SourceIcon({ id, icon, size = '' }: { id: string; icon?: string; size?: string }) {
  return <span className={`source-icon source-${id} ${size}`} aria-hidden="true">{id === 'rss-reader' ? <Rss size={size === 'large' ? 26 : 16}/> : icon || ({ 'hacker-news': 'Y', 'github-trending': 'G', sspai: 'π', 'zhihu-hot': '知', 'hupu-hot': '虎' } as Record<string, string>)[id] || id.charAt(0).toUpperCase()}</span>;
}
export function Spinner({ size = 16 }: { size?: number }) { return <LoaderCircle size={size} className="spin" aria-label="加载中"/>; }
export function Modal({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = setTimeout(() => ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus(), 0);
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key === 'Tab') {
        const nodes = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, textarea, select, [tabindex="0"]') || [])].filter(node => node.getClientRects().length);
        const first = nodes[0], last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { clearTimeout(timer); document.body.style.overflow = before; document.removeEventListener('keydown', key); previous?.focus(); };
  }, []);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`modal ${wide ? 'wide' : ''}`}><header><h2>{title}</h2><button className="icon-button" aria-label="关闭对话框" onClick={onClose}><X size={20}/></button></header>{children}</div></div>;
}
export function Empty({ title, description, action, error = false }: { title: string; description?: string; action?: ReactNode; error?: boolean }) {
  return <div className="empty"><span className="empty-icon">{error ? <AlertCircle size={28}/> : <Inbox size={28}/>}</span><h3>{title}</h3>{description && <p>{description}</p>}{action}</div>;
}
export function Skeleton({ count = 4 }: { count?: number }) { return <div aria-label="正在加载内容" className="skeleton-list">{Array.from({ length: count }, (_, index) => <div className="skeleton-card" key={index}><div className="skeleton short"/><div className="skeleton medium"/><div className="skeleton"/><div className="skeleton"/><div className="skeleton short"/></div>)}</div>; }
export function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: () => void; label: string; disabled?: boolean }) { return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`toggle ${checked ? 'on' : ''}`} onClick={onChange}><span>{checked && <Check size={10}/>}</span></button>; }
export function ErrorMessage({ message }: { message: string }) { return message ? <div role="alert" className="form-error"><AlertCircle size={16}/>{message}</div> : null; }
export function SafeCover({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  // External covers are opt-in in the detail page to avoid tracking on a feed scan.
  return <img className={className} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>;
}
