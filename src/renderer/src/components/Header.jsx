import React, { useState, useEffect } from 'react';
import { Menu, Building2, Receipt } from 'lucide-react';

export default function Header({ onMenuClick }) {
  const [company, setCompany] = useState(null);
  useEffect(() => {
    const load = async () => {
      const storedId = localStorage.getItem('activeCompanyId');
      if (!storedId) { setCompany(null); return; }
      const c = await window.electronAPI?.getCompany(storedId);
      setCompany(c || null);
    };
    load();
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, []);
  return (
    <header className="topbar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={onMenuClick} className="btn btn-ghost btn-sm" style={{ padding: 6, borderRadius: 8 }} aria-label="Toggle menu">
          <Menu size={16} />
        </button>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, color: 'var(--ink)' }}>
          <Receipt size={16} style={{ color: 'var(--accent)' }} /> Invoix
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {company && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', background: 'var(--accent-soft)', border: '1px solid var(--line-strong)', borderRadius: 999, fontSize: 12, fontWeight: 600 }}>
            <Building2 size={14} /> {company.name}
          </span>
        )}
        {company?.gstin && <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--stone-light)' }}>GSTIN: {company.gstin}</span>}
      </div>
    </header>
  );
}
