import React, { useRef } from 'react';
import { Printer } from 'lucide-react';
import { parseTheme, themeColors } from '../lib/billThemeTokens';

function formatNum(n) {
  if (n == null) return '0.00';
  return Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtMoney(n) {
  return `₹${formatNum(n)}`;
}

function fmtDate(dateStr) {
  if (!dateStr) return '';
  const p = dateStr.split('-');
  return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : dateStr;
}

export default function InvoicePaper({ invoice, company, onPrint }) {
  const ref = useRef(null);
  if (!invoice) return null;
  const isPurchase = invoice.type === 'Purchase';
  const title = isPurchase ? 'PURCHASE BILL' : 'TAX INVOICE';
  const supplier = isPurchase ? {
    name: invoice.customer_name,
    gstin: invoice.customer_gstin,
    address: invoice.customer_address,
    city: invoice.customer_city,
    state: invoice.customer_state,
    stateCode: invoice.customer_state_code,
    phone: invoice.customer_phone,
    pincode: invoice.customer_pincode,
  } : {
    name: company?.name || '—',
    gstin: company?.gstin,
    address: company?.address,
    city: company?.city,
    state: company?.state,
    stateCode: company?.state_code,
    pincode: company?.pincode,
    phone: company?.phone,
    email: company?.email,
  };
  const buyer = isPurchase ? {
    name: company?.name || '—',
    gstin: company?.gstin,
    city: company?.city,
    state: company?.state,
  } : {
    name: invoice.customer_name,
    gstin: invoice.customer_gstin,
    address: invoice.customer_address,
    city: invoice.customer_city,
    state: invoice.customer_state,
    stateCode: invoice.customer_state_code,
    pincode: invoice.customer_pincode,
  };

  const handlePrint = () => {
    if (typeof onPrint === 'function') {
      onPrint();
      return;
    }
    const el = ref.current;
    if (!el) return;
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) return;
    const styles = Array.from(document.styleSheets).map((s) => {
      try { return Array.from(s.cssRules).map((r) => r.cssText).join('\n'); } catch { return ''; }
    }).join('\n');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${invoice.invoice_no}</title><style>${styles} body{ background:#fff; color:#1a1712; } @media print { body { background:#fff; color:#1a1712; } .no-print{ display:none!important; } .invoice-paper { box-shadow: none !important; border: none !important; } tr { page-break-inside: avoid; } }</style></head><body>${el.outerHTML}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => { w.print(); }, 400);
  };

  const items = invoice.items || [];
  const totalQty = items.reduce((s, i) => s + (Number(i.quantity) || 0), 0);

  const theme = parseTheme(company && company.bill_theme);
  const c = themeColors(theme);

  const fontFam = theme.fontFamily === 'serif'
    ? 'Georgia, Cambria, "Times New Roman", Times, serif'
    : theme.fontFamily === 'mono'
    ? 'var(--font-mono, "SF Mono", Consolas, monospace)'
    : 'var(--font-body, system-ui, -apple-system, sans-serif)';

  const MONO = 'var(--font-mono)';
  const LABEL = {
    fontFamily: MONO, fontSize: 10, letterSpacing: '0.16em',
    textTransform: 'uppercase', color: c.label,
  };
  const chip = { background: c.chipBg, color: c.chipText };
  const taxRows = [
    ['CGST', invoice.cgst_total],
    ['SGST', invoice.sgst_total],
    ['IGST', invoice.igst_total],
    ['Cess', invoice.cess_total],
  ].filter(([, v]) => Number(v) > 0);

  const logoEl = theme.logoPosition !== 'none' ? (
    <div style={{ width: 36, height: 36, background: c.chipBg, borderRadius: 10, display: 'grid', placeItems: 'center', color: c.chipText, fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 13, marginBottom: 10 }}>I</div>
  ) : null;

  const tableHeaders = [
    { label: '#', align: 'center' },
    { label: 'Description', align: 'left' },
    ...(theme.showHsn !== false ? [{ label: 'HSN', align: 'center' }] : []),
    { label: 'Qty', align: 'right' },
    { label: 'Rate', align: 'right' },
    { label: 'Taxable', align: 'right' },
    { label: 'Amount', align: 'right' },
  ];

  const blocks = {
    header: (
      <div style={{ padding: '28px 32px', borderBottom: `2px solid ${c.rule}`, background: '#ffffff' }}>
        {theme.logoPosition === 'center' && (
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>{logoEl}</div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 24, alignItems: 'flex-start' }}>
          <div>
            {theme.logoPosition === 'left' && logoEl}
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1, color: '#1a1712' }}>{supplier.name}</div>
            <div style={{ fontFamily: MONO, fontSize: 11, color: 'var(--stone)', marginTop: 6, lineHeight: 1.6 }}>
              {supplier.address && <div>{supplier.address}</div>}
              <div>{[supplier.city, supplier.pincode].filter(Boolean).join(' — ')}</div>
              <div>GSTIN: {supplier.gstin || '—'} {supplier.state ? `· ${supplier.state} (${supplier.stateCode || ''})` : ''}</div>
              {supplier.phone && <div>Tel: {supplier.phone}</div>}
            </div>
          </div>
          <div style={{ textAlign: 'right', minWidth: 180 }}>
            {theme.logoPosition === 'right' && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>{logoEl}</div>
            )}
            <div style={{ ...LABEL, display: 'inline-block', padding: '4px 12px', borderRadius: 999, fontWeight: 700, ...chip }}>{title}</div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, marginTop: 12, color: c.title }}>{invoice.invoice_no}</div>
            <div style={{ fontFamily: MONO, fontSize: 11, color: 'var(--stone)', marginTop: 4 }}>{fmtDate(invoice.invoice_date)} {invoice.is_reverse_charge ? '· RCM: Yes' : ''}</div>
            <div style={{ marginTop: 12, display: 'inline-flex', gap: 6, fontFamily: MONO, fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              <span style={{ ...chip, padding: '3px 8px', borderRadius: 999 }}>{invoice.type}</span>
              <span style={{ border: `1px solid ${c.accent}`, padding: '3px 8px', borderRadius: 999, color: c.accent }}>{invoice.supply_type || 'B2B'}</span>
            </div>
          </div>
        </div>
      </div>
    ),

    billTo: (
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0, borderBottom: '1px solid var(--line)' }}>
        <div style={{ padding: '20px 32px', borderRight: '1px solid var(--line)' }}>
          <div style={{ ...LABEL, marginBottom: 8 }}>Bill to</div>
          {invoice.bill_to_address ? (
            <div style={{ fontFamily: fontFam, fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{invoice.bill_to_address.replace(/, /g, '\n')}</div>
          ) : (
            <>
              <div style={{ fontWeight: 700, fontFamily: 'var(--font-display)', fontSize: 15, color: '#1a1712' }}>{buyer.name}</div>
              <div style={{ fontFamily: MONO, fontSize: 11, color: 'var(--stone)', marginTop: 4, lineHeight: 1.6 }}>
                {invoice.customer_address && <div>{invoice.customer_address}</div>}
                <div>{[invoice.customer_city, invoice.customer_pincode].filter(Boolean).join(' — ')}</div>
                <div>{invoice.customer_state} {invoice.customer_state_code ? `(${invoice.customer_state_code})` : ''}</div>
                <div>GSTIN: {invoice.customer_gstin || 'URP'}</div>
              </div>
            </>
          )}
        </div>
        <div style={{ padding: '20px 32px' }}>
          <div style={{ ...LABEL, marginBottom: 8 }}>Details</div>
          <div style={{ display: 'grid', gap: 6, fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>Place of supply</span><span style={{ fontWeight: 600 }}>{invoice.place_of_supply || '—'}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>Due date</span><span style={{ fontWeight: 600 }}>{invoice.due_date ? fmtDate(invoice.due_date) : '—'}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>Vehicle</span><span style={{ fontWeight: 600 }}>{invoice.vehicle_no || '—'}</span></div>
          </div>
        </div>
      </div>
    ),

    shipping: invoice.ship_to_address ? (
      <div style={{ padding: '16px 32px', borderBottom: '1px solid var(--line)', background: c.tint }}>
        <div style={LABEL}>Ship to</div>
        <div style={{ fontSize: 12, marginTop: 4, whiteSpace: 'pre-wrap' }}>{invoice.ship_to_address.replace(/, /g, '\n')}</div>
      </div>
    ) : null,

    items: (
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: c.band, color: c.bandText }}>
              {tableHeaders.map((h) => (
                <th key={h.label} style={{ textAlign: h.align, padding: '10px 12px', fontFamily: MONO, fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', fontWeight: 600 }}>{h.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((it, idx) => (
              <tr key={it.id || idx} style={{ borderBottom: '1px solid var(--line-faint)' }}>
                <td style={{ textAlign: 'center', padding: '12px', fontFamily: MONO, fontSize: 12, color: 'var(--stone-light)' }}>{idx + 1}</td>
                <td style={{ padding: '12px', fontWeight: 600, fontFamily: fontFam, color: '#1a1712', wordBreak: 'break-word', overflowWrap: 'break-word', whiteSpace: 'pre-wrap' }}>{it.description}</td>
                {theme.showHsn !== false && (
                  <td style={{ textAlign: 'center', padding: '12px', fontFamily: MONO, fontSize: 11 }}>{it.hsn_code || '—'}</td>
                )}
                <td style={{ textAlign: 'right', padding: '12px', fontFamily: MONO }}>
                  {formatNum(it.quantity)}{theme.showUnit !== false && it.unit ? ` ${it.unit}` : ''}
                </td>
                <td style={{ textAlign: 'right', padding: '12px', fontFamily: MONO }}>{fmtMoney(it.rate)}</td>
                <td style={{ textAlign: 'right', padding: '12px', fontFamily: MONO }}>{formatNum(it.taxable_value)}</td>
                <td style={{ textAlign: 'right', padding: '12px', fontFamily: MONO, fontWeight: 600, color: '#1a1712' }}>{fmtMoney(it.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),

    totals: (
      <div style={{ borderTop: `1px solid ${c.rule}` }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 0, borderTop: `2px solid ${c.grandRule}` }}>
          <div style={{ padding: '20px 32px' }} />
          <div style={{ padding: '20px 24px', background: c.tint }}>
            <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--stone)' }}>Sub total</span><span style={{ fontFamily: MONO, fontWeight: 600 }}>{fmtMoney(invoice.sub_total)}</span></div>
              {theme.showDiscount !== false && Number(invoice.discount_total) > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', color: c.warn }}><span>Discount</span><span style={{ fontFamily: MONO }}>-{fmtMoney(invoice.discount_total)}</span></div>}
              {taxRows.map(([k, v]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--stone)' }}>{k}</span><span style={{ fontFamily: MONO }}>{fmtMoney(v)}</span></div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `2px solid ${c.grandRule}`, paddingTop: 12, marginTop: 4 }}>
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14, color: c.title }}>Grand total</span>
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18, color: c.title }}>{fmtMoney(invoice.grand_total)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span style={{ color: 'var(--stone)' }}>Paid</span><span style={{ fontFamily: MONO, color: c.ok, fontWeight: 600 }}>{fmtMoney(invoice.paid_amount)}</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span style={{ color: 'var(--stone)' }}>Balance</span><span style={{ fontFamily: MONO, fontWeight: 700, color: Number(invoice.paid_amount) >= Number(invoice.grand_total) ? c.ok : c.warn }}>{fmtMoney(Math.max(0, Number(invoice.grand_total) - Number(invoice.paid_amount)))}</span></div>
            </div>
            <div style={{ marginTop: 12, fontFamily: MONO, fontSize: 10, color: 'var(--stone-light)', textAlign: 'right' }}>Qty: {formatNum(totalQty)}</div>
          </div>
        </div>
      </div>
    ),

    words: (
      <div style={{ padding: '16px 32px', borderTop: '1px solid var(--line)' }}>
        <div style={LABEL}>Amount in words</div>
        <div style={{ fontFamily: 'var(--font-display)', fontStyle: 'italic', fontSize: 14, lineHeight: 1.5, marginTop: 4, color: 'var(--stone)' }}>{invoice.amount_in_words || '—'}</div>
      </div>
    ),

    tax: taxRows.length ? (
      <div style={{ padding: '16px 32px', borderTop: '1px solid var(--line)' }}>
        <div style={{ ...LABEL, marginBottom: 6 }}>Tax breakup</div>
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 12 }}>
          {taxRows.map(([k, v]) => (
            <span key={k}><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>{k} </span><b style={{ fontFamily: MONO, color: c.title }}>{fmtMoney(v)}</b></span>
          ))}
        </div>
      </div>
    ) : null,

    bank: (company?.bank_name || company?.bank_account) ? (
      <div style={{ padding: '16px 32px', borderTop: '1px solid var(--line)', background: c.tint }}>
        <div style={{ ...LABEL, marginBottom: 6 }}>Bank details</div>
        <div style={{ fontSize: 12, lineHeight: 1.7 }}>
          {company.bank_name && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>Bank </span>{company.bank_name}</div>}
          {company.bank_account && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>A/c </span>{company.bank_account}</div>}
          {company.bank_branch && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>Branch </span>{company.bank_branch}</div>}
          {company.bank_ifsc && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>IFSC </span>{company.bank_ifsc}</div>}
        </div>
      </div>
    ) : null,

    declaration: (
      <div style={{ padding: '14px 32px', borderTop: '1px solid var(--line)' }}>
        <div style={{ ...LABEL, marginBottom: 4 }}>Declaration</div>
        <div style={{ fontSize: 11, lineHeight: 1.6, color: 'var(--stone)' }}>We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.</div>
      </div>
    ),

    notes: (invoice.notes || theme.customNotes) ? (
      <div style={{ padding: '14px 32px', borderTop: '1px solid var(--line)' }}>
        <div style={{ ...LABEL, marginBottom: 4 }}>Notes</div>
        <div style={{ fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{invoice.notes || theme.customNotes}</div>
      </div>
    ) : null,

    footer: (
      <>
        <div style={{ padding: '18px 32px', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', fontSize: 11 }}>
          <div style={{ fontFamily: MONO, color: 'var(--stone-light)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{invoice.terms || theme.customTerms || ''}</div>
          <div style={{ textAlign: 'right', fontFamily: 'var(--font-display)', fontStyle: 'italic', color: 'var(--stone)', fontSize: 12 }}>
            for {supplier.name}<br />
            <span style={{ display: 'inline-block', marginTop: 24, borderTop: `1px solid ${c.accent}`, paddingTop: 6, fontFamily: MONO, fontStyle: 'normal', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase' }}>
              {theme.signatureLabel || 'Authorised signatory'}
            </span>
          </div>
        </div>
        <div style={{ textAlign: 'center', padding: '10px', background: '#f8fafc', borderTop: '1px solid var(--line)', fontFamily: MONO, fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--stone-light)' }}>
          This is a computer generated invoice · Subject to {company?.city || 'local'} jurisdiction
        </div>
      </>
    ),
  };

  return (
    <div ref={ref} className="invoice-paper" id="invoice-paper" style={{ background: '#ffffff', color: '#1a1712', fontFamily: fontFam }}>
      {theme.sections
        .filter((s) => s.visible && blocks[s.id])
        .map((s) => (
          <React.Fragment key={s.id}>{blocks[s.id]}</React.Fragment>
        ))}
    </div>
  );
}
