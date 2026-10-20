import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Pencil, Trash2, Search, Upload, Download } from 'lucide-react';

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

  const load = useCallback(() => {
    window.electronAPI?.getCustomers(search || null).then(setCustomers);
  }, [search]);

  useEffect(() => { load(); }, [load]);

  const showToast = (message, severity = 'success') => {
    setToast({ message, severity });
    setTimeout(() => setToast(null), 4000);
  };

  const handleSave = async () => {
    const data = { ...form };
    const stateInfo = states.find(s => s.code === Number(data.state_code));
    data.state = stateInfo?.name || '';
    if (editId) {
      await window.electronAPI?.updateCustomer(editId, data);
    } else {
      await window.electronAPI?.createCustomer(data);
    }
    setDialogOpen(false);
    setForm(emptyCustomer);
    setEditId(null);
    load();
  };

  const handleEdit = (c) => { setForm(c); setEditId(c.id); setDialogOpen(true); };

  const handleDelete = async (id) => {
    if (window.confirm('Delete this customer?')) {
      await window.electronAPI?.deleteCustomer(id);
      load();
    }
  };

  const handleImport = async () => {
    const result = await window.electronAPI?.importCustomers();
    if (result?.success) { showToast(`${result.imported} customers imported`); load(); }
  };

  const handleExport = async () => {
    const result = await window.electronAPI?.exportCustomers();
    if (result?.success) showToast(`${result.count} customers exported`);
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>Customers</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={handleImport}><Upload size={14} /> Import</button>
          <button className="btn btn-ghost btn-sm" onClick={handleExport}><Download size={14} /> Export</button>
          <button className="btn btn-primary btn-sm" onClick={() => { setForm(emptyCustomer); setEditId(null); setDialogOpen(true); }}>
            <Plus size={14} /> Add Customer
          </button>
        </div>
      </div>

      <div className="card" style={{ padding: 12, marginBottom: 16 }}>
        <div style={{ position: 'relative', width: 300 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--stone-light)' }} />
          <input className="input" placeholder="Search customers..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ paddingLeft: 32 }} />
        </div>
      </div>

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Name</th><th>GSTIN</th><th>Phone</th><th>City</th><th>State</th><th style={{ textAlign: 'center' }}>Actions</th></tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.id}>
                  <td style={{ fontWeight: 600 }}>{c.name}</td>
                  <td>{c.gstin ? <span className="badge badge-neutral">{c.gstin}</span> : '-'}</td>
                  <td>{c.phone || '-'}</td>
                  <td>{c.city || '-'}</td>
                  <td>{c.state || '-'}</td>
                  <td style={{ textAlign: 'center' }}>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 6 }} onClick={() => handleEdit(c)}><Pencil size={14} /></button>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 6, color: 'var(--danger)' }} onClick={() => handleDelete(c.id)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
              {customers.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--stone)' }}>No customers found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {dialogOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}
          onClick={() => setDialogOpen(false)}>
          <div className="card" style={{ padding: 24, width: '100%', maxWidth: 560, maxHeight: '90vh', overflow: 'auto' }}
            onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, marginBottom: 16 }}>{editId ? 'Edit Customer' : 'Add Customer'}</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="field"><label>Name *</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="field"><label>GSTIN</label><input className="input" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} /></div>
              <div className="field" style={{ gridColumn: '1 / -1' }}><label>Address</label><textarea className="textarea" rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
              <div className="field"><label>City</label><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
              <div className="field"><label>State</label><select className="select" value={form.state_code} onChange={(e) => setForm({ ...form, state_code: e.target.value })}>
                <option value={0}>Select State</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select></div>
              <div className="field"><label>Pincode</label><input className="input" value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></div>
              <div className="field"><label>Phone</label><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
              <div className="field"><label>Email</label><input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn btn-ghost" onClick={() => setDialogOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleSave}>{editId ? 'Update' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={toast.severity === 'error' ? 'toast toast-error' : 'toast'}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
