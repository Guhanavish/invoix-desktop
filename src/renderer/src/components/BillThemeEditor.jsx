import React, { useState, useEffect } from 'react';
import { GripVertical, Eye, EyeOff, Lock, RotateCcw, ChevronUp, ChevronDown, Check } from 'lucide-react';

// Bill theme editor: drag blocks to reorder, toggle visibility, pick colors.
//
// Two independent drafts live here:
//   - the company default (owned by Settings via `theme` / `onChange`) and
//   - a per-voucher-type template loaded from the main process.
// Selecting a voucher type never overwrites the company default, and pressing
// the global "Save Settings" only ever persists the company default.
//
// Color math is NOT re-implemented here. This component asks the main process
// (billTheme:tokens) for the real tokens, because src/main/services/bill-theme.js
// is the single canonical derivation used by the PDF generator. The web paper
// mirrors that algorithm in src/lib/billThemeTokens.js — but this preview can
// never drift from the PDF, because it reads the PDF's own output.

export function normalizeTheme(raw, meta) {
  const defs = (meta && meta.sections) || [];
  const fallback = {
    version: 1,
    accent: '#b45309',
    headerStyle: 'light',
    logoPosition: 'left',
    fontFamily: 'system',
    showHsn: true,
    showUnit: true,
    showDiscount: true,
    customTerms: '',
    customNotes: '',
    signatureLabel: 'Authorised signatory',
    sections: defs.map((d) => ({ id: d.id, visible: true })),
  };
  let obj = null;
  try {
    obj = typeof raw === 'string' ? JSON.parse(raw || '') : raw;
  } catch (e) {
    obj = null;
  }
  if (!obj || typeof obj !== 'object') return fallback;
  const accent = /^#[0-9a-fA-F]{6}$/.test(obj.accent || '') ? obj.accent : fallback.accent;
  const headerStyle = ['light', 'dark', 'accent'].includes(obj.headerStyle) ? obj.headerStyle : 'light';
  const logoPosition = ['left', 'right', 'center', 'none'].includes(obj.logoPosition) ? obj.logoPosition : 'left';
  const fontFamily = ['system', 'serif', 'mono'].includes(obj.fontFamily) ? obj.fontFamily : 'system';
  const showHsn = obj.showHsn !== false;
  const showUnit = obj.showUnit !== false;
  const showDiscount = obj.showDiscount !== false;
  const customTerms = typeof obj.customTerms === 'string' ? obj.customTerms.slice(0, 500) : '';
  const customNotes = typeof obj.customNotes === 'string' ? obj.customNotes.slice(0, 500) : '';
  const signatureLabel = (typeof obj.signatureLabel === 'string' && obj.signatureLabel.trim()) ? obj.signatureLabel.trim().slice(0, 100) : 'Authorised signatory';

  const locked = (meta && meta.locked) || [];
  const seen = new Set();
  const sections = [];
  if (Array.isArray(obj.sections)) {
    for (const s of obj.sections) {
      if (!s || !s.id || seen.has(s.id)) continue;
      if (!defs.some((d) => d.id === s.id)) continue;
      seen.add(s.id);
      sections.push({ id: s.id, visible: s.visible !== false });
    }
  }
  for (const d of defs) {
    if (!seen.has(d.id)) sections.push({ id: d.id, visible: true });
  }
  for (const s of sections) {
    if (locked.includes(s.id)) s.visible = true;
  }
  return {
    version: 1,
    accent,
    headerStyle,
    logoPosition,
    fontFamily,
    showHsn,
    showUnit,
    showDiscount,
    customTerms,
    customNotes,
    signatureLabel,
    sections,
  };
}

// Preview colors come from the main process (billTheme:tokens), which owns
// the canonical derivation. This local fallback only exists so the preview
// can render before the first IPC round-trip completes.
const FALLBACK_TOKENS = {
  accent: '#b45309', onAccent: '#ffffff', band: '#eeeeee', bandText: '#222222',
  title: '#b45309', rule: '#b45309', chipBg: '#b45309', chipText: '#ffffff',
  grandRule: '#b45309', label: '#b45309', tint: '#f8eee6',
  warn: '#d32f2f', ok: '#047857',
};

const BLOCK_LABEL = {
  header: 'Shop header', billTo: 'Bill-to & details', shipping: 'Shipping details',
  items: 'Items table', totals: 'Totals', words: 'Amount in words', tax: 'Tax breakup',
  bank: 'Bank details', declaration: 'Declaration', notes: 'Notes', footer: 'Footer',
};

const segActiveStyle = { background: 'var(--ink)', color: 'var(--paper)' };

function moveSection(theme, id, dir) {
  const sections = Array.isArray(theme.sections) ? theme.sections : [];
  const idx = sections.findIndex((s) => s.id === id);
  const j = idx + dir;
  if (idx < 0 || j < 0 || j >= sections.length) return theme;
  const next = sections.slice();
  const [row] = next.splice(idx, 1);
  next.splice(j, 0, row);
  return { ...theme, sections: next };
}

function MockPreview({ theme, tokens }) {
  const c = tokens || FALLBACK_TOKENS;
  const sections = Array.isArray(theme.sections) ? theme.sections : [];
  const visible = sections.filter((s) => s.visible).map((s) => s.id);
  const block = (id, inner) => (
    <div key={id} style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', marginBottom: 4, background: 'var(--paper)' }}>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 3 }}>{BLOCK_LABEL[id] || id}</div>
      {inner}
    </div>
  );
  const bar = (bg, color, text) => (
    <div style={{ background: bg, color, fontSize: 9, fontWeight: 700, borderRadius: 3, padding: '3px 6px' }}>{text}</div>
  );
  const lines = (n) => (
    <div style={{ display: 'grid', gap: 2 }}>
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} style={{ height: 4, borderRadius: 2, background: 'var(--paper-3)', width: `${92 - i * 17}%` }} />
      ))}
    </div>
  );
  const bodies = {
    header: (
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {theme.logoPosition === 'left' && <div style={{ width: 14, height: 14, borderRadius: 3, background: c.chipBg, marginRight: 4 }} />}
        {bar(c.chipBg, c.chipText, 'TAX INVOICE · INV-0001')}
        {theme.logoPosition === 'right' && <div style={{ width: 14, height: 14, borderRadius: 3, background: c.chipBg, marginLeft: 4 }} />}
      </div>
    ),
    billTo: <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>{lines(2)}{lines(2)}</div>,
    shipping: lines(1),
    items: <>{bar(c.band, c.bandText, `# · Desc${theme.showHsn !== false ? ' · HSN' : ''} · Qty · Amount`)}{lines(2)}</>,
    totals: (
      <div>
        {theme.showDiscount !== false && <div style={{ fontSize: 8, color: c.warn, textAlign: 'right' }}>Discount: -₹100.00</div>}
        <div style={{ borderTop: `2px solid ${c.grandRule}`, paddingTop: 4, textAlign: 'right', fontSize: 10, fontWeight: 700, color: c.title }}>Grand Total: ₹1,180.00</div>
      </div>
    ),
    words: <div style={{ fontSize: 9, fontStyle: 'italic', color: 'var(--stone)' }}>One thousand one eighty only</div>,
    tax: <>{bar(c.band, c.bandText, 'Tax breakup')}{lines(1)}</>,
    bank: <div style={{ background: c.tint, borderRadius: 4, padding: 4 }}><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>{lines(1)}{lines(1)}</div></div>,
    declaration: lines(2),
    notes: lines(1),
    footer: (
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 8, color: 'var(--stone-light)' }}>
        <div>Computer Generated</div>
        <div style={{ textAlign: 'right', fontWeight: 600 }}>{theme.signatureLabel || 'Authorised signatory'}</div>
      </div>
    ),
  };
  return (
    <div aria-hidden="true" style={{ border: '1px solid var(--line-strong)', borderRadius: 10, background: 'var(--paper-2)', padding: 10, maxHeight: 420, overflowY: 'auto' }}>
      <div style={{ borderTop: `3px solid ${c.rule}`, borderRadius: 2, marginBottom: 6 }} />
      {visible.map((id) => block(id, bodies[id]))}
      {visible.length === 0 && <div style={{ fontSize: 12, color: 'var(--stone)' }}>All blocks hidden — the bill would be empty.</div>}
    </div>
  );
}

export default function BillThemeEditor({ companyId, theme, meta, onChange }) {
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);
  const [hexDraft, setHexDraft] = useState(null);
  const [tokens, setTokens] = useState(FALLBACK_TOKENS);
  const [selectedVoucherTypeId, setSelectedVoucherTypeId] = useState('0');
  const [perTypeTheme, setPerTypeTheme] = useState(null);
  const [typeLoading, setTypeLoading] = useState(false);
  const [saveStatus, setSaveStatus] = useState(null);

  const voucherTypes = [
    { id: '0', name: 'Company Default (All Vouchers)' },
    { id: '1', name: 'Sales Tax Invoice (SA)' },
    { id: '6', name: 'Purchase Bill (PU)' },
    { id: '7', name: 'Debit Note (DN)' },
    { id: '8', name: 'Credit Note (CR)' },
    { id: '11', name: 'Delivery Note (DL)' },
  ];

  const isTypeMode = selectedVoucherTypeId !== '0';
  const activeTheme = isTypeMode ? perTypeTheme : theme;

  const applyTheme = (next) => {
    const normalized = normalizeTheme(next, meta);
    if (isTypeMode) setPerTypeTheme(normalized);
    else onChange(normalized);
  };

  const handleVoucherTypeChange = async (typeId) => {
    setSelectedVoucherTypeId(typeId);
    setSaveStatus(null);
    setHexDraft(null);
    if (typeId === '0') {
      setPerTypeTheme(null);
      return;
    }
    setTypeLoading(true);
    try {
      const res = await window.electronAPI?.getPrintTemplateForVoucherType?.(companyId, Number(typeId));
      // Saved templates may come from older versions or be malformed: always
      // normalize before handing them to the editor.
      setPerTypeTheme(normalizeTheme(res?.theme || theme, meta));
    } catch (e) {
      setPerTypeTheme(normalizeTheme(theme, meta));
      setSaveStatus(`Could not load this voucher type template; showing the company default. ${e.message || ''}`);
    } finally {
      setTypeLoading(false);
    }
  };

  const handleSaveTypeTemplate = async () => {
    if (!isTypeMode) {
      setSaveStatus('This is the company default. Press Save Settings to persist it.');
      setTimeout(() => setSaveStatus(null), 3000);
      return;
    }
    try {
      const typeObj = voucherTypes.find((vt) => vt.id === selectedVoucherTypeId);
      await window.electronAPI.savePrintTemplateForVoucherType({
        companyId,
        voucherTypeId: Number(selectedVoucherTypeId),
        name: typeObj ? typeObj.name : `Template ${selectedVoucherTypeId}`,
        theme: normalizeTheme(perTypeTheme, meta),
        isDefault: 1,
      });
      setSaveStatus(`Saved custom layout template for ${typeObj?.name}!`);
      setTimeout(() => setSaveStatus(null), 3000);
    } catch (err) {
      setSaveStatus('Error saving template: ' + err.message);
    }
  };

  // Ask the main process for the real tokens whenever the active draft
  // changes, so the preview is literally what the PDF and the web paper render.
  useEffect(() => {
    if (!activeTheme) return undefined;
    let live = true;
    window.electronAPI?.billThemeTokens?.(activeTheme)
      .then((t) => { if (live && t) setTokens(t); })
      .catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTheme]);

  if (!theme || !meta) return null;
  const locked = meta.locked || [];
  const defs = Array.isArray(meta.sections) ? meta.sections : [];
  const labelOf = (id) => (defs.find((d) => d.id === id) || {}).label || BLOCK_LABEL[id] || id;
  const current = activeTheme || normalizeTheme(theme, meta);
  const sections = Array.isArray(current.sections) ? current.sections : [];

  const reorder = (fromId, toId) => {
    if (!fromId || !toId || fromId === toId) return;
    const next = sections.slice();
    const from = next.findIndex((s) => s.id === fromId);
    const to = next.findIndex((s) => s.id === toId);
    if (from < 0 || to < 0) return;
    const [row] = next.splice(from, 1);
    next.splice(to, 0, row);
    applyTheme({ ...current, sections: next });
  };

  const toggle = (id) => {
    if (locked.includes(id)) return;
    applyTheme({ ...current, sections: sections.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)) });
  };

  const hexValid = (v) => /^#[0-9a-fA-F]{6}$/.test(v || '');
  const hexShown = hexDraft !== null ? hexDraft : current.accent || '';

  return (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, flex: 1 }}>Bill Design</h2>
        <button
          className="btn btn-ghost btn-sm"
          title="Back to the classic look"
          onClick={() => { setHexDraft(null); applyTheme(meta.defaults); }}
        >
          <RotateCcw size={14} /> Reset to classic
        </button>
      </div>
      <div style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 12 }}>
        Drag blocks to rearrange the bill, hide what you don&apos;t print, and recolor the header band.
        The company default is saved with <b>Save Settings</b>; per-voucher-type templates have their own save button.
        Desktop PDF and web print follow the same style.
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--paper-2)', padding: '8px 12px', borderRadius: 8, marginBottom: 16, border: '1px solid var(--line)', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--stone)' }}>Editing:</span>
          <select
            aria-label="Layout target"
            value={selectedVoucherTypeId}
            onChange={(e) => handleVoucherTypeChange(e.target.value)}
            style={{ fontSize: 12, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--paper)' }}
          >
            {voucherTypes.map((vt) => (
              <option key={vt.id} value={vt.id}>{vt.name}</option>
            ))}
          </select>
          {typeLoading && <span className="small text-muted"><span className="spin" style={{ display: 'inline-block' }}>◌</span> Loading…</span>}
        </div>
        {isTypeMode && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ fontSize: 11, padding: '4px 10px' }}
            onClick={handleSaveTypeTemplate}
            disabled={typeLoading}
          >
            Save Template for This Type
          </button>
        )}
        {!isTypeMode && (
          <span className="small text-muted">Saved by the global “Save Settings”.</span>
        )}
      </div>

      {saveStatus && (
        <div style={{ padding: '6px 12px', borderRadius: 6, fontSize: 12, background: 'var(--accent-soft)', color: 'var(--accent-dark)', marginBottom: 12 }}>
          {saveStatus}
        </div>
      )}

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 240px', minWidth: 220 }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 8 }}>Bill order — drag or use arrows</div>
          <div style={{ display: 'grid', gap: 6 }} role="list" aria-label="Bill sections in print order">
            {sections.map((s) => {
              const isLocked = locked.includes(s.id);
              return (
                <div
                  key={s.id}
                  role="listitem"
                  draggable
                  onDragStart={(e) => { setDragId(s.id); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => { e.preventDefault(); if (overId !== s.id) setOverId(s.id); }}
                  onDrop={(e) => { e.preventDefault(); reorder(dragId, s.id); setDragId(null); setOverId(null); }}
                  onDragEnd={() => { setDragId(null); setOverId(null); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px',
                    borderRadius: 8, border: `1px solid ${overId === s.id ? 'var(--accent)' : 'var(--line)'}`,
                    background: overId === s.id ? 'var(--accent-soft)' : s.visible ? 'var(--paper)' : 'var(--paper-2)',
                    opacity: s.visible ? 1 : 0.6, cursor: 'grab',
                  }}
                >
                  <GripVertical size={14} color="var(--stone-light)" />
                  <span style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>{labelOf(s.id)}</span>
                  {isLocked && <span title="Always printed" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10, color: 'var(--stone-light)' }}><Lock size={11} /> always</span>}
                  <button className="btn btn-ghost btn-sm" style={{ padding: 4 }} title={s.visible ? 'Hide from bill' : 'Show on bill'} disabled={isLocked} onClick={() => toggle(s.id)} aria-label={s.visible ? `Hide ${labelOf(s.id)}` : `Show ${labelOf(s.id)}`}>
                    {s.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                  </button>
                  <button className="btn btn-ghost btn-sm" style={{ padding: 4 }} title="Move up" onClick={() => applyTheme(moveSection(current, s.id, -1))} aria-label={`Move ${labelOf(s.id)} up`}><ChevronUp size={14} /></button>
                  <button className="btn btn-ghost btn-sm" style={{ padding: 4 }} title="Move down" onClick={() => applyTheme(moveSection(current, s.id, 1))} aria-label={`Move ${labelOf(s.id)} down`}><ChevronDown size={14} /></button>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ flex: '1 1 240px', minWidth: 220 }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 8 }}>Header color</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            {(meta.presets || []).map((p) => (
              <button
                key={p.value}
                title={p.name}
                onClick={() => { setHexDraft(null); applyTheme({ ...current, accent: p.value }); }}
                aria-label={`${p.name} ${p.value}`}
                style={{
                  width: 34, height: 34, borderRadius: '50%', background: p.value, cursor: 'pointer',
                  border: (current.accent || '').toLowerCase() === p.value.toLowerCase() ? '3px solid var(--ink)' : '1px solid var(--line-strong)',
                  display: 'grid', placeItems: 'center', color: 'var(--paper-2, #ffffff)',
                }}
              >
                {(current.accent || '').toLowerCase() === p.value.toLowerCase() && <Check size={14} />}
              </button>
            ))}
          </div>
          <div className="field" style={{ maxWidth: 220 }}>
            <label>Custom color (hex)</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="color"
                value={hexValid(current.accent) ? current.accent : '#b45309'}
                onChange={(e) => { setHexDraft(null); applyTheme({ ...current, accent: e.target.value }); }}
                title="Pick any color"
                style={{ width: 40, height: 36, padding: 2, border: '1px solid var(--line-strong)', borderRadius: 8, background: 'var(--paper)', cursor: 'pointer' }}
              />
              <input
                className="input"
                value={hexShown}
                onChange={(e) => {
                  const v = e.target.value.trim();
                  setHexDraft(v);
                  if (hexValid(v)) applyTheme({ ...current, accent: v });
                }}
                placeholder="#b45309"
                spellCheck={false}
                style={{ fontFamily: 'var(--font-mono)' }}
              />
            </div>
            {hexDraft !== null && !hexValid(hexDraft) && (
              <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 4 }}>Use 6 hex digits, e.g. #0f766e — last good color kept.</div>
            )}
          </div>

          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', margin: '12px 0 8px' }}>Header band</div>
          <div className="seg" role="group" aria-label="Header band style">
            {(['light', 'dark', 'accent']).map((h) => (
              <button
                key={h}
                type="button"
                aria-pressed={current.headerStyle === h}
                style={current.headerStyle === h ? segActiveStyle : undefined}
                onClick={() => applyTheme({ ...current, headerStyle: h })}
              >
                {h === 'light' ? 'Classic' : h === 'dark' ? 'Dark' : 'Color'}
              </button>
            ))}
          </div>

          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', margin: '12px 0 8px' }}>Logo & Font</div>
          <div style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--stone)', marginBottom: 4 }}>Logo Position</div>
              <div className="seg" role="group" aria-label="Logo position">
                {[
                  { id: 'left', label: 'Left' },
                  { id: 'center', label: 'Center' },
                  { id: 'right', label: 'Right' },
                  { id: 'none', label: 'None' },
                ].map((pos) => (
                  <button
                    key={pos.id}
                    type="button"
                    aria-pressed={(current.logoPosition || 'left') === pos.id}
                    style={(current.logoPosition || 'left') === pos.id ? segActiveStyle : undefined}
                    onClick={() => applyTheme({ ...current, logoPosition: pos.id })}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--stone)', marginBottom: 4 }}>Font Typography</div>
              <div className="seg" role="group" aria-label="Font typography">
                {[
                  { id: 'system', label: 'Clean' },
                  { id: 'serif', label: 'Classic' },
                  { id: 'mono', label: 'Mono' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={(current.fontFamily || 'system') === f.id}
                    style={(current.fontFamily || 'system') === f.id ? segActiveStyle : undefined}
                    onClick={() => applyTheme({ ...current, fontFamily: f.id })}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', margin: '12px 0 8px' }}>Columns & Content</div>
          <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={current.showHsn !== false}
                onChange={(e) => applyTheme({ ...current, showHsn: e.target.checked })}
              />
              <span>Show HSN/SAC Column</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={current.showUnit !== false}
                onChange={(e) => applyTheme({ ...current, showUnit: e.target.checked })}
              />
              <span>Show Unit Symbol with Quantity</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={current.showDiscount !== false}
                onChange={(e) => applyTheme({ ...current, showDiscount: e.target.checked })}
              />
              <span>Show Discount Row</span>
            </label>
          </div>

          <div className="field" style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 11, color: 'var(--stone)' }}>Signature Label</label>
            <input
              className="input"
              value={current.signatureLabel || 'Authorised signatory'}
              onChange={(e) => applyTheme({ ...current, signatureLabel: e.target.value.slice(0, 100) })}
              placeholder="Authorised signatory"
              style={{ fontSize: 12 }}
            />
          </div>

          <div className="field" style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 11, color: 'var(--stone)' }}>Default Terms & Conditions</label>
            <textarea
              className="input"
              rows={2}
              value={current.customTerms || ''}
              onChange={(e) => applyTheme({ ...current, customTerms: e.target.value.slice(0, 500) })}
              placeholder="e.g. Goods once sold will not be taken back."
              style={{ fontSize: 12, resize: 'vertical' }}
            />
          </div>

          <div className="field" style={{ marginBottom: 12 }}>
            <label style={{ fontSize: 11, color: 'var(--stone)' }}>Default Notes</label>
            <input
              className="input"
              value={current.customNotes || ''}
              onChange={(e) => applyTheme({ ...current, customNotes: e.target.value.slice(0, 500) })}
              placeholder="e.g. Thank you for your business!"
              style={{ fontSize: 12 }}
            />
          </div>

          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', margin: '12px 0 8px' }}>Preview</div>
          <MockPreview theme={current} tokens={tokens} />
        </div>
      </div>
    </div>
  );
}
