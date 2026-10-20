import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, Package, FileText, FilePlus, BookOpen, BarChart3, Settings, Repeat, ShieldCheck, Scale } from 'lucide-react';

const topMenu = [
  { text: 'Dashboard', icon: LayoutDashboard, path: '/' },
  { text: 'Invoices', icon: FileText, path: '/invoices' },
  { text: 'New Invoice', icon: FilePlus, path: '/invoices/new' },
  { text: 'Accounting', icon: Scale, path: '/accounting' },
  { text: 'Ledger', icon: BookOpen, path: '/ledger' },
  { text: 'GST Reports', icon: BarChart3, path: '/gst-reports' },
  { text: 'Customers', icon: Users, path: '/customers' },
  { text: 'Products', icon: Package, path: '/products' },
  { text: 'Approvals', icon: ShieldCheck, path: '/approvals' },
];

const bottomMenu = [
  { text: 'Switch Company', icon: Repeat, path: '/switch-company' },
  { text: 'Settings', icon: Settings, path: '/settings' },
];

const drawerWidth = 240;

export default function Sidebar({ open }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [appVersion, setAppVersion] = React.useState('');
  React.useEffect(() => {
    window.electronAPI?.getAppVersion?.().then((v) => setAppVersion(String(v || ''))).catch(() => {});
  }, []);
  // Navigate at most once per click — rapid taps (touchscreens) must not stack
  // multiple navigate() calls, which rendered doubled/ghost rows in the sidebar.
  const lastNav = React.useRef(0);
  const go = (path) => {
    const now = Date.now();
    if (location.pathname === path || now - lastNav.current < 300) return;
    lastNav.current = now;
    navigate(path);
  };
  const isActive = (path) => {
    // '/invoices' highlights the list AND a detail view (/invoices/:id),
    // but never '/invoices/new' — that row has its own nav item.
    if (path === '/invoices') return location.pathname === '/invoices' || (/^\/invoices\/[^/]+$/.test(location.pathname) && location.pathname !== '/invoices/new');
    return location.pathname === path;
  };
  if (!open) return null;
  return (
    <aside className="sidebar" style={{ width: drawerWidth }}>
      <div className="sidebar-brand">
        <div className="sidebar-brand-mark"><FileText size={18} /></div>
        <div>
          <div className="sidebar-brand-name">Invoix</div>
          <div className="sidebar-brand-sub">Professional</div>
        </div>
      </div>
      <div style={{ height: 1, background: 'rgba(248,250,252,0.08)', margin: '0 12px' }} />
      <nav className="sidebar-nav">
        {topMenu.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.path);
          return (
            <button key={item.text} type="button" onClick={() => go(item.path)} className={`nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
              <Icon size={16} />
              {item.text}
            </button>
          );
        })}
        <div className="nav-section">System</div>
        {bottomMenu.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.path);
          return (
            <button key={item.text} type="button" onClick={() => go(item.path)} className={`nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
              <Icon size={16} />
              {item.text}
            </button>
          );
        })}
      </nav>
      <div className="sidebar-foot">v{appVersion || '…'} · Lightweight</div>
    </aside>
  );
}
