import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, FileText, Printer, Truck, Loader2, ListOrdered, IndianRupee, CheckCircle2, Scale, Eye } from 'lucide-react';
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Toast from '../components/Toast';
import InvoicePaper from '../components/InvoicePaper';
import { formatDisplayDate } from '../lib/date';

const formatCurrency = (val) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);
const formatDate = (dateStr) => formatDisplayDate(dateStr);
const TOAST_MS = 4000;

export default function InvoiceView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [invoice, setInvoice] = useState(null);
  const [company, setCompany] = useState(null);
  const [toast, setToast] = useState(null);
  const [printing, setPrinting] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('paper'); // 'paper' | 'details'
  const [includeAnnexure, setIncludeAnnexure] = useState(false);
  const toastTimer = useRef(null);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setInvoice(null);
    setCompany(null);
    Promise.resolve(window.electronAPI?.getInvoice(Number(id)))
      .then((result) => {
        if (!alive) return;
        setInvoice(result || null);
        setCompany(result?.company || null);
        if (result) {
          setIncludeAnnexure(Boolean(result.include_eway_annexure || result.eway_bill_no || result.eway_bill?.eway_bill_no));
        }
      })
      .catch(() => {
        if (alive) {
          setInvoice(null);
          setCompany(null);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const handlePdf = async () => {
    try {
      const result = await window.electronAPI?.generateInvoicePdf(Number(id), { includeAnnexure });
      if (result?.success) showToast(`PDF saved: ${result.filePath}`, 'success');
      else if (result?.cancelled) showToast('PDF save was cancelled.', 'info');
      else showToast(result?.error || 'Error generating PDF', 'error');
    } catch (err) { showToast(err?.message || 'Error generating PDF', 'error'); }
  };

  // Prints the GENERATED invoice PDF (same file the PDF button saves),
  // never a screenshot of this screen.
  const handlePrint = async () => {
    setPrinting(true);
    try {
      const result = await window.electronAPI?.printInvoicePdf(Number(id), { includeAnnexure });
      if (result?.success) showToast(`Sent generated PDF to printer: ${result.fileName}`, 'success');
      else if (result?.cancelled) showToast('Print dialog was cancelled.', 'info');
      else showToast(result?.error || 'Print failed.', 'error');
    } catch (err) {
      showToast(err?.message || 'Print failed.', 'error');
    } finally {
      setPrinting(false);
    }
  };

  const handleRegisterEinvoice = async () => {
    if (registering) return;
    setRegistering(true);
    try {
      const res = await window.electronAPI?.generateEinvoice?.(Number(id));
      const status = res?.status;
      if (status === 'REGISTERED') showToast('E-Invoice registered successfully!', 'success');
      else if (status === 'QUEUED' || status === 'PENDING' || status === 'IN_PROGRESS') showToast('E-Invoice queued for background registration.', 'info');
      else if (status === 'FAILED') showToast(res?.error || res?.message || 'E-Invoice registration failed.', 'error');
      else showToast('No registration status was returned. Check the invoice status before retrying.', 'warning');
      const refreshed = await window.electronAPI?.getInvoice(Number(id));
      if (refreshed) setInvoice(refreshed);
    } catch (e) {
      showToast(e?.message || 'Registration failed', 'error');
    } finally {
      setRegistering(false);
    }
  };

  if (loading) {
    return (
      <div className="page">
        <div className="empty-state">
          <Loader2 size={28} className="spin" />
          <div className="empty-title">Loading invoice…</div>
        </div>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="page">
        <EmptyState
          icon={FileText}
          title="Invoice not found"
          subtitle="It may have been deleted, or this link points to a missing record."
        />
        <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/invoices')}>
            <ArrowLeft size={14} /> Back to invoices
          </button>
        </div>
      </div>
    );
  }

  const isPurchase = invoice.type === 'Purchase';

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          icon={FileText}
          title={`${isPurchase ? 'Purchase Bill' : 'Invoice'} ${invoice.invoice_no}`}
          subtitle={`${formatDate(invoice.invoice_date)} · ${invoice.customer_name || 'Walk-in customer'}`}
          badge={
            <>
              <span className={`badge ${isPurchase ? 'badge-unpaid' : 'badge-paid'}`}>{isPurchase ? 'Purchase' : 'Sales'}</span>
              <span className="badge badge-neutral">{invoice.supply_type}</span>
              {Boolean(invoice.is_reverse_charge) && <span className="badge badge-unpaid">Reverse Charge</span>}
            </>
          }
          actions={
            <>
              {Boolean(invoice.eway_bill_no || invoice.eway_bill?.eway_bill_no || invoice.eway_bill?.transport_mode || invoice.eway_bill?.cewb_no) && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, marginRight: 6, cursor: 'pointer' }}>
                  <input type="checkbox" checked={includeAnnexure} onChange={(e) => setIncludeAnnexure(e.target.checked)} />
                  <span>Include e-Way Annexure</span>
                </label>
              )}
              <div style={{ display: 'inline-flex', background: 'var(--paper-2)', padding: 2, borderRadius: 8, border: '1px solid var(--line)' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${view === 'paper' ? 'btn-primary' : 'btn-ghost'}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setView('paper')}
                >
                  <Eye size={13} /> Paper view
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${view === 'details' ? 'btn-primary' : 'btn-ghost'}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setView('details')}
                >
                  <FileText size={13} /> Details
                </button>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/invoices')}>
                <ArrowLeft size={16} /> Back
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handlePrint} disabled={printing} title="Print the generated invoice PDF">
                <Printer size={14} /> {printing ? 'Preparing…' : 'Print'}
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handlePdf}>
                <FileText size={14} /> PDF
              </button>
            </>
          }
        />

        <FolioStrip
          items={[
            {
              label: 'Line items',
              value: (invoice.items || []).length,
              meta: invoice.supply_type || 'Supply',
              icon: ListOrdered,
            },
            {
              label: 'Grand total',
              value: `₹${formatCurrency(invoice.grand_total)}`,
              meta: 'Inclusive of tax',
              icon: IndianRupee,
              accent: true,
            },
            {
              label: 'Paid',
              value: `₹${formatCurrency(invoice.paid_amount)}`,
              meta: Number(invoice.grand_total || 0) > 0
                ? `${Math.round((Number(invoice.paid_amount || 0) / Number(invoice.grand_total || 1)) * 100)}% settled`
                : 'No amount due',
              icon: CheckCircle2,
            },
            {
              label: 'Balance',
              value: `₹${formatCurrency(Number(invoice.grand_total || 0) - Number(invoice.paid_amount || 0))}`,
              meta: Number(invoice.grand_total || 0) - Number(invoice.paid_amount || 0) > 0.005 ? 'Still receivable' : 'Settled in full',
              icon: Scale,
            },
          ]}
        />
      </div>

      {view === 'paper' ? (
        <InvoicePaper invoice={invoice} company={company} onPrint={handlePrint} />
      ) : (
        <>
          <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          <div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>
              {isPurchase ? 'Vendor (Supplier)' : 'Bill From (Supplier)'}
            </div>
            {invoice.bill_from_address ? (
              <div style={{ fontSize: 13, color: 'var(--stone)', whiteSpace: 'pre-wrap' }}>{invoice.bill_from_address}</div>
            ) : (
              <>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600 }}>{isPurchase ? invoice.customer_name : (company?.name || 'My Company')}</div>
                <div style={{ fontSize: 13, color: 'var(--stone)' }}>{isPurchase ? invoice.customer_address : company?.address}</div>
                <div style={{ fontSize: 13, color: 'var(--stone)' }}>{isPurchase ? `${invoice.customer_city}${invoice.customer_pincode ? ` - ${invoice.customer_pincode}` : ''}` : `${company?.city}${company?.pincode ? ` - ${company.pincode}` : ''}`}</div>
                <div style={{ fontSize: 13, color: 'var(--stone)' }}>GSTIN: {isPurchase ? (invoice.customer_gstin || 'URP') : (company?.gstin || 'N/A')}</div>
              </>
            )}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>Bill To</div>
            {invoice.bill_to_address ? (
              <div style={{ fontSize: 13, color: 'var(--stone)', whiteSpace: 'pre-wrap' }}>{invoice.bill_to_address}</div>
            ) : (
              <>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600 }}>{isPurchase ? (company?.name || 'My Company') : invoice.customer_name}</div>
                <div style={{ fontSize: 13, color: 'var(--stone)' }}>{isPurchase ? company?.address : invoice.customer_address}</div>
                <div style={{ fontSize: 13, color: 'var(--stone)' }}>{isPurchase ? `${company?.city}${company?.pincode ? ` - ${company.pincode}` : ''}` : `${invoice.customer_city}${invoice.customer_pincode ? ` - ${invoice.customer_pincode}` : ''}`}</div>
                <div style={{ fontSize: 13, color: 'var(--stone)' }}>GSTIN: {isPurchase ? (company?.gstin || 'N/A') : (invoice.customer_gstin || 'URP')}</div>
              </>
            )}
          </div>
        </div>
        <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '16px 0' }} />
        {(invoice.dispatch_from_address || invoice.ship_to_address) && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, marginBottom: 16 }}>
            <div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>Dispatch From</div>
              <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{invoice.dispatch_from_address || 'Same as Bill From'}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--stone)', marginBottom: 4 }}>Ship To / Consignee</div>
              <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{invoice.ship_to_address || 'Same as Bill To'}</div>
            </div>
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
      <div className="card card-pad" style={{ marginBottom: 16, background: invoice.einvoice_status === 'REGISTERED' ? 'var(--paper-2)' : 'transparent' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 15 }}>Statutory E-Invoice & E-Way Bill</span>
            {invoice.einvoice_status === 'REGISTERED' || (invoice.irn && invoice.einvoice_status !== 'FAILED') ? (
              <span className="badge badge-paid">Registered</span>
            ) : invoice.einvoice_status === 'QUEUED' ? (
              <span className="badge" style={{ background: 'var(--accent-soft)', color: 'var(--warn-ink)' }}>Queued</span>
            ) : invoice.einvoice_status === 'FAILED' ? (
              <span className="badge badge-unpaid">Failed — retry</span>
            ) : (
              <span className="badge" style={{ background: 'var(--paper-2)', color: 'var(--stone-light)' }}>Not registered</span>
            )}
          </div>
          {(!invoice.einvoice_status || invoice.einvoice_status === 'NOT_APPLICABLE' || invoice.einvoice_status === 'FAILED') && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleRegisterEinvoice}
              disabled={registering}
            >
              {registering ? <><Loader2 size={13} className="spin" /> Registering…</> : 'Register now'}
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

      {invoice.delivery_note_ref || invoice.supplier_ref || invoice.buyers_order_no || invoice.dispatch_doc_no || invoice.dispatched_through || invoice.bill_of_lading_no || invoice.terms_of_delivery || invoice.mode_terms_of_payment || invoice.other_references ? (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Truck size={16} color="var(--stone)" />
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 15 }}>Trade References &amp; Dispatch Details</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
            {[
              ['Delivery Note Ref', invoice.delivery_note_ref ? `${invoice.delivery_note_ref}${invoice.delivery_note_date ? ` (${formatDate(invoice.delivery_note_date)})` : ''}` : ''],
              ['Supplier / Seller Ref', invoice.supplier_ref ? `${invoice.supplier_ref}${invoice.supplier_ref_date ? ` (${formatDate(invoice.supplier_ref_date)})` : ''}` : ''],
              ['Other References', invoice.other_references],
              ["Buyer's Order No", invoice.buyers_order_no ? `${invoice.buyers_order_no}${invoice.buyers_order_date ? ` (${formatDate(invoice.buyers_order_date)})` : ''}` : ''],
              ['Dispatch Doc No', invoice.dispatch_doc_no],
              ['Dispatched Through', invoice.dispatched_through],
              ['Vehicle No', invoice.vehicle_no],
              ['Bill of Lading / LR-RR No', invoice.bill_of_lading_no ? `${invoice.bill_of_lading_no}${invoice.bill_of_lading_date ? ` (${formatDate(invoice.bill_of_lading_date)})` : ''}` : ''],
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
                  <td>
                    <div>{item.description}</div>
                    {(item.item_notes || item.pack_count || item.pack_type || item.net_weight > 0 || item.mrp_marginal) && (
                      <div style={{ fontSize: 11, color: 'var(--stone)', marginTop: 2 }}>
                        {[item.item_notes, item.pack_count || item.pack_type ? `${item.pack_count || ''} ${item.pack_type || ''}`.trim() : '', item.net_weight > 0 ? `Net: ${item.net_weight} ${item.net_weight_unit || ''}`.trim() : '', item.mrp_marginal ? `MRP/Marg: ${item.mrp_marginal}` : ''].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{item.hsn_code || '-'}</td>
                  <td style={{ textAlign: 'right' }}>{item.quantity} {item.unit}</td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(item.rate)}{item.rate_per_unit ? ` / ${item.rate_per_unit}` : ''}</td>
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

      {/* Tax Breakup Card */}
      {(() => {
        const items = invoice.items || [];
        const isInter = Number(invoice.igst_total) > 0;
        const showCess = Number(invoice.cess_total) > 0 || items.some((it) => Number(it.cess) > 0);
        return (
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Tax Breakup</h3>
            <div className="table-wrap">
              <table className="tbl" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>HSN/SAC</th>
                    <th style={{ textAlign: 'right' }}>Taxable Value</th>
                    {isInter ? (
                      <>
                        <th style={{ textAlign: 'center' }}>IGST %</th>
                        <th style={{ textAlign: 'right' }}>IGST Amount</th>
                      </>
                    ) : (
                      <>
                        <th style={{ textAlign: 'center' }}>CGST %</th>
                        <th style={{ textAlign: 'right' }}>CGST Amount</th>
                        <th style={{ textAlign: 'center' }}>SGST %</th>
                        <th style={{ textAlign: 'right' }}>SGST Amount</th>
                      </>
                    )}
                    {showCess && <th style={{ textAlign: 'right' }}>Cess</th>}
                    <th style={{ textAlign: 'right' }}>Total Tax</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, idx) => {
                    const taxable = Number(it.taxable_value) || 0;
                    const rate = Number(it.gst_rate) || 0;
                    // Stored amounts win even when they are legitimately zero;
                    // only a missing value falls back to the rate math.
                    const cgst = it.cgst != null ? Number(it.cgst) : (isInter ? 0 : (taxable * (rate / 2)) / 100);
                    const sgst = it.sgst != null ? Number(it.sgst) : (isInter ? 0 : (taxable * (rate / 2)) / 100);
                    const igst = it.igst != null ? Number(it.igst) : (isInter ? (taxable * rate) / 100 : 0);
                    const cess = it.cess != null ? Number(it.cess) : 0;
                    const totalTax = (isInter ? igst : cgst + sgst) + cess;
                    const exempt = rate === 0 && cess === 0 && !cgst && !sgst && !igst;
                    return (
                      <tr key={it.id || idx}>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>
                          {it.hsn_code || '-'}
                          {invoice.is_reverse_charge && <span className="badge badge-neutral" style={{ marginLeft: 6 }}>RCM</span>}
                          {exempt && <span className="badge badge-neutral" style={{ marginLeft: 6 }}>Exempt</span>}
                        </td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(taxable)}</td>
                        {isInter ? (
                          <>
                            <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{rate}%</td>
                            <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(igst)}</td>
                          </>
                        ) : (
                          <>
                            <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{rate / 2}%</td>
                            <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(cgst)}</td>
                            <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{rate / 2}%</td>
                            <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(sgst)}</td>
                          </>
                        )}
                        {showCess && <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(cess)}</td>}
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{formatCurrency(totalTax)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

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
            ['Taxable Value', formatCurrency(Number(invoice.sub_total || 0) - Number(invoice.discount_total || 0))],
            ...(invoice.cgst_total > 0 ? [['CGST', formatCurrency(invoice.cgst_total)]] : []),
            ...(invoice.sgst_total > 0 ? [['SGST', formatCurrency(invoice.sgst_total)]] : []),
            ...(invoice.igst_total > 0 ? [['IGST', formatCurrency(invoice.igst_total)]] : []),
            ...(invoice.cess_total > 0 ? [['Cess', formatCurrency(invoice.cess_total)]] : []),
            ...(Number(invoice.other_charges) ? [[invoice.other_charges_label || 'Other Charges', formatCurrency(invoice.other_charges)]] : []),
            ...(Number(invoice.round_off) ? [['Round-Off', `${Number(invoice.round_off) > 0 ? '+' : ''}${Number(invoice.round_off).toFixed(2)}`]] : []),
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
        </>
      )}

      <Toast message={toast?.message} type={toast?.severity || 'success'} />
    </div>
  );
}
