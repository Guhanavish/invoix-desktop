import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, FileText, Printer, Truck, Loader2 } from 'lucide-react';

const formatCurrency = (val) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);
const formatDate = (dateStr) => { if (!dateStr) return ''; const p = dateStr.split('-'); return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : dateStr; };

export default function InvoiceView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [invoice, setInvoice] = useState(null);
  const [company, setCompany] = useState(null);
  const [toast, setToast] = useState(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    window.electronAPI?.getInvoice(Number(id)).then(setInvoice);
    window.electronAPI?.getCompany().then(setCompany);
  }, [id]);

  const handlePdf = async () => {
    try {
      const result = await window.electronAPI?.generateInvoicePdf(Number(id));
      if (result?.success) setToast({ message: `PDF saved: ${result.filePath}`, severity: 'success' });
      else setToast({ message: 'Error generating PDF', severity: 'error' });
    } catch { setToast({ message: 'Error generating PDF', severity: 'error' }); }
  };

  // Prints the GENERATED invoice PDF (same file the PDF button saves),
  // never a screenshot of this screen.
  const handlePrint = async () => {
    setPrinting(true);
    try {
      const result = await window.electronAPI?.printInvoicePdf(Number(id));
      if (result?.success) setToast({ message: `Sent to printer: ${result.fileName}`, severity: 'success' });
      else setToast({ message: 'Print was cancelled or failed.', severity: 'error' });
    } catch (err) {
      setToast({ message: err?.message || 'Print failed.', severity: 'error' });
    } finally {
      setPrinting(false);
    }
  };

  if (!invoice) return <div style={{ padding: 32, color: 'var(--stone)' }}>Loading...</div>;

  const isPurchase = invoice.type === 'Purchase';

  return (
    <div>
      <div className="no-print" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate('/invoices')} style={{ padding: 6 }}><ArrowLeft size={18} /></button>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>{isPurchase ? 'Purchase Bill' : 'Invoice'} {invoice.invoice_no}</h1>
          <span className={`badge ${isPurchase ? 'badge-unpaid' : 'badge-paid'}`}>{isPurchase ? 'Purchase' : 'Sales'}</span>
          <span className="badge badge-neutral">{invoice.supply_type}</span>
          {invoice.is_reverse_charge && <span className="badge badge-unpaid">Reverse Charge</span>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={handlePrint} disabled={printing} title="Print the generated invoice PDF"><Printer size={14} /> {printing ? 'Preparing…' : 'Print'}</button>
          <button className="btn btn-primary btn-sm" onClick={handlePdf}><FileText size={14} /> PDF</button>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          <div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>
              {isPurchase ? 'Vendor (Supplier)' : 'From (Supplier)'}
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600 }}>{isPurchase ? invoice.customer_name : (company?.name || 'My Company')}</div>
            <div style={{ fontSize: 13, color: 'var(--stone)' }}>{isPurchase ? invoice.customer_address : company?.address}</div>
            <div style={{ fontSize: 13, color: 'var(--stone)' }}>{isPurchase ? `${invoice.customer_city}${invoice.customer_pincode ? ` - ${invoice.customer_pincode}` : ''}` : `${company?.city}${company?.pincode ? ` - ${company.pincode}` : ''}`}</div>
            <div style={{ fontSize: 13, color: 'var(--stone)' }}>GSTIN: {isPurchase ? (invoice.customer_gstin || 'URP') : (company?.gstin || 'N/A')}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>Bill To</div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600 }}>{isPurchase ? (company?.name || 'My Company') : invoice.customer_name}</div>
            <div style={{ fontSize: 13, color: 'var(--stone)' }}>{isPurchase ? company?.address : invoice.customer_address}</div>
            <div style={{ fontSize: 13, color: 'var(--stone)' }}>{isPurchase ? `${company?.city}${company?.pincode ? ` - ${company.pincode}` : ''}` : `${invoice.customer_city}${invoice.customer_pincode ? ` - ${invoice.customer_pincode}` : ''}`}</div>
            <div style={{ fontSize: 13, color: 'var(--stone)' }}>GSTIN: {isPurchase ? (company?.gstin || 'N/A') : (invoice.customer_gstin || 'URP')}</div>
          </div>
        </div>
        <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '16px 0' }} />
        {invoice.ship_to_address && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>Ship To</div>
            <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{invoice.ship_to_address}</div>
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16 }}>
          {[
            ['Invoice Date', formatDate(invoice.invoice_date)],
            ['Vehicle No', invoice.vehicle_no || '-'],
            ['Due Date', invoice.due_date ? formatDate(invoice.due_date) : '-'],
            ['Reverse Charge', invoice.is_reverse_charge ? 'Yes' : 'No'],
          ].map(([label, value]) => (
            <div key={label}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--stone-light)' }}>{label}</div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{value}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Statutory Status Block (§5.5) */}
      <div className="card card-pad" style={{ marginBottom: 16, background: invoice.einvoice_status === 'REGISTERED' ? 'var(--bg-muted)' : 'transparent' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 15 }}>Statutory E-Invoice & E-Way Bill</span>
            {invoice.einvoice_status === 'REGISTERED' || (invoice.irn && invoice.einvoice_status !== 'FAILED') ? (
              <span className="badge badge-paid">Registered</span>
            ) : invoice.einvoice_status === 'QUEUED' ? (
              <span className="badge" style={{ background: '#fef3c7', color: '#92400e' }}>Queued</span>
            ) : invoice.einvoice_status === 'FAILED' ? (
              <span className="badge badge-unpaid">Failed — retry</span>
            ) : (
              <span className="badge" style={{ background: '#f3f4f6', color: '#6b7280' }}>Not registered</span>
            )}
          </div>
          {(!invoice.einvoice_status || invoice.einvoice_status === 'NOT_APPLICABLE' || invoice.einvoice_status === 'FAILED') && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={async () => {
                try {
                  const res = await window.electronAPI?.generateEinvoice?.(Number(id));
                  if (res?.status === 'REGISTERED') setToast({ message: 'E-Invoice registered successfully!', severity: 'success' });
                  else setToast({ message: 'E-Invoice queued for background registration.', severity: 'success' });
                  window.electronAPI?.getInvoice(Number(id)).then(setInvoice);
                } catch (e) {
                  setToast({ message: e.message || 'Registration failed', severity: 'error' });
                }
              }}
            >
              Register now
            </button>
          )}
        </div>

        {invoice.einvoice_status === 'REGISTERED' && invoice.signed_qr ? (
          <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginTop: 12 }}>
            <img
              src={`data:image/png;base64,${invoice.signed_qr}`}
              alt="Official Portal QR"
              style={{ width: 96, height: 96, border: '1px solid var(--line)', borderRadius: 4 }}
            />
            <div style={{ fontSize: 12 }}>
              <div><strong style={{ color: 'var(--stone)' }}>IRN:</strong> <span style={{ fontFamily: 'var(--font-mono)' }}>{invoice.einvoice_irn || invoice.irn}</span></div>
              {invoice.ack_no && <div><strong style={{ color: 'var(--stone)' }}>Ack No:</strong> {invoice.ack_no}</div>}
              {invoice.ack_date && <div><strong style={{ color: 'var(--stone)' }}>Ack Date:</strong> {invoice.ack_date}</div>}
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--stone-light)', fontStyle: 'italic', marginTop: 4 }}>
            {invoice.einvoice_status === 'QUEUED'
              ? 'Job is queued in background worker. Official portal IRN and QR will be populated upon issuance.'
              : invoice.einvoice_status === 'FAILED'
              ? `Portal rejected: ${invoice.einvoice_error || 'Network/auth error'}. Click "Register now" to retry.`
              : 'Invoice is valid locally for accounting and billing. No official IRN or QR has been issued yet.'}
          </div>
        )}
      </div>

      {invoice.delivery_note_ref || invoice.buyers_order_no || invoice.dispatch_doc_no || invoice.dispatched_through || invoice.bill_of_lading_no || invoice.terms_of_delivery ? (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Truck size={16} color="var(--stone)" />
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 15 }}>Shipping Details</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
            {[
              ['Delivery Note Ref', invoice.delivery_note_ref],
              ["Buyer's Order No", invoice.buyers_order_no],
              ['Dispatch Doc No', invoice.dispatch_doc_no],
              ['Dispatched Through', invoice.dispatched_through],
              ['Vehicle No', invoice.vehicle_no],
              ['Bill of Lading / LR-RR No', invoice.bill_of_lading_no],
              ['Terms of Delivery', invoice.terms_of_delivery],
              ['Mode / Terms of Payment', invoice.mode_terms_of_payment],
              ['Destination', invoice.destination],
            ].filter(([, v]) => v).map(([label, value]) => (
              <div key={label}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--stone-light)' }}>{label}</div>
                <div style={{ fontSize: 13, fontWeight: label === 'Vehicle No' ? 600 : 400 }}>{value}</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Items</h2>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>#</th><th>Description</th><th>HSN/SAC</th><th style={{ textAlign: 'right' }}>Qty</th><th style={{ textAlign: 'right' }}>Rate</th><th style={{ textAlign: 'right' }}>Disc%</th><th style={{ textAlign: 'right' }}>Taxable</th><th style={{ textAlign: 'right' }}>CGST</th><th style={{ textAlign: 'right' }}>SGST/IGST</th><th style={{ textAlign: 'right' }}>Total</th></tr>
            </thead>
            <tbody>
              {(invoice.items || []).map((item, idx) => (
                <tr key={item.id}>
                  <td>{idx + 1}</td>
                  <td>{item.description}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{item.hsn_code || '-'}</td>
                  <td style={{ textAlign: 'right' }}>{item.quantity} {item.unit}</td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(item.rate)}</td>
                  <td style={{ textAlign: 'right' }}>{item.discount_percent > 0 ? `${item.discount_percent}%` : '-'}</td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(item.taxable_value)}</td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{item.cgst > 0 ? formatCurrency(item.cgst) : '-'}</td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{item.igst > 0 ? formatCurrency(item.igst) : (item.sgst > 0 ? formatCurrency(item.sgst) : '-')}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{formatCurrency(item.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <div>
          {invoice.notes && (
            <div className="card card-pad" style={{ marginBottom: 16 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>Notes</div>
              <div style={{ fontSize: 13 }}>{invoice.notes}</div>
            </div>
          )}
          {invoice.terms && (
            <div className="card card-pad">
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>Terms & Conditions</div>
              <div style={{ fontSize: 13 }}>{invoice.terms}</div>
            </div>
          )}
        </div>
        <div className="card card-pad">
          <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Summary</h3>
          {[
            ['Sub Total', formatCurrency(invoice.sub_total)],
            ...(invoice.discount_total > 0 ? [['Discount', `(${formatCurrency(invoice.discount_total)})`]] : []),
            ['Taxable Value', formatCurrency(invoice.sub_total - invoice.discount_total)],
            ...(invoice.cgst_total > 0 ? [['CGST @ 50%', formatCurrency(invoice.cgst_total)]] : []),
            ...(invoice.sgst_total > 0 ? [['SGST @ 50%', formatCurrency(invoice.sgst_total)]] : []),
            ...(invoice.igst_total > 0 ? [['IGST', formatCurrency(invoice.igst_total)]] : []),
            ...(invoice.cess_total > 0 ? [['Cess', formatCurrency(invoice.cess_total)]] : []),
          ].map(([label, value]) => (
            <div key={label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 13 }}>
              <span style={{ color: 'var(--stone)' }}>{label}</span><span>{value}</span>
            </div>
          ))}
          <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '8px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
            <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 600 }}>Grand Total:</span>
            <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, color: 'var(--accent-dark)' }}>₹ {formatCurrency(invoice.grand_total)}</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--stone-light)', fontStyle: 'italic', marginTop: 8 }}>{invoice.amount_in_words}</div>
        </div>
      </div>

      {toast && (
        <div className={toast.severity === 'error' ? 'toast toast-error' : 'toast'}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
