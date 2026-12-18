import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Menu, Building2, Search, Sun, Moon, Globe, ChevronDown } from 'lucide-react';
import { useThemeMode } from '../contexts/ThemeContext';
import ProposalReviewModal from './ProposalReviewModal';
import { workspacePageName } from './Sidebar';
import { brandIcon } from '../lib/brandIcons';

export default function Header({ onMenuClick, sidebarOpen = true }) {
  const navigate = useNavigate();
  const pageName = workspacePageName(useLocation().pathname);
  const [company, setCompany] = useState(null);
  const [health, setHealth] = useState(null);
  const [pendingProposalsCount, setPendingProposalsCount] = useState(0);
  const [proposalModalOpen, setProposalModalOpen] = useState(false);
  const previousPendingRef = useRef(null);
  const proposalModalOpenRef = useRef(false);
  proposalModalOpenRef.current = proposalModalOpen;
  const { darkMode, toggleDarkMode } = useThemeMode() || {};

  const loadProposals = useCallback(async () => {
    try {
      if (!window.electronAPI?.driveListProposals) return;
      const res = await window.electronAPI.driveListProposals();
      if (res?.success) {
        const pending = (res.proposals || []).filter((p) => p.status === 'pending');
        setPendingProposalsCount(pending.length);
        // A newly arrived web proposal asks the user to review it, but a
        // pre-existing backlog at startup only shows the badge.
        if (
          previousPendingRef.current !== null &&
          pending.length > previousPendingRef.current &&
          !proposalModalOpenRef.current
        ) {
          setProposalModalOpen(true);
        }
        previousPendingRef.current = pending.length;
      }
    } catch (e) {}
  }, []);

  useEffect(() => {
    const load = async () => {
      const storedId = localStorage.getItem('activeCompanyId');
      if (!storedId) {
        setCompany(null);
      } else {
        try {
          const c = await window.electronAPI?.getCompany(storedId);
          setCompany(c || null);
        } catch (e) {
          setCompany(null);
        }
      }
      try {
        if (window.electronAPI?.getBackupHealth) {
          const h = await window.electronAPI.getBackupHealth();
          setHealth(h || null);
        }
      } catch (e) {}
      await loadProposals();
    };
    load();
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [loadProposals]);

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
      <div className="topbar-identity">
        <button type="button" onClick={onMenuClick} className="topbar-control" aria-label="Toggle menu" aria-expanded={sidebarOpen} aria-controls="workspace-sidebar">
          <Menu size={16} />
        </button>
        {!sidebarOpen && <img className="topbar-logo" src={brandIcon} alt="Invoix" width={20} height={20} />}
        <div className="workspace-breadcrumb">
          <span>Billing workspace</span><span className="breadcrumb-sep" aria-hidden="true">/</span>
          <strong aria-current="page">{pageName}</strong>
        </div>
      </div>

      <div className="topbar-actions">
        {/* Command Palette Button */}
        <button
          type="button"
          onClick={openPalette}
          className="topbar-search"
          title="Open Command Palette (Ctrl+K)"
          aria-label="Search or jump to a page"
        >
          <Search size={14} />
          <span>Search or jump to…</span>
          <kbd className="topbar-kbd">Ctrl+K</kbd>
        </button>

        {/* Quick Theme Toggle */}
        <button
          type="button"
          onClick={toggleDarkMode}
          className="topbar-control topbar-theme-toggle"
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
            className="topbar-proposals"
            aria-label={`Review ${pendingProposalsCount} pending web edits`}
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
          onClose={() => {
            setProposalModalOpen(false);
            // A rejected proposal is also resolved: recount instead of
            // decrementing only on accept.
            loadProposals();
          }}
          onApplied={() => {
            loadProposals();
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
