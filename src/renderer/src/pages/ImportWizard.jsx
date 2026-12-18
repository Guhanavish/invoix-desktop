import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileSpreadsheet,
  Upload,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Download,
  Users,
  Package,
  Check,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Toast from '../components/Toast';
import {
  getFieldDefinitions,
  suggestColumnMappingDetailed,
  planImportBatch,
  exportErrorSummaryCsv,
} from '../lib/importEngine';

const PREVIEW_LIMIT = 8;

// Space/Enter activate a div that behaves like a button.
const activateOnKey = (handler) => (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    handler();
  }
};

export default function ImportWizard() {
  const navigate = useNavigate();

  // Step 1: Config & File
  const [step, setStep] = useState(1);
  const [entityType, setEntityType] = useState('customers'); // 'customers' | 'products'
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState([]);
  const [rows, setRows] = useState([]);
  const [fileTruncated, setFileTruncated] = useState(false);
  const [fileTotalRows, setFileTotalRows] = useState(0);
  const [existingItems, setExistingItems] = useState([]);

  // Step 2: Mapping & Policy
  const [mapping, setMapping] = useState({});
  const [mappingWarnings, setMappingWarnings] = useState([]);
  const [policy, setPolicy] = useState('skip_existing'); // 'skip_existing' | 'update_existing' | 'create_new'

  // Step 3: Planned Batch & Execution
  const [plan, setPlan] = useState(null);
  const [actionFilter, setActionFilter] = useState('all'); // 'all' | 'create' | 'update' | 'skip'
  const [importing, setImporting] = useState(false);
  const [resultSummary, setResultSummary] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  // Load existing items for duplicate resolution
  useEffect(() => {
    if (entityType === 'customers') {
      window.electronAPI?.getCustomers?.().then((res) => setExistingItems(res || []));
    } else {
      window.electronAPI?.getProducts?.().then((res) => setExistingItems(res || []));
    }
  }, [entityType]);

  const handleSelectFile = async () => {
    try {
      const res = await window.electronAPI?.importSelectAndParseFile?.();
      if (!res || res.canceled) return;
      if (!res.success) {
        showToast(res.error || 'Failed to parse file.', 'error');
        return;
      }
      setFileName(res.fileName || 'Spreadsheet');
      setHeaders(res.headers || []);
      setRows(res.rows || []);
      setFileTruncated(Boolean(res.truncated));
      setFileTotalRows(Number(res.totalRows) || (res.rows || []).length);

      // Auto-suggest mapping (exact matches first; flag weak guesses for review)
      const suggestion = suggestColumnMappingDetailed(res.headers || [], entityType);
      setMapping(suggestion.mapping);
      setMappingWarnings(suggestion.warnings || []);
      setActionFilter('all');
      setStep(2);
    } catch (err) {
      showToast('Error opening file: ' + err.message, 'error');
    }
  };

  const handleProceedToPreview = () => {
    const fields = getFieldDefinitions(entityType);
    const requiredMissing = fields.filter((f) => f.required && !mapping[f.key]);
    if (requiredMissing.length > 0) {
      showToast(`Please map required field: ${requiredMissing[0].label}`, 'error');
      return;
    }

    const plannedBatch = planImportBatch({
      rows,
      mapping,
      entityType,
      policy,
      existingItems,
    });

    setPlan(plannedBatch);
    setStep(3);
  };

  const handleExecuteImport = async () => {
    if (!plan || !plan.planned) return;
    setImporting(true);
    try {
      const res = await window.electronAPI?.importExecuteBatch?.({
        entityType,
        planned: plan.planned,
      });

      const created = res?.created || 0;
      const updated = res?.updated || 0;
      const skipped = res?.skipped || 0;
      const applied = created + updated;
      const mainErrors = res?.errors || [];
      const batchFailed = res?.success === false;
      const failed =
        (batchFailed ? Math.max(res?.failed || 0, mainErrors.length) : mainErrors.length) +
        (plan.rowErrors?.length || 0);
      const rowErrors = [...(plan.rowErrors || []), ...mainErrors];

      setResultSummary({
        created,
        updated,
        skipped,
        applied,
        failed,
        batchFailed,
        rolledBack: Boolean(res?.rolled_back) || (batchFailed && applied === 0 && mainErrors.length > 0),
        rowErrors,
      });
      setStep(4);

      if (failed > 0 || batchFailed) {
        showToast(
          applied > 0
            ? `Import incomplete: ${applied} applied, ${failed} failed. Review the errors before continuing.`
            : `Import failed: no records were applied (${failed} row error(s)).`,
          'warning'
        );
      } else if (applied === 0) {
        showToast('Nothing new to import.', 'info');
      } else {
        showToast(`Import completed: ${applied} record(s) saved.`, 'success');
      }
    } catch (err) {
      showToast('Import failed: ' + err.message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadErrors = () => {
    const errs = resultSummary?.rowErrors || plan?.rowErrors || [];
    if (errs.length === 0) return;
    const csvContent = exportErrorSummaryCsv(errs);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `import-errors-${entityType}-${Date.now()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const fields = getFieldDefinitions(entityType);

  const plannedRows = plan?.planned || [];
  const filteredPlanned = actionFilter === 'all'
    ? plannedRows
    : plannedRows.filter((p) => p.action === actionFilter);
  const visiblePlanned = filteredPlanned.slice(0, PREVIEW_LIMIT);

  const actionCounts = {
    all: plannedRows.length,
    create: plan?.createCount ?? plannedRows.filter((p) => p.action === 'create').length,
    update: plan?.updateCount ?? plannedRows.filter((p) => p.action === 'update').length,
    skip: plan?.skipCount ?? plannedRows.filter((p) => p.action === 'skip').length,
  };

  // Before -> after for an update row, based on the mapped field definitions.
  const changedFields = (row) => {
    if (row.action !== 'update' || !row.existing) return [];
    return fields
      .filter((f) => f.key)
      .map((f) => {
        const before = String(row.existing[f.key] ?? '').trim();
        const after = String(row.data?.[f.key] ?? '').trim();
        return before !== after ? { label: f.label, before, after } : null;
      })
      .filter(Boolean);
  };

  return (
    <div className="page" style={{ maxWidth: 960, margin: '0 auto', paddingBottom: 60 }}>
      <PageHeader
        icon={FileSpreadsheet}
        title="CSV & Excel Import Wizard"
        subtitle="Safely batch import customers or inventory catalog with column mapping and deduplication policies."
        actions={
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(-1)}>
            Cancel
          </button>
        }
      />

      {/* Progress Steps Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 24, borderBottom: '1px solid var(--line)', paddingBottom: 16 }}>
        {[
          { num: 1, label: 'Select Entity & File' },
          { num: 2, label: 'Map Columns' },
          { num: 3, label: 'Preview & Deduplication' },
          { num: 4, label: 'Result Summary' },
        ].map((s) => (
          <div key={s.num} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                width: 28,
                height: 28,
                borderRadius: '50%',
                background: step === s.num ? 'var(--accent)' : step > s.num ? 'var(--success)' : 'var(--paper-2)',
                color: step >= s.num ? 'var(--on-accent)' : 'var(--stone)',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 700,
                fontSize: 12,
              }}
            >
              {step > s.num ? <Check size={14} /> : s.num}
            </div>
            <span style={{ fontSize: 13, fontWeight: step === s.num ? 700 : 500, color: step === s.num ? 'var(--ink)' : 'var(--stone)' }}>
              {s.label}
            </span>
          </div>
        ))}
      </div>

      {/* Step 1: Choose Entity and Pick File */}
      {step === 1 && (
        <div className="card" style={{ padding: 28 }}>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 16px', fontFamily: 'var(--font-display)' }}>
            1. Select Data Type & Upload
          </h3>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16, marginBottom: 24 }}>
            <div
              role="button"
              tabIndex={0}
              aria-pressed={entityType === 'customers'}
              onClick={() => setEntityType('customers')}
              onKeyDown={activateOnKey(() => setEntityType('customers'))}
              style={{
                padding: 16,
                borderRadius: 8,
                border: entityType === 'customers' ? '2px solid var(--accent)' : '1px solid var(--line)',
                background: entityType === 'customers' ? 'var(--accent-soft)' : 'var(--paper)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <Users size={24} color={entityType === 'customers' ? 'var(--accent)' : 'var(--stone)'} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>Customers & Parties</div>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>Names, GSTINs, addresses, contacts</div>
              </div>
            </div>

            <div
              role="button"
              tabIndex={0}
              aria-pressed={entityType === 'products'}
              onClick={() => setEntityType('products')}
              onKeyDown={activateOnKey(() => setEntityType('products'))}
              style={{
                padding: 16,
                borderRadius: 8,
                border: entityType === 'products' ? '2px solid var(--accent)' : '1px solid var(--line)',
                background: entityType === 'products' ? 'var(--accent-soft)' : 'var(--paper)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <Package size={24} color={entityType === 'products' ? 'var(--accent)' : 'var(--stone)'} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>Products & Inventory</div>
                <div style={{ fontSize: 12, color: 'var(--stone)' }}>Items, rates, HSN/SAC codes, barcodes</div>
              </div>
            </div>
          </div>

          <div
            role="button"
            tabIndex={0}
            onClick={handleSelectFile}
            onKeyDown={activateOnKey(handleSelectFile)}
            style={{
              border: '2px dashed var(--line-strong)',
              borderRadius: 8,
              padding: 40,
              textAlign: 'center',
              cursor: 'pointer',
              background: 'var(--paper-2)',
            }}
          >
            <Upload size={32} style={{ margin: '0 auto 12px', color: 'var(--stone)' }} />
            <div style={{ fontSize: 15, fontWeight: 600 }}>Click to select a CSV or Excel spreadsheet</div>
            <div style={{ fontSize: 12, color: 'var(--stone)', marginTop: 4 }}>
              Supports .xlsx, .xls, and .csv files up to 5,000 records.
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Column Mapping */}
      {step === 2 && (
        <div className="card" style={{ padding: 28 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>
                2. Map File Headers to Invoix Fields
              </h3>
              <div style={{ fontSize: 12, color: 'var(--stone)', marginTop: 4 }}>
                File: <b>{fileName}</b> ({rows.length} rows detected
                {fileTruncated ? ` of ${fileTotalRows} - only the first 5,000 are imported` : ''})
              </div>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setStep(1)}>
              <ArrowLeft size={13} /> Change File
            </button>
          </div>

          <div style={{ display: 'grid', gap: 12, marginBottom: 24 }}>
            {fields.map((f) => (
              <div
                key={f.key}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '220px 1fr',
                  alignItems: 'center',
                  gap: 16,
                  padding: '8px 12px',
                  borderRadius: 6,
                  background: 'var(--paper-2)',
                }}
              >
                <div>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{f.label}</span>
                  {f.required && <span style={{ color: 'var(--danger)', marginLeft: 4 }}>*</span>}
                </div>
                <select
                  className="input"
                  value={mapping[f.key] || ''}
                  onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}
                  style={{ maxWidth: 360 }}
                >
                  <option value="">-- Do Not Import / Leave Empty --</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      Column: {h}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {mappingWarnings.length > 0 && (
            <div style={{ background: 'var(--warn-soft, var(--paper-2))', border: '1px solid var(--warn, var(--line-strong))', padding: '10px 14px', borderRadius: 6, marginBottom: 20, fontSize: 12 }}>
              <div style={{ fontWeight: 700, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertCircle size={14} /> Low-confidence column matches - please verify:
              </div>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {mappingWarnings.map((w, idx) => (
                  <li key={idx}>{w.message}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Duplicate Resolution Policy */}
          <div style={{ borderTop: '1px solid var(--line)', paddingTop: 20, marginBottom: 24 }}>
            <h4 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>Deduplication Policy</h4>
            <div style={{ display: 'grid', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="policy"
                  value="skip_existing"
                  checked={policy === 'skip_existing'}
                  onChange={() => setPolicy('skip_existing')}
                />
                <span><b>Skip duplicates</b> — Keep existing records untouched if matching GSTIN or barcode is found.</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="policy"
                  value="update_existing"
                  checked={policy === 'update_existing'}
                  onChange={() => setPolicy('update_existing')}
                />
                <span><b>Update existing records</b> — Overwrite details of matching records with spreadsheet values.</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="policy"
                  value="create_new"
                  checked={policy === 'create_new'}
                  onChange={() => setPolicy('create_new')}
                />
                <span><b>Always create new</b> — Insert all rows as new entries without merging.</span>
              </label>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>
              Back
            </button>
            <button type="button" className="btn btn-primary" onClick={handleProceedToPreview}>
              Preview & Validate <ArrowRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Preview & Validation */}
      {step === 3 && plan && (
        <div className="card" style={{ padding: 28 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, fontFamily: 'var(--font-display)' }}>
                3. Preview & Validation Summary
              </h3>
              <div style={{ fontSize: 12, color: 'var(--stone)', marginTop: 4 }}>
                {plan.createCount ?? 0} new · {plan.updateCount ?? 0} update · {plan.skipCount ?? 0} skipped · {plan.errorCount} row error(s) detected.
              </div>
            </div>
            {plan.errorCount > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleDownloadErrors}>
                <Download size={13} /> Download Error Log ({plan.errorCount})
              </button>
            )}
          </div>

          {/* Error Banner */}
          {plan.errorCount > 0 && (
            <div style={{ background: 'var(--danger-soft)', border: '1px solid var(--danger)', padding: '12px 16px', borderRadius: 6, marginBottom: 20, fontSize: 13, color: 'var(--danger)' }}>
              <div style={{ fontWeight: 700, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertCircle size={15} /> {plan.errorCount} row(s) failed validation and will be skipped:
              </div>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {plan.rowErrors.slice(0, 5).map((e, idx) => (
                  <li key={idx}>
                    Row {e.rowNumber} ({e.identifier}): {e.message} {e.fixHint && `(${e.fixHint})`}
                  </li>
                ))}
              </ul>
              {plan.errorCount > 5 && (
                <div style={{ fontSize: 11, marginTop: 4, fontStyle: 'italic' }}>
                  And {plan.errorCount - 5} more issues. Download the CSV log above for complete row details.
                </div>
              )}
            </div>
          )}

          {/* Planned Preview Table */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            {['all', 'create', 'update', 'skip'].map((action) => (
              <button
                key={action}
                type="button"
                className={`btn btn-sm ${actionFilter === action ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setActionFilter(action)}
              >
                {action === 'all' ? 'All' : action.charAt(0).toUpperCase() + action.slice(1)} ({actionCounts[action]})
              </button>
            ))}
          </div>
          <div style={{ overflowX: 'auto', marginBottom: 6 }}>
            <table className="table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Action</th>
                  <th>Name</th>
                  {entityType === 'customers' ? (
                    <>
                      <th>GSTIN</th>
                      <th>City / State</th>
                      <th>Phone</th>
                    </>
                  ) : (
                    <>
                      <th>HSN</th>
                      <th>Barcode</th>
                      <th>Rate</th>
                      <th>GST %</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {visiblePlanned.map((p, idx) => {
                  const changes = changedFields(p);
                  return (
                    <tr key={idx}>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{p.rowNumber}</td>
                      <td>
                        <span className={`badge ${p.action === 'create' ? 'badge-success' : p.action === 'update' ? 'badge-primary' : 'badge-neutral'}`} style={{ fontSize: 10 }}>
                          {p.action.toUpperCase()}
                        </span>
                      </td>
                      <td style={{ fontWeight: 600 }}>
                        {p.data.name}
                        {changes.length > 0 && (
                          <div style={{ fontWeight: 400, fontSize: 11, color: 'var(--stone)', marginTop: 2 }}>
                            {changes.slice(0, 4).map((c) => `${c.label}: ${c.before || '—'} → ${c.after || '—'}`).join(' · ')}
                            {changes.length > 4 ? ` · +${changes.length - 4} more` : ''}
                          </div>
                        )}
                      </td>
                      {entityType === 'customers' ? (
                        <>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{p.data.gstin || '—'}</td>
                          <td>{[p.data.city, p.data.state].filter(Boolean).join(', ') || '—'}</td>
                          <td>{p.data.phone || '—'}</td>
                        </>
                      ) : (
                        <>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{p.data.hsn_code || '—'}</td>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{p.data.barcode || '—'}</td>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>₹ {p.data.price}</td>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{p.data.gst_rate}%</td>
                        </>
                      )}
                    </tr>
                  );
                })}
                {visiblePlanned.length === 0 && (
                  <tr>
                    <td colSpan={entityType === 'customers' ? 6 : 7} style={{ textAlign: 'center', color: 'var(--stone)', padding: 16 }}>
                      No rows with this action.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 11, color: 'var(--stone)', marginBottom: 24 }}>
            Showing {visiblePlanned.length} of {filteredPlanned.length}
            {filteredPlanned.length !== plannedRows.length ? ` (${plannedRows.length} planned in total)` : ''}
            {filteredPlanned.length > PREVIEW_LIMIT ? ` - preview capped at ${PREVIEW_LIMIT}; all rows are imported.` : ''}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setStep(2)} disabled={importing}>
              Back
            </button>
            <button type="button" className="btn btn-primary" onClick={handleExecuteImport} disabled={importing || (plan.importableCount ?? plan.validCount) === 0}>
              {importing ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}
              {importing ? 'Importing Records…' : `Import ${plan.importableCount ?? plan.validCount} Record(s)`}
            </button>
          </div>
        </div>
      )}

      {/* Step 4: Results Summary */}
      {step === 4 && resultSummary && (
        <div className="card" style={{ padding: 32, textAlign: 'center' }}>
          {resultSummary.failed > 0 || resultSummary.batchFailed ? (
            <AlertCircle size={48} color="var(--danger)" style={{ margin: '0 auto 12px' }} />
          ) : (
            <CheckCircle2 size={48} color="var(--success)" style={{ margin: '0 auto 12px' }} />
          )}
          <h3 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 6px', fontFamily: 'var(--font-display)' }}>
            {resultSummary.failed > 0 || resultSummary.batchFailed ? 'Import Finished With Errors' : 'Import Finished'}
          </h3>
          <p style={{ color: 'var(--stone)', fontSize: 14, marginBottom: 12 }}>
            {resultSummary.batchFailed
              ? 'The batch was rolled back - no records were applied.'
              : resultSummary.failed > 0
                ? `${resultSummary.applied} record(s) applied in one transaction; ${resultSummary.failed} row(s) could not be imported.`
                : `${resultSummary.applied} record(s) applied in one transaction.`}
          </p>

          {resultSummary.rowErrors?.length > 0 && (
            <div style={{ textAlign: 'left', background: 'var(--danger-soft)', border: '1px solid var(--danger)', padding: '10px 14px', borderRadius: 6, margin: '0 auto 20px', maxWidth: 640, fontSize: 12, color: 'var(--danger)' }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{resultSummary.rowErrors.length} row error(s):</div>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {resultSummary.rowErrors.slice(0, 5).map((e, idx) => (
                  <li key={idx}>Row {e.rowNumber} ({e.identifier}): {e.message}</li>
                ))}
              </ul>
              {resultSummary.rowErrors.length > 5 && (
                <div style={{ fontSize: 11, marginTop: 4, fontStyle: 'italic' }}>
                  And {resultSummary.rowErrors.length - 5} more - download the CSV for the full list.
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, maxWidth: 640, margin: '0 auto 28px' }}>
            <div style={{ padding: 12, background: 'var(--paper-2)', borderRadius: 8 }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--success)' }}>{resultSummary.created}</div>
              <div style={{ fontSize: 11, color: 'var(--stone)' }}>Created</div>
            </div>
            <div style={{ padding: 12, background: 'var(--paper-2)', borderRadius: 8 }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--accent)' }}>{resultSummary.updated}</div>
              <div style={{ fontSize: 11, color: 'var(--stone)' }}>Updated</div>
            </div>
            <div style={{ padding: 12, background: 'var(--paper-2)', borderRadius: 8 }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--stone)' }}>{resultSummary.skipped}</div>
              <div style={{ fontSize: 11, color: 'var(--stone)' }}>Skipped</div>
            </div>
            <div style={{ padding: 12, background: 'var(--paper-2)', borderRadius: 8 }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: resultSummary.failed > 0 ? 'var(--danger)' : 'var(--stone)' }}>{resultSummary.failed}</div>
              <div style={{ fontSize: 11, color: 'var(--stone)' }}>Errors</div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'center', gap: 12 }}>
            {resultSummary.rowErrors?.length > 0 && (
              <button type="button" className="btn btn-ghost" onClick={handleDownloadErrors}>
                <Download size={14} /> Download Error Summary (CSV)
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate(entityType === 'customers' ? '/customers' : '/products')}
            >
              View {entityType === 'customers' ? 'Customers' : 'Products'}
            </button>
          </div>
        </div>
      )}

      {toast && <Toast message={toast.message} type={toast.type} />}
    </div>
  );
}
