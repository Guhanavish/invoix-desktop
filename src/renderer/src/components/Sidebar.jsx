import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Users, Package, FileText, FilePlus, BookOpen,
  BarChart3, Settings, Repeat, ShieldCheck, Scale, Building2, Boxes,
  Globe, Sparkles, Zap, HardDrive, FileSpreadsheet, DollarSign, Sun, ChevronDown,
  ArrowLeftRight
} from 'lucide-react';
import { brandIcon } from '../lib/brandIcons';
import { version as packagedVersion } from '../../../../package.json';

export const NAV_SECTIONS = [
  {
    title: 'Workspace',
    items: [
      { text: 'Dashboard', icon: LayoutDashboard, path: '/' },
      { text: 'Invoices', icon: FileText, path: '/invoices' },
      { text: 'Collections', icon: DollarSign, path: '/collections' },
    ],
  },
  {
    title: 'Directory',
    items: [
      { text: 'Customers', icon: Users, path: '/customers' },
      { text: 'Products', icon: Package, path: '/products' },
    ],
  },
  {
    title: 'Billing',
    items: [
      { text: 'New Invoice', icon: FilePlus, path: '/invoices/new' },
      { text: 'Fast Billing', icon: Zap, path: '/fast-billing' },
      { text: 'Recurring Invoices', icon: Repeat, path: '/recurring' },
      { text: 'Approvals', icon: ShieldCheck, path: '/approvals' },
    ],
  },
  {
    title: 'Accounts & Reports',
    items: [
      { text: 'Ledger', icon: BookOpen, path: '/ledger' },
      { text: 'Inventory', icon: Boxes, path: '/inventory' },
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
      { text: 'Switch Company', icon: ArrowLeftRight, path: '/switch-company' },
      { text: 'Settings', icon: Settings, path: '/settings' },
    ],
  },
];

function isCurrent(path, pathname) {
  return path === '/invoices'
    ? pathname === path || (/^\/invoices\/[^/]+$/.test(pathname) && pathname !== '/invoices/new')
    : pathname === path;
}

export function workspacePageName(pathname) {
  if (pathname.startsWith('/invoices/') && pathname !== '/invoices/new') return 'Invoice details';
  return NAV_SECTIONS.flatMap(section => section.items).find(item => item.path === pathname)?.text || '';
}

export default function Sidebar({ open, onToggle, ambient, onAmbientToggle }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [appVersion, setAppVersion] = React.useState('');
  const activeGroup = NAV_SECTIONS.slice(2).find(section =>
    section.items.some(item => isCurrent(item.path, location.pathname)))?.title;
  const [openGroup, setOpenGroup] = React.useState(activeGroup);
  React.useEffect(() => { setOpenGroup(activeGroup); }, [location.pathname, activeGroup]);

  React.useEffect(() => {
    window.electronAPI?.getAppVersion?.().then((v) => setAppVersion(String(v || ''))).catch(() => {});
  }, []);

  const go = (path) => {
    if (location.pathname !== path) navigate(path);
    if (window.matchMedia('(max-width: 760px)').matches) onToggle();
  };

  if (!open) return null;

  return (
    <aside id="workspace-sidebar" className="sidebar">
      <button type="button" className="sidebar-brand" onClick={() => go('/')} aria-label="Invoix dashboard">
        <img className="sidebar-logo" src={brandIcon} alt="" width={31} height={31} />
        <span className="sidebar-brand-name">Invoix</span>
      </button>
      <nav className="sidebar-nav" aria-label="Workspace">
        {NAV_SECTIONS.map((section, index) => {
          const alwaysOpen = index < 2;
          const expanded = alwaysOpen || openGroup === section.title;
          const groupId = 'sidebar-group-' + index;
          return <div className="sidebar-group" key={section.title}>
            {alwaysOpen ? <div className="nav-section">{section.title}</div> :
              <button type="button" className="sidebar-disclosure" aria-expanded={expanded} aria-controls={groupId}
                onClick={() => setOpenGroup(expanded ? undefined : section.title)}>
                {section.title}<ChevronDown size={14} aria-hidden="true" />
              </button>}
            <div id={groupId} hidden={!expanded}>
              {section.items.map(({ text, icon: Icon, path }) => {
                const active = isCurrent(path, location.pathname);
                return <button key={path} type="button" onClick={() => go(path)}
                  className={`nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                  <Icon size={16} aria-hidden="true" />{text}
                </button>;
              })}
            </div>
          </div>;
        })}
      </nav>
      <div className="sidebar-foot">
        <button type="button" className="atelier-ambient" onClick={onAmbientToggle} aria-pressed={ambient}><Sun size={16} />Ambient light<span className="atelier-switch" /></button>
        <div className="sidebar-status-row">
          {/* A permanent green dot claimed "healthy" even when backups were
              paused, locked or conflicting. The header owns real health. */}
          <span className="live-dot" style={{ background: 'var(--stone-light)', boxShadow: 'none' }} title="Your books are stored locally in an encrypted SQLite database" />
          <span>Local-first ledger</span>
        </div>
        <div className="sidebar-ver-row">
          <span>v{appVersion || packagedVersion}</span>
          <span className="sidebar-ver-sep">·</span>
          <kbd className="sidebar-kbd" title="Global search shortcut">Ctrl+K</kbd>
        </div>
      </div>
    </aside>
  );
}
