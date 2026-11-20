import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileText, Loader2, BarChart3, ArrowUpRight, Plus } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Reveal, AnimatedList } from '../components/ui';
import EmptyState from '../components/EmptyState';
import InvoiceStatus from '../components/InvoiceStatus';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [collections, setCollections] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const navigate = useNavigate();
  const chart = {
    grid: 'var(--line)',
    tick: 'var(--stone-light)',
    line: 'var(--accent)',
    tipBg: 'var(--paper)',
    tipBorder: 'var(--line)',
    tipText: 'var(--ink)'
  };
  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
  const statCards = [{
    label: 'Customers',
    key: 'totalCustomers',
    meta: 'Parties on file'
  }, {
    label: 'Products',
    key: 'totalProducts',
    meta: 'Catalogue lines'
  }, {
    label: 'Invoices',
    key: 'totalInvoices',
    meta: data?.dueInvoices ? `${data.dueInvoices} overdue` : 'None overdue'
  }, {
    label: 'Revenue',
    key: 'totalRevenue',
    isCurrency: true,
    meta: `This month ${new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(data?.monthlyRevenue || 0)}`
  }];
  useEffect(() => {
    const companyId = localStorage.getItem('activeCompanyId');
    let cancelled = false;
    setCollections(null);
    window.electronAPI?.collectionsGetWorkspace?.({
      companyId: Number(companyId) || 1
    }).then(result => {
      if (!cancelled) setCollections(result);
    }).catch(() => {
      if (!cancelled) setCollections({
        error: true
      });
    });
    setError('');
    Promise.resolve(window.electronAPI?.getDashboardData(companyId || null)).then(result => {
      if (!cancelled) {
        if (result) setData(result);else setError('Dashboard data is unavailable.');
      }
    }).catch(() => {
      if (!cancelled) setError('Unable to load the dashboard. Please try again.');
    });
    const interval = setInterval(() => {
      const storedId = localStorage.getItem('activeCompanyId');
      if (storedId !== companyId) setReloadKey(k => k + 1);
    }, 500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [reloadKey]);
  const formatCurrency = val => new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0
  }).format(val || 0);
  const displayDate = value => {
    if (!value) return null;
    const date = new Date(String(value).slice(0, 10) + 'T00:00:00');
    if (Number.isNaN(date.getTime())) return null;
    return { day: date.getDate(), month: date.toLocaleDateString('en-IN', { month: 'short' }) };
  };
  if (error) return <div className="page"><div className="empty-state"><p role="alert">{error}</p><button className="btn btn-accent" onClick={() => setReloadKey(k => k + 1)}>Try again</button></div></div>;
  if (!data) {
    return <div className="page">
        <div className="empty-state">
          <Loader2 size={24} className="spin" />
          <div className="empty-title">Loading dashboard…</div>
        </div>
      </div>;
  }
  const outstanding = formatCurrency(data.totalPending);
  return <div className="page atelier-dashboard">
      <Reveal>
        <header className="dash-hero">
          <div className="dash-hero-copy">
            <span className="dash-eyebrow">
              <span className="atelier-heading-rule" aria-hidden="true" />
              {collections?.company?.name || today}
            </span>
            <h1 className="dash-title">
              Billing <i>overview</i>
            </h1>
          </div>
          <div className="dash-hero-side">
            <button type="button" className="btn btn-accent btn-sm" onClick={() => navigate('/invoices/new')}>
              <Plus size={15} /> New invoice
            </button>
          </div>
        </header>
      </Reveal>

      <section className="atelier-receivables" aria-label="Accounts receivable">
        <div className="atelier-artwork" aria-hidden="true" />
        <div className="atelier-glass-light" aria-hidden="true" />
        <div className="atelier-summary">
          <span className="atelier-kicker"><FileText size={15} />Accounts receivable</span>
          <div><p>Outstanding balance</p><div className={outstanding.length > 12 ? "atelier-worth is-long-balance" : "atelier-worth"}>{outstanding}</div></div>
          <div className="atelier-subtotals"><div><span>Overdue</span><strong>{formatCurrency(data.totalDue)}</strong></div><div><span>Due later</span><strong>{formatCurrency(Math.max(0, (data.totalPending || 0) - (data.totalDue || 0)))}</strong></div></div>
        </div>
      </section>
      <div className="atelier-register-grid">
      <Reveal delay={3}>
        <div className="table-card dash-recent">
          <div className="dash-panel-head">
            <div>
              <h2 className="dash-panel-title">
                Recent <i>invoices</i>
              </h2>
            </div>
            <button type="button" className="ink-link" onClick={() => navigate('/invoices')}>
              All invoices <ArrowUpRight size={13} />
            </button>
          </div>
          <AnimatedList className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th>Status</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recentInvoices || []).length === 0 ? <tr>
                    <td colSpan={4} className="tbl-empty">No invoices yet.</td>
                  </tr> : (data?.recentInvoices || []).map(invoice => {
                  const issued = displayDate(invoice.invoice_date);
                  return <tr key={invoice.id} onClick={() => navigate(`/invoices/${invoice.id}`)} style={{ cursor: 'pointer' }}>
                      <td className="mono strong"><button className="atelier-invoice-link" onClick={event => {
                      event.stopPropagation();
                      navigate(`/invoices/${invoice.id}`);
                    }}>{invoice.invoice_no}</button>
                      {issued && <small className="record-detail">{issued.day} {issued.month}</small>}
                    </td>
                      <td>{invoice.customer_name}</td>
                      <td><InvoiceStatus invoice={invoice} /></td>
                      <td className="num mono strong">{formatCurrency(invoice.grand_total)}</td>
                    </tr>;
                })}
              </tbody>
            </table>
          </AnimatedList>
        </div>
      </Reveal>
        <Reveal delay={2}>
          <div className="ink-panel">
            <div className="ink-panel-head">
              <h2 className="ink-kicker">Collections</h2>
              <button className="ink-link" onClick={() => navigate('/collections')}>View all <ArrowUpRight size={13} /></button>
            </div>
            <div className="ink-panel-body atelier-collections">
              {collections?.error ? <p>Unable to load collections. Open Collections to try again.</p> : !collections ? <p>Loading collections…</p> : (collections.invoices || []).length === 0 ? <p>No outstanding sales invoices.</p> : (collections.invoices || []).slice(0, 3).map(invoice => {
                const due = displayDate(invoice.due_date || invoice.invoice_date);
                return <button type="button" key={invoice.id} className="atelier-due-row" onClick={() => navigate(`/invoices/${invoice.id}`)}>
                  {due && <span className="atelier-due-date"><small>{due.month}</small><strong>{due.day}</strong></span>}
                  <span><strong>{invoice.customer_name}</strong><small>{invoice.invoice_no} · {invoice.days_overdue > 0 ? 'Overdue' : 'Open'}</small></span>
                  <b>{formatCurrency(invoice.balance)}</b>
                </button>;
              })}
            </div>
          </div>
        </Reveal>
      </div>
      <div className="atelier-counts">{statCards.map(card => <button key={card.key} className="atelier-metric" onClick={() => navigate(card.key === 'totalCustomers' ? '/customers' : card.key === 'totalProducts' ? '/products' : '/invoices')}><span className="folio-label">{card.label}</span><strong className="folio-value">{card.isCurrency ? formatCurrency(data[card.key]) : data[card.key]}</strong><span className="folio-meta">{card.meta}</span></button>)}</div>
        <Reveal delay={1}>
          <div className="card dash-panel">
            <div className="dash-panel-head">
              <div>
                <span className="dash-panel-kicker">Revenue · trailing 12 months</span>
                <h2 className="dash-panel-title">
                  Revenue <i>trend</i>
                </h2>
              </div>
              <span className="dash-panel-note">Gross · INR</span>
            </div>
            <div className="card-body">
              {(data?.monthlyData || []).some(row => Number(row.total) > 0) ? <ResponsiveContainer width="100%" height={260}>
                  <LineChart data={data?.monthlyData || []} margin={{
                  top: 8,
                  right: 20,
                  left: 0,
                  bottom: 0
                }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chart.grid} vertical={false} />
                    <XAxis dataKey="month" tick={{
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono',
                    fill: chart.tick
                  }} axisLine={{
                    stroke: chart.grid
                  }} tickLine={false} tickFormatter={value => {
                    const parts = String(value || '').split('-');
                    if (parts.length !== 2) return value;
                    const date = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
                    const month = date.toLocaleDateString('en-IN', {
                      month: 'short'
                    });
                    return `${month} ${String(date.getFullYear()).slice(2)}`;
                  }} />
                    <YAxis tick={{
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono',
                    fill: chart.tick
                  }} axisLine={false} tickLine={false} tickFormatter={value => `₹${(value / 1000).toFixed(0)}K`} />
                    <Tooltip formatter={value => formatCurrency(value)} contentStyle={{
                    background: chart.tipBg,
                    border: `1px solid ${chart.tipBorder}`,
                    borderRadius: 8,
                    color: chart.tipText,
                    fontSize: 12
                  }} labelStyle={{
                    color: chart.tipText
                  }} />
                    <Line type="monotone" dataKey="total" stroke={chart.line} strokeWidth={2} dot={{
                    r: 3,
                    fill: chart.line,
                    strokeWidth: 0
                  }} activeDot={{
                    r: 5
                  }} />
                  </LineChart>
                </ResponsiveContainer> : <div className="dash-chart-empty">
                  <EmptyState icon={BarChart3} title="No revenue recorded yet" subtitle="Create your first invoice to start building the monthly trend." />
                </div>}
            </div>
          </div>
        </Reveal>

    </div>;
}
