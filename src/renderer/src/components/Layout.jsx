import React, { useState, useRef } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';
export default function Layout() {
  const content = useRef(null);
  const [ambient, setAmbient] = useState(() => localStorage.getItem('invoixAmbientLight') !== 'off');
  const toggleAmbient = () => {
    setAmbient(value => !value);
  };
  React.useEffect(() => {
    localStorage.setItem('invoixAmbientLight', ambient ? 'on' : 'off');
  }, [ambient]);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [desktopNav, setDesktopNav] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const sidebarOpen = compact ? drawer : desktopNav;
  const toggleSidebar = () => compact ? setDrawer(value => !value) : setDesktopNav(value => !value);
  React.useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const resize = () => { setCompact(media.matches); setDrawer(false); };
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  React.useEffect(() => {
    if (!compact || !drawer) return;
    const sidebar = document.querySelector('#workspace-sidebar');
    (sidebar?.querySelector('[aria-current="page"]') || sidebar?.querySelector('button'))?.focus();
    const close = event => { if (event.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('keydown', close);
      document.querySelector('.topbar-control')?.focus();
    };
  }, [compact, drawer]);

  return <div className={`app-shell atelier-shell ${ambient ? '' : 'ambient-off'} ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>
      <button type="button" className="workspace-skip" onClick={() => content.current?.focus()}>Skip to workspace</button>
      <div className="atelier-atmosphere" aria-hidden="true"><i /><i /></div>
      <button type="button" className="atelier-nav-shade" hidden={!compact || !drawer} onClick={() => setDrawer(false)} aria-label="Close navigation" />
      <Sidebar ambient={ambient} onAmbientToggle={toggleAmbient} open={sidebarOpen} onToggle={toggleSidebar} />
      <div className="main" inert={compact && drawer}>
        <Header onMenuClick={toggleSidebar} sidebarOpen={sidebarOpen} />
        <main className="content" tabIndex={-1} ref={content}><Outlet /></main>
      </div>
    </div>;
}
