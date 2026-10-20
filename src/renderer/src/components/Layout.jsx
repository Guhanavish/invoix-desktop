import React, { useState } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';

export default function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  return (
    <div className="app-shell">
      <Sidebar open={sidebarOpen} />
      <div className="main">
        <Header onMenuClick={() => setSidebarOpen(!sidebarOpen)} />
        <div className="content"><Outlet /></div>
      </div>
    </div>
  );
}
