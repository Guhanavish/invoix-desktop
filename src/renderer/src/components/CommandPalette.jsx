import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, FileText, Users, Package, Scale, BookOpen, BarChart3,
  Settings, Building2, Plus, ArrowRight, CornerDownLeft, X, Layers
} from 'lucide-react';
import { NAV_SECTIONS } from './Sidebar';

// Navigation is generated from the real route table so a new page cannot be
// forgotten here (the old hand-written list covered 10 of 19 destinations).
const NAV_COMMANDS = NAV_SECTIONS.flatMap((section) =>
  section.items.map((item) => ({
    id: `nav:${item.path}`,
    label: `Go to ${item.text}`,
    group: 'Navigation',
    icon: item.icon,
    path: item.path,
  }))
);

const REPORT_COMMANDS = [
  { id: 'rep:trial-balance', label: 'Report: Trial Balance', path: '/accounting?tab=reports&report=trial-balance' },
  { id: 'rep:balance-sheet', label: 'Report: Balance Sheet', path: '/accounting?tab=reports&report=balance-sheet' },
  { id: 'rep:profit-and-loss', label: 'Report: Profit & Loss (P&L)', path: '/accounting?tab=reports&report=profit-and-loss' },
  { id: 'rep:cash-and-bank', label: 'Report: Cash & Bank Summary', path: '/accounting?tab=reports&report=cash-and-bank' },
  { id: 'rep:cash-flow', label: 'Report: Cash Flow Statement', path: '/accounting?tab=reports&report=cash-flow' },
  { id: 'rep:day-book', label: 'Report: Day Book', path: '/accounting?tab=reports&report=day-book' },
  { id: 'rep:sales-register', label: 'Report: Sales Register', path: '/accounting?tab=reports&report=sales-register' },
  { id: 'rep:purchase-register', label: 'Report: Purchase Register', path: '/accounting?tab=reports&report=purchase-register' },
  { id: 'rep:outstanding', label: 'Report: Outstanding & Ageing', path: '/accounting?tab=reports&report=outstanding' },
  { id: 'rep:bank-reconciliation', label: 'Report: Bank Reconciliation', path: '/accounting?tab=recon' },
  { id: 'rep:audit-trail', label: 'Report: Audit Trail Log', path: '/accounting?tab=audit' },
  { id: 'rep:pdc-register', label: 'Report: PDC Cheque Register', path: '/accounting?tab=pdc' },
  { id: 'rep:stock-summary', label: 'Report: Stock Summary', path: '/accounting?tab=reports&report=stock-summary' },
  { id: 'rep:stock-ageing', label: 'Report: Stock Ageing Analysis', path: '/accounting?tab=reports&report=stock-ageing' },
  { id: 'rep:gstr1', label: 'Report: GSTR-1 Return', path: '/gst-reports?tab=gstr1' },
  { id: 'rep:gstr3b', label: 'Report: GSTR-3B Return', path: '/gst-reports?tab=gstr3b' },
  { id: 'rep:gstr2a', label: 'Report: GSTR-2A Auto-Reconciliation', path: '/gst-reports?tab=gstr2a' },
].map((r) => ({ ...r, group: 'Reports', icon: Layers }));

const STATIC_COMMANDS = [...NAV_COMMANDS, ...REPORT_COMMANDS];

const money = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function CommandPalette({ isOpen, onClose }) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [globalResults, setGlobalResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const paletteRef = useRef(null);
  const previousFocus = useRef(null);
  const requestId = useRef(0);
  const navigate = useNavigate();

  useEffect(() => {
    if (isOpen) {
      previousFocus.current = document.activeElement;
      setQuery('');
      setSelectedIndex(0);
      setGlobalResults(null);
      setSearchError('');
      setTimeout(() => inputRef.current?.focus(), 0);
    } else if (previousFocus.current && typeof previousFocus.current.focus === 'function') {
      previousFocus.current.focus();
      previousFocus.current = null;
    }
  }, [isOpen]);

  // Keep the active option in view during keyboard navigation.
  useEffect(() => {
    if (listRef.current && listRef.current.children[selectedIndex]) {
      listRef.current.children[selectedIndex].scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  // Global search, debounced and sequence-guarded so a slow earlier response
  // can never overwrite results for a newer query.
  useEffect(() => {
    const q = query.trim();
    if (!q || !window.electronAPI?.searchGlobal) {
      setGlobalResults(null);
      setSearching(false);
      setSearchError('');
      return undefined;
    }
    const id = ++requestId.current;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const companyId = Number(localStorage.getItem('activeCompanyId') || 1);
        const res = await window.electronAPI.searchGlobal(companyId, q);
        if (requestId.current !== id) return;
        setGlobalResults(res || null);
        setSearchError('');
      } catch (e) {
        if (requestId.current !== id) return;
        setGlobalResults(null);
        setSearchError('Search failed. Check that the database is available and try again.');
      } finally {
        if (requestId.current === id) setSearching(false);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [query]);

  const combinedItems = useMemo(() => {
    const lowered = query.trim().toLowerCase();
    const commands = lowered
      ? STATIC_COMMANDS.filter((c) =>
          c.label.toLowerCase().includes(lowered) || c.group.toLowerCase().includes(lowered) || c.id.toLowerCase().includes(lowered)
        )
      : STATIC_COMMANDS;
    const items = [...commands];
    const seen = new Set(items.map((i) => i.id));

    const push = (entry) => {
      if (seen.has(entry.id)) return;
      seen.add(entry.id);
      items.push(entry);
    };

    if (globalResults) {
      for (const v of globalResults.vouchers || []) {
        push({
          id: `voucher:${v.id}`,
          label: `Voucher #${v.voucher_no} - ₹${money(v.grand_total)} (${v.voucher_type_name || 'Voucher'})`,
          group: 'Vouchers',
          icon: Scale,
          path: `/accounting?voucherId=${v.id}`,
          sub: v.narration || v.voucher_date,
        });
      }
      for (const c of globalResults.customers || []) {
        push({
          id: `customer:${c.id}`,
          label: `${c.name} (GSTIN: ${c.gstin || 'Unregistered'})`,
          group: 'Customers',
          icon: Users,
          path: `/customers?id=${c.id}`,
          sub: c.phone || c.email,
        });
      }
      for (const p of globalResults.products || []) {
        push({
          id: `product:${p.id}`,
          label: `${p.name} - ₹${money(p.price)} (HSN: ${p.hsn_code || '-'})`,
          group: 'Products',
          icon: Package,
          path: `/products?id=${p.id}`,
          sub: p.description,
        });
      }
      for (const l of globalResults.ledgers || []) {
        push({
          id: `ledger:${l.id}`,
          label: `${l.name} (${l.kind || 'GENERAL'})`,
          group: 'Ledgers',
          icon: BookOpen,
          path: `/ledger?ledgerId=${l.id}`,
          sub: `Opening Balance: ₹${money(l.opening_balance)}`,
        });
      }
      for (const r of globalResults.reports || []) {
        push({
          id: `report:${r.id}`,
          label: r.label,
          group: 'Reports',
          icon: Layers,
          path: `/accounting?tab=reports&report=${encodeURIComponent(r.id)}`,
          sub: r.group,
        });
      }
    }
    return items;
  }, [query, globalResults]);

  const executeItem = (item) => {
    onClose();
    if (item?.path) navigate(item.path);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      // Trap focus inside the dialog while it is open.
      const nodes = paletteRef.current?.querySelectorAll('input, button, [tabindex]:not([tabindex="-1"])');
      if (!nodes || nodes.length === 0) return;
      const list = Array.from(nodes);
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (combinedItems.length ? (prev < combinedItems.length - 1 ? prev + 1 : 0) : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (combinedItems.length ? (prev > 0 ? prev - 1 : combinedItems.length - 1) : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (combinedItems[selectedIndex]) executeItem(combinedItems[selectedIndex]);
    }
  };

  if (!isOpen) return null;

  const optionId = (idx) => `palette-option-${idx}`;

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Universal search"
        ref={paletteRef}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="palette-search">
          <Search size={20} />
          <input
            ref={inputRef}
            type="text"
            className="palette-input"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setSelectedIndex(0); }}
            onKeyDown={handleKeyDown}
            placeholder="Type a report, party, invoice, product, or command… (Esc to close)"
            aria-label="Search commands, records and reports"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={combinedItems[selectedIndex] ? optionId(selectedIndex) : undefined}
          />
          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm" aria-label="Close search">
            <X size={16} />
          </button>
        </div>

        <div className="palette-results" ref={listRef} id="palette-results" role="listbox" aria-label="Search results">
          {searching && <div className="palette-empty" role="status">Searching…</div>}
          {searchError && !searching && <div className="palette-empty" role="alert">{searchError}</div>}
          {!searching && !searchError && combinedItems.length === 0 && (
            <div className="palette-empty">
              No matching commands, records or reports found for “{query}”.
            </div>
          )}
          {!searching && combinedItems.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            const Icon = item.icon || ArrowRight;
            return (
              <div
                key={item.id}
                id={optionId(idx)}
                role="option"
                aria-selected={isSelected}
                className={`palette-item ${isSelected ? 'is-selected' : ''}`.trim()}
                onClick={() => executeItem(item)}
                onMouseEnter={() => setSelectedIndex(idx)}
              >
                <div className="palette-item-main">
                  <div className="palette-icon"><Icon size={16} /></div>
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
          })}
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
