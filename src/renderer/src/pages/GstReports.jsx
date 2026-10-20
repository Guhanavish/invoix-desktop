import React, { useState, useEffect } from 'react';
import { BarChart3 } from 'lucide-react';

const formatCurrency = (val) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val || 0);

export default function GstReports() {
  const [tab, setTab] = useState('gstr1');
  const [from, setFrom] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 10); });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [gstr1, setGstr1] = useState(null);
  const [gstr3b, setGstr3b] = useState(null);
  const companyId = localStorage.getItem('activeCompanyId');

  useEffect(() => {
    (async () => {
      if (tab === 'gstr1') { const data = await window.electronAPI?.getGSTR1(from, to, companyId || null); setGstr1(data || null); }
      else { const data = await window.electronAPI?.getGSTR3B(from, to, companyId || null); setGstr3b(data || null); }
    })();
  }, [tab, from, to, companyId]);

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <BarChart3 size={24} color="var(--accent)" />
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>GST Reports</h1>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <select className="select" style={{ width: 200 }} value={tab} onChange={(e) => setTab(e.target.value)}>
            <option value="gstr1">GSTR-1 (Sales)</option><option value="gstr3b">GSTR-3B (Summary)</option>
          </select>
          <input className="input" type="date" style={{ width: 160 }} value={from} onChange={(e) => setFrom(e.target.value)} />
          <input className="input" type="date" style={{ width: 160 }} value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>

      {tab === 'gstr1' && gstr1 && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 16 }}>
            {[
              ['Total Invoices', gstr1.count],
              ['Total Taxable Value', formatCurrency(gstr1.totalTaxable)],
              ['CGST+SGST', formatCurrency(gstr1.totalCgst + gstr1.totalSgst)],
              ['IGST', formatCurrency(gstr1.totalIgst)],
            ].map(([label, value]) => (
              <div key={label} className="card card-pad" style={{ textAlign: 'center' }}>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, color: 'var(--ink)' }}>{value}</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)' }}>{label}</div>
              </div>
            ))}
          </div>

          <div className="card" style={{ overflow: 'hidden', marginBottom: 16 }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>B2B Invoices ({gstr1.b2b.length})</div>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Invoice No</th><th>Date</th><th>Customer</th><th>GSTIN</th><th style={{ textAlign: 'right' }}>Taxable</th><th style={{ textAlign: 'right' }}>CGST</th><th style={{ textAlign: 'right' }}>SGST</th><th style={{ textAlign: 'right' }}>IGST</th><th style={{ textAlign: 'right' }}>Total</th></tr></thead>
                <tbody>
                  {gstr1.b2b.map((inv, i) => (
                    <tr key={i}>
                      <td style={{ fontWeight: 600 }}>{inv.invoice_no}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_date}</td>
                      <td>{inv.customer_name}</td>
                      <td><span className="badge badge-neutral">{inv.customer_gstin || 'URP'}</span></td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.sub_total)}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{inv.cgst_total > 0 ? formatCurrency(inv.cgst_total) : '-'}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{inv.sgst_total > 0 ? formatCurrency(inv.sgst_total) : '-'}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{inv.igst_total > 0 ? formatCurrency(inv.igst_total) : '-'}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.grand_total)}</td>
                    </tr>
                  ))}
                  {gstr1.b2b.length === 0 && <tr><td colSpan={9} style={{ textAlign: 'center', padding: 24, color: 'var(--stone)' }}>No B2B invoices</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          {gstr1.b2c.length > 0 && (
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>B2C Invoices ({gstr1.b2c.length})</div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Invoice No</th><th>Date</th><th>Customer</th><th style={{ textAlign: 'right' }}>Taxable</th><th style={{ textAlign: 'right' }}>Total</th></tr></thead>
                  <tbody>
                    {gstr1.b2c.map((inv, i) => (
                      <tr key={i}>
                        <td style={{ fontWeight: 600 }}>{inv.invoice_no}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_date}</td>
                        <td>{inv.customer_name}</td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.sub_total)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.grand_total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'gstr3b' && gstr3b && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
            <div className="card card-pad">
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>Outward Supplies (Sales)</div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, color: 'var(--ink)', margin: '8px 0' }}>{formatCurrency(gstr3b.sales.taxable)}</div>
              <div style={{ fontSize: 13, marginBottom: 8 }}>Invoices: {gstr3b.sales.count}</div>
              <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                <div>CGST: {formatCurrency(gstr3b.sales.cgst)}</div>
                <div>SGST: {formatCurrency(gstr3b.sales.sgst)}</div>
                <div>IGST: {formatCurrency(gstr3b.sales.igst)}</div>
                <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '4px 0' }} />
                <div style={{ fontWeight: 600 }}>Total Tax: {formatCurrency(gstr3b.sales.totalTax)}</div>
              </div>
            </div>
            <div className="card card-pad">
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>Inward Supplies (Purchases)</div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, color: 'var(--ink)', margin: '8px 0' }}>{formatCurrency(gstr3b.purchases.taxable)}</div>
              <div style={{ fontSize: 13, marginBottom: 8 }}>Invoices: {gstr3b.purchases.count}</div>
              <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                <div>CGST: {formatCurrency(gstr3b.purchases.cgst)}</div>
                <div>SGST: {formatCurrency(gstr3b.purchases.sgst)}</div>
                <div>IGST: {formatCurrency(gstr3b.purchases.igst)}</div>
                <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: '4px 0' }} />
                <div style={{ fontWeight: 600 }}>Total Tax: {formatCurrency(gstr3b.purchases.totalTax)}</div>
              </div>
            </div>
            <div className="card card-pad" style={{ border: `2px solid ${gstr3b.netTaxLiability >= 0 ? 'var(--success)' : 'var(--danger)'}` }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--stone-light)', marginBottom: 4 }}>Net Tax Liability</div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, color: gstr3b.netTaxLiability >= 0 ? 'var(--success)' : 'var(--danger)', margin: '8px 0' }}>{formatCurrency(Math.abs(gstr3b.netTaxLiability))}</div>
              <div style={{ fontSize: 13 }}>{gstr3b.netTaxLiability >= 0 ? 'Payable (Output - Input)' : 'Refundable (Input exceeds Output)'}</div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>Sales Details</div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th style={{ textAlign: 'right' }}>Taxable</th></tr></thead>
                  <tbody>
                    {(gstr3b.salesList || []).length === 0 ? <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--stone)' }}>No sales</td></tr> : (gstr3b.salesList || []).map((inv, i) => (
                      <tr key={i}><td style={{ fontWeight: 600 }}>{inv.invoice_no}</td><td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_date}</td><td>{inv.customer_name}</td><td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.sub_total)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: 14 }}>Purchase Details</div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Bill</th><th>Date</th><th>Supplier</th><th style={{ textAlign: 'right' }}>Taxable</th></tr></thead>
                  <tbody>
                    {(gstr3b.purchasesList || []).length === 0 ? <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--stone)' }}>No purchases</td></tr> : (gstr3b.purchasesList || []).map((inv, i) => (
                      <tr key={i}><td style={{ fontWeight: 600 }}>{inv.invoice_no}</td><td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_date}</td><td>{inv.supplier_name}</td><td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.sub_total)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'gstr1' && !gstr1 && <div className="card card-pad" style={{ textAlign: 'center', padding: 32, color: 'var(--stone)' }}>Select a date range and the report will load automatically.</div>}
    </div>
  );
}
