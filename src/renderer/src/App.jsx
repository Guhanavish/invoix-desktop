import React, { useState, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import ErrorBoundary from './components/ErrorBoundary';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Customers from './pages/Customers';
import Products from './pages/Products';
import Invoices from './pages/Invoices';
import NewInvoice from './pages/NewInvoice';
import InvoiceView from './pages/InvoiceView';
import Ledger from './pages/Ledger';
import Accounting from './pages/Accounting';
import GstReports from './pages/GstReports';
import Approvals from './pages/Approvals';
import Settings from './pages/Settings';
import CompanySwitcher from './pages/CompanySwitcher';

function RequireCompany({ children }) {
  const [ready, setReady] = useState(false);
  const hasSession = sessionStorage.getItem('companySelected') === 'true';

  useEffect(() => {
    setReady(true);
  }, []);

  if (!ready) return null;
  if (!hasSession) return <Navigate to="/switch-company" replace />;
  return children;
}

export default function App() {
  return (
    <ErrorBoundary>
      <Routes>
        {/* Standalone — no sidebar/header chrome, so the company cards never
            overlap the nav or get cut off (fixes Manage Organizations layout). */}
        <Route path="/switch-company" element={<CompanySwitcher />} />
        <Route path="/*" element={
          <RequireCompany>
            <Layout />
          </RequireCompany>
        }>
          <Route index element={<Dashboard />} />
          <Route path="customers" element={<Customers />} />
          <Route path="products" element={<Products />} />
          <Route path="invoices" element={<Invoices />} />
          <Route path="invoices/new" element={<NewInvoice />} />
          <Route path="invoices/:id" element={<InvoiceView />} />
          <Route path="ledger" element={<Ledger />} />
          <Route path="accounting" element={<Accounting />} />
          <Route path="gst-reports" element={<GstReports />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}
