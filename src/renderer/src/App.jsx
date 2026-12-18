import React, { useState, useEffect } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import ErrorBoundary from './components/ErrorBoundary';
import Layout from './components/Layout';
import StartupErrorScreen from './components/StartupErrorScreen';
import CommandPalette from './components/CommandPalette';
import Dashboard from './pages/Dashboard';
import Customers from './pages/Customers';
import Products from './pages/Products';
import Invoices from './pages/Invoices';
import NewInvoice from './pages/NewInvoice';
import InvoiceView from './pages/InvoiceView';
import Ledger from './pages/Ledger';
import Accounting from './pages/Accounting';
import TaxUnits from './pages/TaxUnits';
import GstReports from './pages/GstReports';
import Approvals from './pages/Approvals';
import Settings from './pages/Settings';
import Inventory from './pages/Inventory';
import Platform from './pages/Platform';
import Insights from './pages/Insights';
import FastBilling from './pages/FastBilling';
import BackupCentre from './pages/BackupCentre';
import ImportWizard from './pages/ImportWizard';
import RecurringInvoices from './pages/RecurringInvoices';
import Collections from './pages/Collections';
import CompanySwitcher from './pages/CompanySwitcher';
import { AlertCircle, CheckCircle, Trash2 } from 'lucide-react';
import ConfirmDialog from './components/ConfirmDialog';

function RequireCompany({ children }) {
  // No async work is needed: the flag is synchronous. The old one-tick
  // "ready" state only produced a blank flash on every launch.
  const hasSession = sessionStorage.getItem('companySelected') === 'true';
  if (!hasSession) return <Navigate to="/switch-company" replace />;
  return children;
}

function NotFound() {
  return (
    <div className="card card-pad" style={{ margin: 24 }}>
      <h2 style={{ marginTop: 0 }}>Page not found</h2>
      <p style={{ color: 'var(--stone)' }}>This screen does not exist. It may have been removed or the link is out of date.</p>
      <a className="btn btn-primary" href="#/">Go to Dashboard</a>
    </div>
  );
}

export default function App() {
  const [startupState, setStartupState] = useState(null);
  const [pendingWrites, setPendingWrites] = useState([]);
  const [confirmDiscardWrites, setConfirmDiscardWrites] = useState(false);
  const [dismissedHeal, setDismissedHeal] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    (async () => {
      try {
        const state = await window.electronAPI?.getStartupState();
        if (state) setStartupState(state);
      } catch (e) {}

      // Crash route restoration (§Wave 0, Item 5)
      try {
        const crashRoute = sessionStorage.getItem('crashRoute');
        if (crashRoute && crashRoute !== '/' && crashRoute !== location.pathname) {
          sessionStorage.removeItem('crashRoute');
          navigate(crashRoute);
        }
      } catch (e) {}
    })();
  }, []);

  // Recovered writes belong to the ACTIVE company. Re-read on every
  // navigation so switching company cannot show (or discard) another
  // company's queue.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const companyId = Number(localStorage.getItem('activeCompanyId')) || 1;
        const writes = await window.electronAPI?.listPendingWrites(companyId);
        if (!cancelled) setPendingWrites(Array.isArray(writes) ? writes : []);
      } catch (e) {
        if (!cancelled) setPendingWrites([]);
      }
    })();
    return () => { cancelled = true; };
  }, [location.pathname]);

  // Global shortcut Ctrl+K / Cmd+K and custom event listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setCommandPaletteOpen(prev => !prev);
      }
    };
    const handleCustomOpen = () => setCommandPaletteOpen(true);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('open-command-palette', handleCustomOpen);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('open-command-palette', handleCustomOpen);
    };
  }, []);

  const handleDiscardWrites = async () => {
    for (const w of pendingWrites) {
      await window.electronAPI?.discardPendingWrite(w.id);
    }
    setPendingWrites([]);
    setConfirmDiscardWrites(false);
  };

  if (startupState?.error) {
    return <StartupErrorScreen error={startupState.error} />;
  }

  return (
    <ErrorBoundary>
      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
      />

      {/* Self-heal announcement banner (§Wave 0, Item 3) */}
      {startupState?.selfHealNotice && !dismissedHeal && (
        <div style={{
          backgroundColor: 'var(--paper-3)',
          borderBottom: '1px solid var(--line)',
          color: 'var(--info-ink)',
          padding: '8px 16px',
          fontSize: 13,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          zIndex: 10000
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle size={16} color="var(--info-ink)" />
            <span>
              <b>Database Self-Healed:</b> The active database was automatically restored from healthy backup generation{' '}
              <code style={{ fontFamily: 'monospace' }}>{startupState.selfHealNotice.restoredFrom}</code>.
            </span>
          </div>
          <button
            className="btn btn-ghost btn-sm"
            style={{ padding: '2px 8px', fontSize: 12 }}
            onClick={() => setDismissedHeal(true)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Recovered unsaved entries banner (§Wave 0, Item 14) */}
      {pendingWrites.length > 0 && (
        <div style={{
          backgroundColor: 'var(--accent-soft)',
          borderBottom: '1px solid var(--accent)',
          color: 'var(--warn-ink)',
          padding: '8px 16px',
          fontSize: 13,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          zIndex: 9999
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} color="var(--accent-dark)" />
            <span>
              <b>Unsent Work Recovered:</b> {pendingWrites.length} voucher write(s) survived application restart.
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-primary btn-sm"
              style={{ padding: '2px 10px', fontSize: 12 }}
              onClick={() => navigate('/accounting')}
            >
              Review Entries
            </button>
            <button
              className="btn btn-ghost btn-sm"
              style={{ padding: '2px 8px', fontSize: 12, color: 'var(--danger)' }}
              onClick={() => setConfirmDiscardWrites(true)}
            >
              <Trash2 size={12} /> Discard
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDiscardWrites}
        title="Discard recovered entries?"
        message={`${pendingWrites.length} recovered voucher write(s) will be permanently deleted. This cannot be undone.`}
        confirmLabel="Discard permanently"
        danger
        onConfirm={handleDiscardWrites}
        onCancel={() => setConfirmDiscardWrites(false)}
      />

      <Routes>
        <Route path="/switch-company" element={<CompanySwitcher />} />
        <Route path="/*" element={
          <RequireCompany>
            <Layout />
          </RequireCompany>
        }>
          <Route index element={<Dashboard />} />
          <Route path="customers" element={<Customers />} />
          <Route path="products" element={<Products />} />
          <Route path="invoices" element={<Invoices />} />
          <Route path="invoices/new" element={<NewInvoice />} />
          <Route path="fast-billing" element={<FastBilling />} />
          <Route path="invoices/:id" element={<InvoiceView />} />
          <Route path="ledger" element={<Ledger />} />
          <Route path="accounting" element={<Accounting />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="tax-units" element={<TaxUnits />} />
          <Route path="gst-reports" element={<GstReports />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="backup-centre" element={<BackupCentre />} />
          <Route path="import" element={<ImportWizard />} />
          <Route path="recurring" element={<RecurringInvoices />} />
          <Route path="collections" element={<Collections />} />
          <Route path="settings" element={<Settings />} />
          <Route path="platform" element={<Platform />} />
          <Route path="insights" element={<Insights />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}
