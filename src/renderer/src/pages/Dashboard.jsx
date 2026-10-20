import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Package, FileText, TrendingUp } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useThemeMode } from '../contexts/ThemeContext';
import { CountUp, Reveal, SpotlightCard, AnimatedList } from '../components/ui';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const navigate = useNavigate();
  const { darkMode } = useThemeMode() || {};
  // Chart palette follows the app theme (fixed hex would vanish in dark mode)
  const chart = darkMode
    ? { grid: '#1e2a44', tick: '#8ea0b8', line: '#f1f5f9', tipBg: '#141d33', tipBorder: '#3b4c6e', tipText: '#e8eef7' }
    : { grid: '#f1f5f9', tick: '#64748b', line: '#0f172a', tipBg: '#ffffff', tipBorder: '#e2e8f0', tipText: '#0f172a' };

  const statCards = [
    { label: 'Customers', key: 'totalCustomers', icon: Users, accent: '#f59e0b' },
    { label: 'Products', key: 'totalProducts', icon: Package, accent: '#059669' },
    { label: 'Invoices', key: 'totalInvoices', icon: FileText, accent: '#0ea5e9' },
    { label: 'Revenue', key: 'totalRevenue', icon: TrendingUp, accent: '#8b5cf6', isCurrency: true },
  ];

  useEffect(() => {
    const companyId = localStorage.getItem('activeCompanyId');
    window.electronAPI?.getDashboardData(companyId || null).then(setData);
    const interval = setInterval(() => {
      const storedId = localStorage.getItem('activeCompanyId');
      if (storedId !== companyId) setReloadKey(k => k + 1);
    }, 500);
    return () => clearInterval(interval);
  }, [reloadKey]);

  const formatCurrency = (val) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val || 0);

  if (!data) {
    return <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}><div style={{ width: 24, height: 24, border: '2px solid var(--line-strong)', borderTopColor: 'var(--accent)', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} /></div>;
  }

  return (
    <div>
      <Reveal>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 20 }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em' }}>Dashboard</h1>
        <span className="chip-glass">Live</span>
      </div>
      </Reveal>

      <div className="stat-grid">
        {statCards.map((card, i) => {
          const Icon = card.icon;
          return (
            <Reveal key={card.key} delay={Math.min(i, 3)}>
            <SpotlightCard style={{ padding: 16, borderLeft: `3px solid ${card.accent}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ width: 36, height: 36, borderRadius: 8, background: `${card.accent}14`, border: `1px solid ${card.accent}30`, display: 'grid', placeItems: 'center', color: card.accent }}>
                  <Icon size={18} />
                </div>
                <div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--stone-light)' }}>{card.label}</div>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, marginTop: 2 }}>
                    {card.isCurrency
                      ? <CountUp value={data?.[card.key]} format={(v) => formatCurrency(v)} />
                      : <CountUp value={data?.[card.key]} />}
                  </div>
                </div>
              </div>
            </SpotlightCard>
            </Reveal>
          );
        })}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16, marginTop: 16 }}>
        <Reveal delay={1} className="card" style={{ padding: 16 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, marginBottom: 12 }}>Monthly Revenue</div>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={data?.monthlyData || []}>
              <CartesianGrid strokeDasharray="3 3" stroke={chart.grid} />
              <XAxis dataKey="month" tick={{ fontSize: 11, fontFamily: 'JetBrains Mono', fill: chart.tick }} axisLine={{ stroke: chart.grid }} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: chart.tick }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}K`} />
              <Tooltip formatter={(v) => formatCurrency(v)} contentStyle={{ background: chart.tipBg, border: `1px solid ${chart.tipBorder}`, borderRadius: 8, color: chart.tipText, fontSize: 12 }} labelStyle={{ color: chart.tipText }} />
              <Line type="monotone" dataKey="total" stroke={chart.line} strokeWidth={2} dot={{ r: 3, fill: chart.line }} />
            </LineChart>
          </ResponsiveContainer>
        </Reveal>
        <Reveal delay={2} className="card" style={{ padding: 16 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, marginBottom: 12 }}>This Month</div>
          <div style={{ textAlign: 'center', padding: '32px 0' }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, color: 'var(--ink)' }}><CountUp value={data?.monthlyRevenue} format={(v) => formatCurrency(v)} /></div>
            <div style={{ fontSize: 13, color: 'var(--stone-light)', marginTop: 4 }}>Revenue this month</div>
          </div>
        </Reveal>
      </div>

      <Reveal delay={2} className="card" style={{ marginTop: 16, padding: 16 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, marginBottom: 12 }}>Recent Invoices</div>
        <AnimatedList className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Invoice #</th><th>Date</th><th>Customer</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
            <tbody>
              {(data?.recentInvoices || []).map((inv) => (
                <tr key={inv.id} onClick={() => navigate(`/invoices/${inv.id}`)} style={{ cursor: 'pointer' }}>
                  <td style={{ fontWeight: 600, fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_no}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{inv.invoice_date}</td>
                  <td>{inv.customer_name}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{formatCurrency(inv.grand_total)}</td>
                </tr>
              ))}
              {(data?.recentInvoices || []).length === 0 && <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--stone-light)' }}>No invoices yet.</td></tr>}
            </tbody>
          </table>
        </AnimatedList>
      </Reveal>
    </div>
  );
}
