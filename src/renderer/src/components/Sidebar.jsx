import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Users, Package, FileText, FilePlus, BookOpen,
  BarChart3, Settings, Repeat, ShieldCheck, Scale, Building2, Boxes,
  Globe, Sparkles, Zap, HardDrive, FileSpreadsheet, DollarSign
} from 'lucide-react';
import { getActiveBrandIcon, BRAND_ICONS } from '../lib/brandIcons';

const NAV_SECTIONS = [
  {
    title: 'Overview',
    items: [
      { text: 'Dashboard', icon: LayoutDashboard, path: '/' },
    ],
  },
  {
    title: 'Billing',
    items: [
      { text: 'Invoices', icon: FileText, path: '/invoices' },
      { text: 'New Invoice', icon: FilePlus, path: '/invoices/new' },
      { text: 'Fast Billing', icon: Zap, path: '/fast-billing' },
      { text: 'Recurring Invoices', icon: Repeat, path: '/recurring' },
      { text: 'Approvals', icon: ShieldCheck, path: '/approvals' },
    ],
  },
  {
    title: 'Customers & Products',
    items: [
      { text: 'Customers', icon: Users, path: '/customers' },
      { text: 'Products', icon: Package, path: '/products' },
      { text: 'Inventory', icon: Boxes, path: '/inventory' },
    ],
  },
  {
    title: 'Accounts & Reports',
    items: [
      { text: 'Ledger', icon: BookOpen, path: '/ledger' },
      { text: 'Collections', icon: DollarSign, path: '/collections' },
      { text: 'Accounting', icon: Scale, path: '/accounting' },
      { text: 'Tax Units', icon: Building2, path: '/tax-units' },
      { text: 'GST Reports', icon: BarChart3, path: '/gst-reports' },
    ],
  },
  {
    title: 'Settings & Data',
    items: [
      { text: 'Backup Centre', icon: HardDrive, path: '/backup-centre' },
      { text: 'Import Wizard', icon: FileSpreadsheet, path: '/import' },
      { text: 'Platform & API', icon: Globe, path: '/platform' },
      { text: 'Insights & AI', icon: Sparkles, path: '/insights' },
      { text: 'Switch Company', icon: Repeat, path: '/switch-company' },
      { text: 'Settings', icon: Settings, path: '/settings' },
    ],
  },
];

const drawerWidth = 240;

export default function Sidebar({ open, onToggle }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [appVersion, setAppVersion] = React.useState('');
  const [activeScheme, setActiveScheme] = React.useState(() => localStorage.getItem('invoixAppIcon') || 'blue-gradient');

  React.useEffect(() => {
    window.electronAPI?.getAppVersion?.().then((v) => setAppVersion(String(v || ''))).catch(() => {});
    window.electronAPI?.getAppIcon?.().then((res) => {
      if (res?.current) {
        setActiveScheme(res.current);
        localStorage.setItem('invoixAppIcon', res.current);
      }
    }).catch(() => {});

    const onIconChanged = (e) => {
      const next = e?.detail || localStorage.getItem('invoixAppIcon') || 'blue-gradient';
      setActiveScheme(next);
    };
    window.addEventListener('invoix-icon-changed', onIconChanged);
    return () => window.removeEventListener('invoix-icon-changed', onIconChanged);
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
    if (path === '/invoices') {
      return location.pathname === '/invoices' || (/^\/invoices\/[^/]+$/.test(location.pathname) && location.pathname !== '/invoices/new');
    }
    return location.pathname === path;
  };

  if (!open) return null;

  const currentIcon = BRAND_ICONS[activeScheme] || getActiveBrandIcon();

  return (
    <aside className="sidebar" style={{ width: drawerWidth }}>
      <div className="sidebar-brand">
        <div className="sidebar-brand-mark" style={{ background: 'transparent', padding: 0 }}>
          <img src={currentIcon} alt="Invoix" style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'contain' }} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="sidebar-brand-name">Invoix</div>
          <div className="sidebar-brand-sub">Private ledger</div>
        </div>
      </div>
      <div className="sidebar-divider" />
      <nav className="sidebar-nav">
        {NAV_SECTIONS.map((sec, secIdx) => (
          <React.Fragment key={sec.title}>
            {secIdx > 0 && <div className="nav-section">{sec.title}</div>}
            {sec.items.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.path);
              return (
                <button
                  key={item.text}
                  type="button"
                  onClick={() => go(item.path)}
                  className={`nav-item ${active ? 'active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={16} />
                  {item.text}
                </button>
              );
            })}
          </React.Fragment>
        ))}
      </nav>
      <div className="sidebar-foot">
        <div className="sidebar-status-row">
          <span className="live-dot" title="Offline-first SQLite ledger" />
          <span>Local & Encrypted</span>
        </div>
        <div className="sidebar-ver-row">
          <span>v{appVersion || '1.1.1'}</span>
          <span className="sidebar-ver-sep">·</span>
          <kbd className="sidebar-kbd" title="Global search shortcut">Ctrl+K</kbd>
        </div>
      </div>
    </aside>
  );
}
