import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, FileText, Users, Package, Scale, BookOpen, BarChart3,
  Settings, Building2, Plus, ArrowRight, CornerDownLeft, X, Layers
} from 'lucide-react';

const STATIC_COMMANDS = [
  // Navigation
  { id: 'nav:dashboard', label: 'Go to Dashboard', group: 'Navigation', icon: BarChart3, path: '/' },
  { id: 'nav:invoices', label: 'Go to Invoices', group: 'Navigation', icon: FileText, path: '/invoices' },
  { id: 'nav:new-invoice', label: 'Create New Invoice', group: 'Navigation', icon: Plus, path: '/invoices/new' },
  { id: 'nav:accounting', label: 'Go to Accounting & Vouchers', group: 'Navigation', icon: Scale, path: '/accounting' },
  { id: 'nav:ledger', label: 'Go to General Ledger', group: 'Navigation', icon: BookOpen, path: '/ledger' },
  { id: 'nav:tax-units', label: 'Manage Tax Units & Multi-GSTIN', group: 'Navigation', icon: Building2, path: '/tax-units' },
  { id: 'nav:gst-reports', label: 'Go to GST Returns & Reports', group: 'Navigation', icon: BarChart3, path: '/gst-reports' },
  { id: 'nav:customers', label: 'Manage Customers', group: 'Navigation', icon: Users, path: '/customers' },
  { id: 'nav:products', label: 'Manage Products', group: 'Navigation', icon: Package, path: '/products' },
  { id: 'nav:settings', label: 'Application Settings', group: 'Navigation', icon: Settings, path: '/settings' },

  // 25 Reports
  { id: 'rep:trial-balance', label: 'Report: Trial Balance', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=trial-balance' },
  { id: 'rep:balance-sheet', label: 'Report: Balance Sheet', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=balance-sheet' },
  { id: 'rep:profit-and-loss', label: 'Report: Profit & Loss (P&L)', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=profit-and-loss' },
  { id: 'rep:cash-and-bank', label: 'Report: Cash & Bank Summary', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=cash-and-bank' },
  { id: 'rep:cash-flow', label: 'Report: Cash Flow Statement', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=cash-flow' },
  { id: 'rep:day-book', label: 'Report: Day Book', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=day-book' },
  { id: 'rep:sales-register', label: 'Report: Sales Register', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=sales-register' },
  { id: 'rep:purchase-register', label: 'Report: Purchase Register', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=purchase-register' },
  { id: 'rep:outstanding', label: 'Report: Outstanding & Ageing', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=outstanding' },
  { id: 'rep:bank-reconciliation', label: 'Report: Bank Reconciliation', group: 'Reports', icon: Layers, path: '/accounting?tab=recon' },
  { id: 'rep:audit-trail', label: 'Report: Audit Trail Log', group: 'Reports', icon: Layers, path: '/accounting?tab=audit' },
  { id: 'rep:pdc-register', label: 'Report: PDC Cheque Register', group: 'Reports', icon: Layers, path: '/accounting?tab=pdc' },
  { id: 'rep:stock-summary', label: 'Report: Stock Summary', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=stock-summary' },
  { id: 'rep:stock-ageing', label: 'Report: Stock Ageing Analysis', group: 'Reports', icon: Layers, path: '/accounting?tab=reports&report=stock-ageing' },
  { id: 'rep:gstr1', label: 'Report: GSTR-1 Return', group: 'Reports', icon: Layers, path: '/gst-reports?tab=gstr1' },
  { id: 'rep:gstr3b', label: 'Report: GSTR-3B Return', group: 'Reports', icon: Layers, path: '/gst-reports?tab=gstr3b' },
  { id: 'rep:gstr2a', label: 'Report: GSTR-2A Auto-Reconciliation', group: 'Reports', icon: Layers, path: '/gst-reports?tab=gstr2a' },
];

export default function CommandPalette({ isOpen, onClose }) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [globalResults, setGlobalResults] = useState(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setGlobalResults(null);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Keep active option in view during keyboard navigation
  useEffect(() => {
    if (listRef.current && listRef.current.children[selectedIndex]) {
      listRef.current.children[selectedIndex].scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  // Global search debounced
  useEffect(() => {
    if (!query.trim() || !window.electronAPI?.searchGlobal) {
      setGlobalResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const companyId = Number(localStorage.getItem('activeCompanyId') || 1);
        const res = await window.electronAPI.searchGlobal(companyId, query);
        setGlobalResults(res);
      } catch (e) {
        setGlobalResults(null);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [query]);

  // Build combined items
  const filteredCommands = query.trim()
    ? STATIC_COMMANDS.filter(c =>
        c.label.toLowerCase().includes(query.toLowerCase()) ||
        c.group.toLowerCase().includes(query.toLowerCase()) ||
        c.id.toLowerCase().includes(query.toLowerCase())
      )
    : STATIC_COMMANDS;

  const combinedItems = [...filteredCommands];

  if (globalResults) {
    if (globalResults.vouchers?.length) {
      for (const v of globalResults.vouchers) {
        combinedItems.push({
          id: `voucher:${v.id}`,
          label: `Voucher #${v.voucher_no} - ₹${v.grand_total} (${v.voucher_type_name || 'Voucher'})`,
          group: 'Vouchers',
          icon: Scale,
          path: `/accounting?voucherId=${v.id}`,
          sub: v.narration || v.voucher_date
        });
      }
    }
    if (globalResults.customers?.length) {
      for (const c of globalResults.customers) {
        combinedItems.push({
          id: `customer:${c.id}`,
          label: `${c.name} (GSTIN: ${c.gstin || 'Unregistered'})`,
          group: 'Customers',
          icon: Users,
          path: `/customers?id=${c.id}`,
          sub: c.phone || c.email
        });
      }
    }
    if (globalResults.products?.length) {
      for (const p of globalResults.products) {
        combinedItems.push({
          id: `product:${p.id}`,
          label: `${p.name} - ₹${p.price} (HSN: ${p.hsn_code || '-'})`,
          group: 'Products',
          icon: Package,
          path: `/products?id=${p.id}`,
          sub: p.description
        });
      }
    }
    if (globalResults.ledgers?.length) {
      for (const l of globalResults.ledgers) {
        combinedItems.push({
          id: `ledger:${l.id}`,
          label: `${l.name} (${l.kind || 'GENERAL'})`,
          group: 'Ledgers',
          icon: BookOpen,
          path: `/ledger?ledgerId=${l.id}`,
          sub: `Opening Balance: ₹${l.opening_balance || 0}`
        });
      }
    }
  }

  // Keyboard navigation
  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev < combinedItems.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => (prev > 0 ? prev - 1 : combinedItems.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (combinedItems[selectedIndex]) {
        executeItem(combinedItems[selectedIndex]);
      }
    }
  };

  const executeItem = (item) => {
    onClose();
    if (item.path) {
      navigate(item.path);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Universal search"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="palette-search">
          <Search size={20} />
          <input
            ref={inputRef}
            type="text"
            className="palette-input"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Type a report, party, invoice, product, or command… (Esc to close)"
            aria-label="Search commands, records and reports"
          />
          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm" aria-label="Close search">
            <X size={16} />
          </button>
        </div>

        <div className="palette-results" ref={listRef} role="listbox" aria-label="Search results">
          {combinedItems.length === 0 ? (
            <div className="palette-empty">
              No matching commands, records or reports found for “{query}”.
            </div>
          ) : (
            combinedItems.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const Icon = item.icon || ArrowRight;
              return (
                <div
                  key={item.id}
                  role="option"
                  aria-selected={isSelected}
                  className={`palette-item ${isSelected ? 'is-selected' : ''}`.trim()}
                  onClick={() => executeItem(item)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                >
                  <div className="palette-item-main">
                    <div className="palette-icon">
                      <Icon size={16} />
                    </div>
                    <div className="palette-text">
                      <div className="palette-label">{item.label}</div>
                      {item.sub && <div className="palette-sub">{item.sub}</div>}
                    </div>
                  </div>

                  <div className="palette-side">
                    <span className="palette-group">{item.group}</span>
                    {isSelected && <CornerDownLeft size={14} color="var(--accent)" />}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="palette-footer">
          <div>
            <span><kbd className="palette-kbd">↑↓</kbd> Navigate</span>
            <span><kbd className="palette-kbd">↵</kbd> Select</span>
            <span><kbd className="palette-kbd">Esc</kbd> Dismiss</span>
          </div>
          <span>Invoix Universal Search</span>
        </div>
      </div>
    </div>
  );
}
