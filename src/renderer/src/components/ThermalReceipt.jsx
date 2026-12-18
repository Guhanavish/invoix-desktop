import React, { useEffect, useRef, useState } from 'react';
import { Printer, X, FileText } from 'lucide-react';
import { formatDisplayDate } from '../lib/date';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function fmt(n) {
  return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function ThermalReceipt({ invoice, company, paymentInfo, onClose, defaultFormat = '80mm' }) {
  const [format, setFormat] = useState(defaultFormat); // '80mm' | '58mm'
  const receiptRef = useRef(null);
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Dialog keyboard contract: focus moves in, Tab stays inside, Escape closes,
  // and focus returns to whatever opened the receipt.
  useEffect(() => {
    if (!invoice) return undefined;
    const lastFocus = document.activeElement;
    const panel = panelRef.current;
    const nodes = () => Array.from(panel?.querySelectorAll(FOCUSABLE) || []);
    const timer = window.setTimeout(() => {
      const first = nodes()[0];
      if (first) first.focus();
      else panel?.focus();
    }, 0);

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = nodes();
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    };
  }, [invoice]);

  if (!invoice) return null;

  const operator = paymentInfo?.operator || invoice.created_by_name || '';
  const terminal = paymentInfo?.terminal || invoice.terminal_id || '';
  const paidAmount = Number(invoice.paid_amount ?? 0);

  const is58 = format === '58mm';
  const widthPx = is58 ? 220 : 300;
  const colRule = is58 ? '--------------------------------' : '------------------------------------------------';

  const items = invoice.items || [];
  const taxRows = [
    ['CGST', invoice.cgst_total],
    ['SGST', invoice.sgst_total],
    ['IGST', invoice.igst_total],
    ['Cess', invoice.cess_total],
  ].filter(([, v]) => Number(v) > 0);

  const handlePrint = () => {
    const el = receiptRef.current;
    if (!el) return;
    const w = window.open('', '_blank', 'width=450,height=600');
    if (!w) return;

    const paperWidth = is58 ? '58mm' : '80mm';
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Receipt - ${invoice.invoice_no}</title>
  <style>
    @page {
      size: ${paperWidth} auto;
      margin: 2mm;
    }
    body {
      margin: 0;
      padding: 4mm 2mm;
      font-family: 'Courier New', Courier, monospace, monospace;
      font-size: ${is58 ? '10px' : '11px'};
      line-height: 1.35;
      color: #000;
      background: #fff;
    }
    .receipt-container {
      width: 100%;
      max-width: ${paperWidth};
      margin: 0 auto;
    }
    .center { text-align: center; }
    .right { text-align: right; }
    .bold { font-weight: bold; }
    .divider {
      border-top: 1px dashed #000;
      margin: 5px 0;
      overflow: hidden;
    }
    table { width: 100%; border-collapse: collapse; }
    td, th { padding: 2px 0; vertical-align: top; }
    .item-desc { word-break: break-word; }
    @media print {
      body { padding: 0; margin: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="receipt-container">
    ${el.innerHTML}
  </div>
</body>
</html>`;
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => {
      w.print();
    }, 300);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0,0,0,0.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: 16,
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="thermal-receipt-title"
        tabIndex={-1}
        style={{
          background: 'var(--paper)',
          border: '1px solid var(--line-strong)',
          borderRadius: 12,
          padding: 20,
          maxWidth: 420,
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileText size={18} color="var(--accent)" />
            <h3 id="thermal-receipt-title" style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>Thermal Receipt</h3>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div className="seg" role="group" aria-label="Receipt size">
              {['80mm', '58mm'].map((size) => (
                <button
                  key={size}
                  type="button"
                  aria-pressed={format === size}
                  onClick={() => setFormat(size)}
                  style={{
                    fontSize: 11,
                    padding: '3px 8px',
                    ...(format === size ? { background: 'var(--ink)', color: 'var(--paper)' } : null),
                  }}
                >
                  {size}
                </button>
              ))}
            </div>
            {onClose && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} style={{ padding: 4 }} aria-label="Close receipt">
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Receipt Preview */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            background: '#ffffff',
            color: '#000000',
            padding: 16,
            borderRadius: 6,
            border: '1px solid var(--line)',
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <div
            ref={receiptRef}
            className="thermal-receipt"
            style={{
              width: widthPx,
              fontFamily: '"Courier New", Courier, monospace',
              fontSize: is58 ? 10 : 11,
              lineHeight: 1.35,
              color: '#000000',
            }}
          >
            {/* Header */}
            <div style={{ textAlign: 'center', marginBottom: 6 }}>
              <div style={{ fontWeight: 'bold', fontSize: is58 ? 13 : 15, textTransform: 'uppercase' }}>
                {company?.name || 'Invoix Store'}
              </div>
              {company?.address && <div style={{ fontSize: is58 ? 9 : 10 }}>{company.address}</div>}
              {(company?.city || company?.pincode) && (
                <div style={{ fontSize: is58 ? 9 : 10 }}>
                  {[company.city, company.pincode].filter(Boolean).join(' - ')}
                </div>
              )}
              {company?.gstin && <div style={{ fontSize: is58 ? 9 : 10 }}>GSTIN: {company.gstin}</div>}
              {company?.phone && <div style={{ fontSize: is58 ? 9 : 10 }}>Tel: {company.phone}</div>}
            </div>

            <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />

            {/* Doc details */}
            <div style={{ fontSize: is58 ? 9 : 10, marginBottom: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Rcpt: {invoice.invoice_no}</span>
                <span>{formatDisplayDate(invoice.invoice_date)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Cust: {invoice.customer_name || 'Counter Sale'}</span>
                {(terminal || operator) && <span>{terminal || operator}</span>}
              </div>
              {invoice.customer_phone && <div>Tel: {invoice.customer_phone}</div>}
            </div>

            <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />

            {/* Items */}
            <div style={{ marginBottom: 6 }}>
              {is58 ? (
                // 58mm compact stacked items
                <div style={{ display: 'grid', gap: 4 }}>
                  {items.map((it, idx) => (
                    <div key={it.id || idx}>
                      <div style={{ fontWeight: 600, wordBreak: 'break-word' }}>
                        {idx + 1}. {it.description}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', paddingLeft: 8, fontSize: 9 }}>
                        <span>
                          {Number(it.quantity)} x ₹{fmt(it.rate)}
                        </span>
                        <span style={{ fontWeight: 'bold' }}>₹{fmt(it.total)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                // 80mm table
                <table style={{ width: '100%', fontSize: 10 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #000' }}>
                      <th style={{ textAlign: 'left', paddingBottom: 2 }}>Item</th>
                      <th style={{ textAlign: 'right', width: 45 }}>Qty</th>
                      <th style={{ textAlign: 'right', width: 55 }}>Rate</th>
                      <th style={{ textAlign: 'right', width: 60 }}>Amt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it, idx) => (
                      <tr key={it.id || idx}>
                        <td style={{ textAlign: 'left', wordBreak: 'break-word', paddingRight: 4 }}>
                          {idx + 1}. {it.description}
                        </td>
                        <td style={{ textAlign: 'right' }}>{Number(it.quantity)}</td>
                        <td style={{ textAlign: 'right' }}>{fmt(it.rate)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(it.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />

            {/* Totals & Tax */}
            <div style={{ display: 'grid', gap: 2, fontSize: is58 ? 9 : 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Subtotal:</span>
                <span>₹{fmt(invoice.sub_total)}</span>
              </div>
              {Number(invoice.discount_total) > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Discount:</span>
                  <span>-₹{fmt(invoice.discount_total)}</span>
                </div>
              )}
              {taxRows.map(([lbl, val]) => (
                <div key={lbl} style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{lbl}:</span>
                  <span>₹{fmt(val)}</span>
                </div>
              ))}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  borderTop: '1px solid #000',
                  paddingTop: 4,
                  marginTop: 2,
                  fontWeight: 'bold',
                  fontSize: is58 ? 12 : 13,
                }}
              >
                <span>GRAND TOTAL:</span>
                <span>₹{fmt(invoice.grand_total)}</span>
              </div>
            </div>

            {/* Payment Details */}
            <div style={{ borderTop: '1px dashed #000', margin: '4px 0', paddingTop: 3, fontSize: is58 ? 9 : 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{paidAmount >= Number(invoice.grand_total || 0) - 0.005 ? 'Paid' : 'Received'} ({paymentInfo?.mode || 'Cash'}):</span>
                <span>₹{fmt(paidAmount)}</span>
              </div>
              {paymentInfo?.tendered && Number(paymentInfo.tendered) > Number(invoice.grand_total) && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Tendered:</span>
                    <span>₹{fmt(paymentInfo.tendered)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                    <span>Change Due:</span>
                    <span>₹{fmt(Number(paymentInfo.tendered) - Number(invoice.grand_total))}</span>
                  </div>
                </>
              )}
            </div>

            <div style={{ borderTop: '1px dashed #000', margin: '6px 0 4px' }} />

            {/* Footer */}
            <div style={{ textAlign: 'center', fontSize: is58 ? 8 : 9 }}>
              <div>Thank you for your visit!</div>
              <div>Subject to {company?.city || 'Local'} Jurisdiction</div>
              <div style={{ marginTop: 2, fontSize: 8 }}>Computer Generated Receipt</div>
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
          <div style={{ fontSize: 11, color: 'var(--stone)' }}>
            Repeat-printable without reposting
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {onClose && (
              <button className="btn btn-ghost btn-sm" onClick={onClose}>
                Done
              </button>
            )}
            <button className="btn btn-primary btn-sm" onClick={handlePrint}>
              <Printer size={14} /> Print Receipt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
