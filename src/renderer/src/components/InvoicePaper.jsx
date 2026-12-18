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
    }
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
  const isInterState = Number(invoice.igst_total) > 0;
  const showCessColumn = Number(invoice.cess_total) > 0 || items.some((it) => Number(it.cess) > 0);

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
            {invoice.bill_from_address ? (
              <div style={{ fontFamily: fontFam, fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.2, color: '#1a1712', marginBottom: 6 }}>
                  {invoice.bill_from_address.split('\n')[0]}
                </div>
                <div style={{ fontFamily: MONO, fontSize: 11, color: 'var(--stone)', lineHeight: 1.6 }}>
                  {invoice.bill_from_address.split('\n').slice(1).join('\n')}
                </div>
              </div>
            ) : (
              <>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1, color: '#1a1712' }}>{supplier.name}</div>
                <div style={{ fontFamily: MONO, fontSize: 11, color: 'var(--stone)', marginTop: 6, lineHeight: 1.6 }}>
                  {supplier.address && <div>{supplier.address}</div>}
                  <div>{[supplier.city, supplier.pincode].filter(Boolean).join(' — ')}</div>
                  <div>GSTIN: {supplier.gstin || '—'} {supplier.state ? `· ${supplier.state} (${supplier.stateCode || ''})` : ''}</div>
                  {supplier.phone && <div>Tel: {supplier.phone}</div>}
                </div>
              </>
            )}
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

    shipping: (invoice.dispatch_from_address || invoice.ship_to_address) ? (
      <div style={{ padding: '16px 32px', borderBottom: '1px solid var(--line)', background: c.tint, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <div>
          <div style={LABEL}>Dispatch from</div>
          <div style={{ fontSize: 12, marginTop: 4, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
            {invoice.dispatch_from_address ? invoice.dispatch_from_address.replace(/, /g, '\n') : 'Same as Bill from'}
          </div>
        </div>
        <div>
          <div style={LABEL}>Ship to / Consignee</div>
          <div style={{ fontSize: 12, marginTop: 4, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
            {invoice.ship_to_address ? invoice.ship_to_address.replace(/, /g, '\n') : 'Same as Bill to'}
          </div>
        </div>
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
              {Number(invoice.other_charges) !== 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span style={{ color: 'var(--stone)' }}>{invoice.other_charges_label || 'Other charges'}</span><span style={{ fontFamily: MONO }}>{fmtMoney(invoice.other_charges)}</span></div>
              )}
              {Number(invoice.round_off) !== 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span style={{ color: 'var(--stone)' }}>Round-off</span><span style={{ fontFamily: MONO }}>{Number(invoice.round_off) > 0 ? `+${formatNum(invoice.round_off)}` : formatNum(invoice.round_off)}</span></div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `2px solid ${c.grandRule}`, paddingTop: 12, marginTop: 4 }}>
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14, color: c.title }}>Grand total</span>
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18, color: c.title }}>{fmtMoney(invoice.grand_total)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span style={{ color: 'var(--stone)' }}>Paid</span><span style={{ fontFamily: MONO, color: c.ok, fontWeight: 600 }}>{fmtMoney(invoice.paid_amount)}</span></div>
              {(() => {
                const balance = Number(invoice.grand_total || 0) - Number(invoice.paid_amount || 0);
                if (balance < -0.005) {
                  // Overpaid: show the advance instead of clamping it to zero.
                  return (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{ color: 'var(--stone)' }}>Advance</span>
                      <span style={{ fontFamily: MONO, fontWeight: 700, color: c.ok }}>{fmtMoney(Math.abs(balance))}</span>
                    </div>
                  );
                }
                return (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span style={{ color: 'var(--stone)' }}>Balance</span>
                    <span style={{ fontFamily: MONO, fontWeight: 700, color: balance > 0.005 ? c.warn : c.ok }}>{fmtMoney(balance)}</span>
                  </div>
                );
              })()}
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

    tax: (items.length > 0 || taxRows.length > 0) ? (
      <div style={{ padding: '16px 32px', borderTop: '1px solid var(--line)' }}>
        <div style={{ ...LABEL, marginBottom: 8 }}>Tax breakup</div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, marginBottom: 12 }}>
          <thead>
            <tr style={{ borderBottom: `1px solid ${c.rule}`, color: c.label }}>
              <th style={{ textAlign: 'left', padding: '6px 8px', fontFamily: MONO }}>HSN/SAC</th>
              <th style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>Taxable Value</th>
              {isInterState ? (
                <>
                  <th style={{ textAlign: 'center', padding: '6px 8px', fontFamily: MONO }}>IGST Rate</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>IGST Amount</th>
                </>
              ) : (
                <>
                  <th style={{ textAlign: 'center', padding: '6px 8px', fontFamily: MONO }}>CGST Rate</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>CGST Amount</th>
                  <th style={{ textAlign: 'center', padding: '6px 8px', fontFamily: MONO }}>SGST Rate</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>SGST Amount</th>
                </>
              )}
              {showCessColumn && <th style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>Cess</th>}
              <th style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>Total Tax</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, idx) => {
              const taxable = Number(it.taxable_value) || 0;
              const rate = Number(it.gst_rate) || 0;
              // Stored amounts win even when they are legitimately zero;
              // only a missing value falls back to the rate math.
              const cgst = it.cgst != null ? Number(it.cgst) : (isInterState ? 0 : (taxable * (rate / 2)) / 100);
              const sgst = it.sgst != null ? Number(it.sgst) : (isInterState ? 0 : (taxable * (rate / 2)) / 100);
              const igst = it.igst != null ? Number(it.igst) : (isInterState ? (taxable * rate) / 100 : 0);
              const cess = it.cess != null ? Number(it.cess) : 0;
              const totalTax = (isInterState ? igst : cgst + sgst) + cess;
              const exempt = rate === 0 && cess === 0 && !cgst && !sgst && !igst;
              return (
                <tr key={it.id || idx} style={{ borderBottom: '1px solid var(--line-faint)' }}>
                  <td style={{ padding: '6px 8px', fontFamily: MONO }}>
                    {it.hsn_code || '—'}
                    {invoice.is_reverse_charge && <span style={{ marginLeft: 4, color: c.warn }}>RCM</span>}
                    {exempt && <span style={{ marginLeft: 4, color: c.label }}>Exempt</span>}
                  </td>
                  <td style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>{formatNum(taxable)}</td>
                  {isInterState ? (
                    <>
                      <td style={{ textAlign: 'center', padding: '6px 8px', fontFamily: MONO }}>{rate}%</td>
                      <td style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>{formatNum(igst)}</td>
                    </>
                  ) : (
                    <>
                      <td style={{ textAlign: 'center', padding: '6px 8px', fontFamily: MONO }}>{rate / 2}%</td>
                      <td style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>{formatNum(cgst)}</td>
                      <td style={{ textAlign: 'center', padding: '6px 8px', fontFamily: MONO }}>{rate / 2}%</td>
                      <td style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>{formatNum(sgst)}</td>
                    </>
                  )}
                  {showCessColumn && <td style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO }}>{formatNum(cess)}</td>}
                  <td style={{ textAlign: 'right', padding: '6px 8px', fontFamily: MONO, fontWeight: 600 }}>{formatNum(totalTax)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 12 }}>
          {taxRows.map(([k, v]) => (
            <span key={k}><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>{k} </span><b style={{ fontFamily: MONO, color: c.title }}>{fmtMoney(v)}</b></span>
          ))}
        </div>
      </div>
    ) : null,

    bank: (!isPurchase && (invoice.seller_bank_name || invoice.seller_bank_account || company?.bank_name || company?.bank_account)) || (isPurchase && (invoice.seller_bank_name || invoice.seller_bank_account)) ? (
      <div style={{ padding: '16px 32px', borderTop: '1px solid var(--line)', background: c.tint }}>
        <div style={{ ...LABEL, marginBottom: 6 }}>Seller bank details</div>
        <div style={{ fontSize: 12, lineHeight: 1.7 }}>
          {(invoice.seller_bank_holder || (!isPurchase && company?.bank_account_holder)) && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>A/c Holder </span>{invoice.seller_bank_holder || company?.bank_account_holder}</div>}
          {(invoice.seller_bank_name || (!isPurchase && company?.bank_name)) && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>Bank </span>{invoice.seller_bank_name || company?.bank_name}</div>}
          {(invoice.seller_bank_account || (!isPurchase && company?.bank_account)) && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>A/c </span>{invoice.seller_bank_account || company?.bank_account}</div>}
          {(invoice.seller_bank_branch || (!isPurchase && company?.bank_branch)) && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>Branch </span>{invoice.seller_bank_branch || company?.bank_branch}</div>}
          {(invoice.seller_bank_ifsc || (!isPurchase && company?.bank_ifsc)) && <div><span style={{ color: 'var(--stone)', fontFamily: MONO, fontSize: 11 }}>IFSC </span>{invoice.seller_bank_ifsc || company?.bank_ifsc}</div>}
        </div>
      </div>
    ) : null,

    declaration: (
      <div style={{ padding: '14px 32px', borderTop: '1px solid var(--line)' }}>
        <div style={{ ...LABEL, marginBottom: 4 }}>Declaration</div>
        <div style={{ fontSize: 11, lineHeight: 1.6, color: 'var(--stone)' }}>{invoice.declaration_text || company?.declaration_text || 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.'}</div>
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
            for {invoice.bill_from_name || supplier.name}<br />
            {(invoice.authorised_signatory || company?.authorised_signatory) && (
              <div style={{ fontStyle: 'normal', fontWeight: 600, marginTop: 14, color: '#1a1712' }}>{invoice.authorised_signatory || company?.authorised_signatory}</div>
            )}
            <span style={{ display: 'inline-block', marginTop: 10, borderTop: `1px solid ${c.accent}`, paddingTop: 6, fontFamily: MONO, fontStyle: 'normal', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase' }}>
              {theme.signatureLabel || 'Authorised signatory'}
            </span>
          </div>
        </div>
        <div style={{ textAlign: 'center', padding: '10px', background: '#f8fafc', borderTop: '1px solid var(--line)', fontFamily: MONO, fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--stone-light)' }}>
          {invoice.computer_generated_note || company?.computer_generated_note || 'This is a computer generated invoice'} · Subject to {invoice.jurisdiction_text || company?.jurisdiction_text || company?.city || 'local'} jurisdiction{invoice.e_and_oe !== 0 ? ' · E. & O.E.' : ''}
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
