import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Package, FileText, TrendingUp, Loader2, BarChart3, ArrowUpRight } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { CountUp, Reveal, AnimatedList } from '../components/ui';
import EmptyState from '../components/EmptyState';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const navigate = useNavigate();

  const chart = {
    grid: 'var(--line)',
    tick: 'var(--stone-light)',
    line: 'var(--accent)',
    tipBg: 'var(--paper)',
    tipBorder: 'var(--line)',
    tipText: 'var(--ink)',
  };

  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const statCards = [
    { label: 'Customers', key: 'totalCustomers', icon: Users, meta: 'Parties on file' },
    { label: 'Products', key: 'totalProducts', icon: Package, meta: 'Catalogue lines' },
    {
      label: 'Invoices',
      key: 'totalInvoices',
      icon: FileText,
      meta: data?.dueInvoices ? `${data.dueInvoices} overdue` : 'None overdue',
    },
    {
      label: 'Revenue',
      key: 'totalRevenue',
      icon: TrendingUp,
      accent: true,
      isCurrency: true,
      meta: `This month ${new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0,
      }).format(data?.monthlyRevenue || 0)}`,
    },
  ];

  useEffect(() => {
    const companyId = localStorage.getItem('activeCompanyId');
    window.electronAPI?.getDashboardData(companyId || null).then(setData);
    const interval = setInterval(() => {
      const storedId = localStorage.getItem('activeCompanyId');
      if (storedId !== companyId) setReloadKey((k) => k + 1);
    }, 500);
    return () => clearInterval(interval);
  }, [reloadKey]);

  const formatCurrency = (val) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val || 0);
  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    const p = String(dateStr).slice(0, 10).split('-');
    return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : dateStr;
  };

  if (!data) {
    return (
      <div className="page">
        <div className="empty-state">
          <Loader2 size={24} className="spin" />
          <div className="empty-title">Loading dashboard…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <Reveal>
        <header className="dash-hero">
          <div className="dash-hero-copy">
            <span className="dash-eyebrow">
              <span className="live-dot" aria-hidden="true" />
              Company folio · {today}
            </span>
            <h1 className="dash-title">
              The company <i>ledger</i>
            </h1>
            <p className="dash-sub">Company-wide activity, revenue trend, and the latest invoices.</p>
          </div>
          <div className="dash-hero-side">
            <span className="dash-date">Figures in INR · live book</span>
            <button type="button" className="btn btn-accent btn-sm" onClick={() => navigate('/invoices/new')}>
              <FileText size={14} /> New invoice
            </button>
          </div>
        </header>
      </Reveal>

      <Reveal delay={1}>
        <div className="folio-strip">
          {statCards.map((card, index) => {
            const Icon = card.icon;
            return (
              <div key={card.key} className={`folio-cell${card.accent ? ' is-accent' : ''}`}>
                <div className="folio-cell-top">
                  <span className="folio-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="folio-icon" aria-hidden="true">
                    <Icon size={14} />
                  </span>
                </div>
                <div>
                  <div className="folio-label">{card.label}</div>
                  <div className="folio-value">
                    {card.isCurrency ? (
                      <CountUp value={data?.[card.key]} format={(value) => formatCurrency(value)} />
                    ) : (
                      <CountUp value={data?.[card.key]} />
                    )}
                  </div>
                </div>
                <div className="folio-meta">{card.meta}</div>
              </div>
            );
          })}
        </div>
      </Reveal>

      <div className="dash-grid">
        <Reveal delay={1}>
          <div className="card dash-panel">
            <div className="dash-panel-head">
              <div>
                <span className="dash-panel-kicker">Revenue · trailing 12 months</span>
                <h3 className="dash-panel-title">
                  Monthly <i>press</i>
                </h3>
              </div>
              <span className="dash-panel-note">Gross · INR</span>
            </div>
            <div className="card-body">
              {(data?.monthlyData || []).some((row) => Number(row.total) > 0) ? (
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart data={data?.monthlyData || []} margin={{ top: 8, right: 20, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chart.grid} vertical={false} />
                    <XAxis
                      dataKey="month"
                      tick={{ fontSize: 11, fontFamily: 'JetBrains Mono', fill: chart.tick }}
                      axisLine={{ stroke: chart.grid }}
                      tickLine={false}
                      tickFormatter={(value) => {
                        const parts = String(value || '').split('-');
                        if (parts.length !== 2) return value;
                        const date = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
                        const month = date.toLocaleDateString('en-IN', { month: 'short' });
                        return `${month} ${String(date.getFullYear()).slice(2)}`;
                      }}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fontFamily: 'JetBrains Mono', fill: chart.tick }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(value) => `₹${(value / 1000).toFixed(0)}K`}
                    />
                    <Tooltip
                      formatter={(value) => formatCurrency(value)}
                      contentStyle={{
                        background: chart.tipBg,
                        border: `1px solid ${chart.tipBorder}`,
                        borderRadius: 8,
                        color: chart.tipText,
                        fontSize: 12,
                      }}
                      labelStyle={{ color: chart.tipText }}
                    />
                    <Line
                      type="monotone"
                      dataKey="total"
                      stroke={chart.line}
                      strokeWidth={2}
                      dot={{ r: 3, fill: chart.line, strokeWidth: 0 }}
                      activeDot={{ r: 5 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="dash-chart-empty">
                  <EmptyState
                    icon={BarChart3}
                    title="No revenue recorded yet"
                    subtitle="Create your first invoice to start building the monthly trend."
                  />
                </div>
              )}
            </div>
          </div>
        </Reveal>

        <Reveal delay={2}>
          <div className="ink-panel">
            <div className="ink-panel-head">
              <span className="ink-kicker">This month</span>
              <span className="ink-badge">Open book</span>
            </div>
            <div className="ink-panel-body">
              <div className="ink-total">
                <CountUp value={data?.monthlyRevenue} format={(value) => formatCurrency(value)} />
              </div>
              <div className="ink-caption">Revenue this month</div>
              <div className="ink-kv">
                <div className="ink-kv-row">
                  <span>Outstanding</span>
                  <b>{formatCurrency(data?.totalPending)}</b>
                </div>
                <div className="ink-kv-row">
                  <span>Overdue</span>
                  <b className={data?.dueInvoices ? 'is-danger' : undefined}>
                    {formatCurrency(data?.totalDue)}
                    {data?.dueInvoices
                      ? ` · ${data.dueInvoices} ${data.dueInvoices === 1 ? 'invoice' : 'invoices'}`
                      : ''}
                  </b>
                </div>
              </div>
              <div className="ink-foot">
                <span>{data?.totalInvoices || 0} invoices on file</span>
                <button type="button" className="ink-link" onClick={() => navigate('/invoices')}>
                  View ledger <ArrowUpRight size={13} />
                </button>
              </div>
            </div>
          </div>
        </Reveal>
      </div>

      <Reveal delay={3}>
        <div className="table-card dash-recent">
          <div className="dash-panel-head">
            <div>
              <span className="dash-panel-kicker">Latest activity</span>
              <h3 className="dash-panel-title">
                Recent <i>invoices</i>
              </h3>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/invoices')}>
              View all <ArrowUpRight size={13} />
            </button>
          </div>
          <AnimatedList className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recentInvoices || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="tbl-empty">No invoices yet.</td>
                  </tr>
                ) : (
                  (data?.recentInvoices || []).map((invoice) => (
                    <tr
                      key={invoice.id}
                      onClick={() => navigate(`/invoices/${invoice.id}`)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td className="mono strong">{invoice.invoice_no}</td>
                      <td className="mono">{formatDate(invoice.invoice_date)}</td>
                      <td>{invoice.customer_name}</td>
                      <td className="num mono strong">{formatCurrency(invoice.grand_total)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </AnimatedList>
        </div>
      </Reveal>
    </div>
  );
}
