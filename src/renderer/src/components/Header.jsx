import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, Building2, Search, Sun, Moon, Globe, ChevronDown } from 'lucide-react';
import { useThemeMode } from '../contexts/ThemeContext';
import ProposalReviewModal from './ProposalReviewModal';
import { getActiveBrandIcon, BRAND_ICONS } from '../lib/brandIcons';

export default function Header({ onMenuClick, sidebarOpen = true }) {
  const navigate = useNavigate();
  const [company, setCompany] = useState(null);
  const [health, setHealth] = useState(null);
  const [pendingProposalsCount, setPendingProposalsCount] = useState(0);
  const [proposalModalOpen, setProposalModalOpen] = useState(false);
  const [activeScheme, setActiveScheme] = useState(() => (typeof localStorage !== 'undefined' && localStorage.getItem('invoixAppIcon')) || 'blue-gradient');
  const { darkMode, toggleDarkMode } = useThemeMode() || {};

  useEffect(() => {
    const onIconChanged = (e) => {
      const next = e?.detail || localStorage.getItem('invoixAppIcon') || 'blue-gradient';
      setActiveScheme(next);
    };
    window.addEventListener('invoix-icon-changed', onIconChanged);
    return () => window.removeEventListener('invoix-icon-changed', onIconChanged);
  }, []);

  useEffect(() => {
    const load = async () => {
      const storedId = localStorage.getItem('activeCompanyId');
      if (!storedId) {
        setCompany(null);
      } else {
        const c = await window.electronAPI?.getCompany(storedId);
        setCompany(c || null);
      }
      try {
        if (window.electronAPI?.getBackupHealth) {
          const h = await window.electronAPI.getBackupHealth();
          setHealth(h || null);
        }
      } catch (e) {}

      try {
        if (window.electronAPI?.driveListProposals) {
          const res = await window.electronAPI.driveListProposals();
          if (res?.success) {
            const pending = (res.proposals || []).filter((p) => p.status === 'pending');
            setPendingProposalsCount(pending.length);
          }
        }
      } catch (e) {}
    };
    load();
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, []);

  const dotColor = health?.status === 'green'
    ? 'var(--success)'
    : health?.status === 'amber'
      ? 'var(--accent)'
      : 'var(--danger)';

  const openPalette = () => {
    window.dispatchEvent(new CustomEvent('open-command-palette'));
  };

  return (
    <header className="topbar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={onMenuClick} className="btn btn-ghost btn-sm" style={{ padding: 6, borderRadius: 8 }} aria-label="Toggle menu">
          <Menu size={16} />
        </button>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, color: 'var(--ink)' }}>
          <img src={BRAND_ICONS[activeScheme] || getActiveBrandIcon()} alt="Invoix" style={{ width: 18, height: 18, borderRadius: 4, objectFit: 'contain' }} /> Invoix
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {/* Command Palette Button */}
        <button
          type="button"
          onClick={openPalette}
          className="topbar-search"
          title="Open Command Palette (Ctrl+K)"
        >
          <Search size={14} />
          <span>Search or jump to…</span>
          <kbd className="topbar-kbd">Ctrl+K</kbd>
        </button>

        {/* Quick Theme Toggle */}
        <button
          type="button"
          onClick={toggleDarkMode}
          className="icon-btn"
          style={{ width: 32, height: 32, borderRadius: 8 }}
          title={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {darkMode ? <Sun size={14} /> : <Moon size={14} />}
        </button>

        {/* Web Proposals Review Button */}
        {pendingProposalsCount > 0 && (
          <button
            type="button"
            onClick={() => setProposalModalOpen(true)}
            className="btn btn-sm"
            style={{
              padding: '4px 10px',
              fontSize: 12,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'var(--accent-soft)',
              color: 'var(--accent-dark, var(--accent))',
              border: '1px solid var(--accent)',
              borderRadius: 999,
              cursor: 'pointer',
            }}
            title="Review pending edits from the web portal"
          >
            <Globe size={13} style={{ color: 'var(--accent)' }} />
            <span>
              {pendingProposalsCount} Web Edit{pendingProposalsCount > 1 ? 's' : ''}
            </span>
          </button>
        )}

        <ProposalReviewModal
          open={proposalModalOpen}
          onClose={() => setProposalModalOpen(false)}
          onApplied={() => {
            setPendingProposalsCount((c) => Math.max(0, c - 1));
          }}
        />

        {company && (
          <button
            type="button"
            onClick={() => navigate('/switch-company')}
            className="topbar-company-pill"
            title="Active company ledger. Click to switch company."
          >
            <span
              className="backup-health-dot"
              title={health?.tooltip || 'Backup health'}
              aria-label={health?.tooltip || 'Backup health'}
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                backgroundColor: dotColor,
                display: 'inline-block',
                boxShadow: `0 0 4px ${dotColor}`,
              }}
            />
            <Building2 size={13} style={{ color: 'var(--accent)' }} />
            <span className="topbar-company-name">{company.name}</span>
            {company?.gstin && (
              <span className="topbar-company-gstin">
                {company.gstin}
              </span>
            )}
            <ChevronDown size={12} style={{ color: 'var(--stone)' }} />
          </button>
        )}
      </div>
    </header>
  );
}
