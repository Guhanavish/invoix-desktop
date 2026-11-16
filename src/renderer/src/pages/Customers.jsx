import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Pencil, Trash2, Search, Upload, Download, Users, BadgeCheck, MapPin, Mail } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import FolioStrip from '../components/FolioStrip';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import Toast from '../components/Toast';

const states = [
  { code: 1, name: 'Jammu & Kashmir' }, { code: 2, name: 'Himachal Pradesh' }, { code: 3, name: 'Punjab' },
  { code: 4, name: 'Chandigarh' }, { code: 5, name: 'Uttarakhand' }, { code: 6, name: 'Haryana' },
  { code: 7, name: 'Delhi' }, { code: 8, name: 'Rajasthan' }, { code: 9, name: 'Uttar Pradesh' },
  { code: 10, name: 'Bihar' }, { code: 11, name: 'Sikkim' }, { code: 12, name: 'Arunachal Pradesh' },
  { code: 13, name: 'Nagaland' }, { code: 14, name: 'Mizoram' }, { code: 15, name: 'Manipur' },
  { code: 16, name: 'Meghalaya' }, { code: 17, name: 'Tripura' }, { code: 18, name: 'Assam' },
  { code: 19, name: 'West Bengal' }, { code: 20, name: 'Jharkhand' }, { code: 21, name: 'Odisha' },
  { code: 22, name: 'Chhattisgarh' }, { code: 23, name: 'Madhya Pradesh' }, { code: 24, name: 'Gujarat' },
  { code: 25, name: 'Daman & Diu' }, { code: 26, name: 'Dadra & Nagar Haveli' }, { code: 27, name: 'Maharashtra' },
  { code: 28, name: 'Andhra Pradesh (Old)' }, { code: 29, name: 'Karnataka' }, { code: 30, name: 'Goa' },
  { code: 31, name: 'Lakshadweep' }, { code: 32, name: 'Kerala' }, { code: 33, name: 'Tamil Nadu' },
  { code: 34, name: 'Puducherry' }, { code: 35, name: 'Andaman & Nicobar' }, { code: 36, name: 'Telangana' },
  { code: 37, name: 'Andhra Pradesh' },
];

const emptyCustomer = { name: '', gstin: '', address: '', city: '', state_code: 0, state: '', pincode: '', phone: '', email: '' };

export default function Customers() {
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(emptyCustomer);
  const [editId, setEditId] = useState(null);
  const [toast, setToast] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    window.electronAPI?.getCustomers(search || null).then(setCustomers);
  }, [search]);

  useEffect(() => { load(); }, [load]);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    setTimeout(() => setToast(null), 4000);
  };

  const handleSave = async (event) => {
    event?.preventDefault();
    setSaving(true);
    try {
      const data = { ...form };
      const stateInfo = states.find((s) => s.code === Number(data.state_code));
      data.state = stateInfo?.name || '';
      if (editId) {
        await window.electronAPI?.updateCustomer(editId, data);
        showToast('Customer updated.');
      } else {
        await window.electronAPI?.createCustomer(data);
        showToast('Customer created.');
      }
      setDialogOpen(false);
      setForm(emptyCustomer);
      setEditId(null);
      load();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (customer) => {
    setForm(customer);
    setEditId(customer.id);
    setDialogOpen(true);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await window.electronAPI?.deleteCustomer(deleteTarget.id);
      showToast(`Customer “${deleteTarget.name}” deleted.`);
      setDeleteTarget(null);
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleImport = async () => {
    const result = await window.electronAPI?.importCustomers();
    if (result?.success) {
      showToast(`${result.imported} customers imported`);
      load();
    }
  };

  const handleExport = async () => {
    const result = await window.electronAPI?.exportCustomers();
    if (result?.success) showToast(`${result.count} customers exported`);
  };

  const withGstin = customers.filter((customer) => customer.gstin).length;
  const cities = new Set(customers.map((customer) => customer.city).filter(Boolean)).size;
  const reachable = customers.filter((customer) => customer.email || customer.phone).length;

  return (
    <div className="page">
      <PageHeader
        icon={Users}
        title="Customers"
        subtitle="Customer master with GSTIN, billing address, contact details, and import/export."
        actions={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleImport}>
              <Upload size={14} /> Import
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleExport}>
              <Download size={14} /> Export
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => { setForm(emptyCustomer); setEditId(null); setDialogOpen(true); }}
            >
              <Plus size={14} /> Add Customer
            </button>
          </>
        }
      />

      <FolioStrip
        items={[
          {
            label: 'Parties',
            value: customers.length,
            meta: search ? 'Filtered view' : 'On the customer master',
            icon: Users,
            accent: true,
          },
          {
            label: 'GST registered',
            value: withGstin,
            meta: customers.length ? `${Math.round((withGstin / customers.length) * 100)}% carry a GSTIN` : 'No parties yet',
            icon: BadgeCheck,
          },
          {
            label: 'Cities',
            value: cities,
            meta: 'Distinct billing towns',
            icon: MapPin,
          },
          {
            label: 'Reachable',
            value: reachable,
            meta: 'With an email or phone',
            icon: Mail,
          },
        ]}
      />

      <div className="toolbar">
        <div className="search-wrap">
          <Search size={15} />
          <input
            className="input"
            placeholder="Search customers..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search customers"
          />
        </div>
        <span className="toolbar-meta">{customers.length} {customers.length === 1 ? 'customer' : 'customers'}</span>
      </div>

      <div className="table-card">
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Name</th>
                <th>GSTIN</th>
                <th>Phone</th>
                <th>City</th>
                <th>State</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="tbl-empty">No customers found. Add a customer or import a list to get started.</td>
                </tr>
              ) : (
                customers.map((customer) => (
                  <tr key={customer.id}>
                    <td className="strong">{customer.name}</td>
                    <td>
                      {customer.gstin ? <span className="badge badge-neutral mono">{customer.gstin}</span> : '—'}
                    </td>
                    <td>{customer.phone || '—'}</td>
                    <td>{customer.city || '—'}</td>
                    <td>{customer.state || '—'}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleEdit(customer)}
                        aria-label={`Edit ${customer.name}`}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-danger"
                        onClick={() => setDeleteTarget(customer)}
                        aria-label={`Delete ${customer.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editId ? 'Edit Customer' : 'Add Customer'}
        subtitle="GSTIN and state determine the place-of-supply treatment on invoices."
        size="modal-lg"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDialogOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="customer-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editId ? 'Update Customer' : 'Save Customer'}
            </button>
          </>
        }
      >
        <form id="customer-form" onSubmit={handleSave} className="form-grid">
          <div className="field">
            <label htmlFor="customer-name">Name *</label>
            <input
              id="customer-name"
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="customer-gstin">GSTIN</label>
            <input
              id="customer-gstin"
              className="input mono"
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value })}
              placeholder="27AABCS1429B1Z1"
            />
          </div>
          <div className="field span-2">
            <label htmlFor="customer-address">Address</label>
            <textarea
              id="customer-address"
              className="textarea"
              rows={2}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="customer-city">City</label>
            <input
              id="customer-city"
              className="input"
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="customer-state">State</label>
            <select
              id="customer-state"
              className="select"
              value={form.state_code}
              onChange={(e) => setForm({ ...form, state_code: e.target.value })}
            >
              <option value={0}>Select State</option>
              {states.map((state) => (
                <option key={state.code} value={state.code}>{state.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="customer-pincode">Pincode</label>
            <input
              id="customer-pincode"
              className="input mono"
              value={form.pincode}
              onChange={(e) => setForm({ ...form, pincode: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="customer-phone">Phone</label>
            <input
              id="customer-phone"
              className="input"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="field span-2">
            <label htmlFor="customer-email">Email</label>
            <input
              id="customer-email"
              type="email"
              className="input"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete customer?"
        message={
          deleteTarget
            ? `This permanently removes “${deleteTarget.name}” from the customer master. Existing invoices keep their historical snapshot.`
            : ''
        }
        confirmLabel="Delete Customer"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <Toast
        message={toast?.message}
        type={toast?.severity === 'error' ? 'error' : 'success'}
      />
    </div>
  );
}
