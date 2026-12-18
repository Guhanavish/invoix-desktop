import React, { useEffect, useId, useRef, useState } from 'react';

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const on = (e) => setReduced(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

export function useInView(threshold = 0.1) {
  const ref = useRef(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') { setInView(true); return; }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setInView(true); io.disconnect(); }
    }, { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, inView];
}

export function Reveal({ children, delay = 0, className = '', ...props }) {
  const [ref, inView] = useInView();
  return <div ref={ref} className={`reveal ${inView ? 'in' : ''} ${className}`} data-delay={delay || undefined} {...props}>{children}</div>;
}

export function SplitText({ text, className = '' }) {
  const reduced = usePrefersReducedMotion();
  const words = String(text || '').split(' ');
  return (
    <span className={`split ${className}`} aria-label={text}>
      {words.map((w, i) => (
        <span key={i} className="w" aria-hidden="true">
          <span style={reduced ? undefined : { animationDelay: `${i * 45}ms` }}>{w}</span>
          {i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
    </span>
  );
}

export function CountUp({ value, format, duration = 800 }) {
  const reduced = usePrefersReducedMotion();
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(target);
  const first = useRef(true);
  useEffect(() => {
    if (reduced || first.current) { setDisplay(target); first.current = false; return; }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / duration);
      setDisplay(target * (1 - Math.pow(1 - p, 4)));
      if (p < 1) raf = requestAnimationFrame(tick);
      else setDisplay(target);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, reduced]);
  return <span className="count">{format ? format(display) : String(Math.round(display))}</span>;
}

export function SpotlightCard({ children, className = '', ...props }) {
  const ref = useRef(null);
  const onMove = (e) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  };
  return <div ref={ref} onMouseMove={onMove} className={`card spot ${className}`} {...props}>{children}</div>;
}

export function AnimatedList({ children, className = '' }) {
  return <div className={`anim-list ${className}`}>{children}</div>;
}

export function Card({ children, className = '', pad = true, spotlight = false, ...props }) {
  if (spotlight) return <SpotlightCard className={`${pad ? 'card-pad' : ''} ${className}`} {...props}>{children}</SpotlightCard>;
  return <div className={`card ${pad ? 'card-pad' : ''} ${className}`} {...props}>{children}</div>;
}
export function Button({ children, variant = 'primary', size = 'md', className = '', ...props }) {
  const cls = `btn btn-${variant} ${size === 'sm' ? 'btn-sm' : ''} pressable ${className}`;
  return <button className={cls} {...props}>{children}</button>;
}
export function Badge({ children, tone = 'neutral' }) {
  const cls = tone === 'pending' ? 'badge badge-pending' : `badge badge-${tone}`;
  return <span className={cls}>{children}</span>;
}
export function Input(props) { return <input className="input" {...props} />; }
export function SearchInput({ icon, ...props }) {
  return (
    <span className="search-wrap" style={{ display: 'block' }}>
      {icon}
      <input className="input" {...props} />
    </span>
  );
}
export function Skeleton({ rows = 4 }) {
  return (
    <div role="status" aria-label="Loading" style={{ display: 'grid', gap: 10 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <span key={i} className="skel skel-sweep" style={{ display: 'block', height: 14, width: i % 3 === 2 ? '60%' : '100%' }} />
      ))}
    </div>
  );
}
export function Select({ children, ...props }) { return <select className="select" {...props}>{children}</select>; }
export function Field({ label, children, hint, error }) {
  const id = useId();
  // Associate the label with the control: without htmlFor/id, clicking the
  // label does nothing and screen readers announce the input unnamed.
  const control = React.isValidElement(children)
    ? React.cloneElement(children, { id: children.props.id || id })
    : children;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {control}
      {error ? <span className="field-error" role="alert">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}
export function Empty({ icon, title, sub }) {
  return <div style={{ textAlign: 'center', padding: 40, color: 'var(--stone)' }}><div style={{ width: 48, height: 48, borderRadius: 12, background: 'var(--paper-2)', border: '1px solid var(--line)', display: 'grid', placeItems: 'center', margin: '0 auto 12px', color: 'var(--stone-light)' }}>{icon}</div><div style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}>{title}</div><div style={{ fontSize: 13, marginTop: 4, color: 'var(--stone-light)' }}>{sub}</div></div>;
}
export function Loading() {
  return <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}><div style={{ width: 20, height: 20, border: '2px solid var(--line-strong)', borderTopColor: 'var(--ink)', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} /><style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style></div>;
}
