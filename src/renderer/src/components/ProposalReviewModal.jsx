import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import Modal from './Modal';

function formatDate(value) {
  if (!value) return 'Unknown date';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

// Human labels for the fields that appear in proposal diffs. Unknown keys fall
// back to a de-underscored, capitalised version of the raw column name.
const FIELD_LABELS = {
  id: 'ID',
  name: 'Name',
  title: 'Title',
  invoice_no: 'Invoice #',
  invoice_date: 'Invoice date',
  due_date: 'Due date',
  grand_total: 'Grand total',
  paid_amount: 'Paid',
  balance: 'Balance',
  customer_id: 'Customer ID',
  customer_name: 'Customer',
  supplier_name: 'Supplier',
  gstin: 'GSTIN',
  pan: 'PAN',
  city: 'City',
  state: 'State',
  pincode: 'PIN code',
  address: 'Address',
  phone: 'Phone',
  alt_phone: 'Alt phone',
  email: 'Email',
  quantity: 'Qty',
  rate: 'Rate',
  amount: 'Amount',
  description: 'Description',
  hsn_code: 'HSN/SAC',
  gst_rate: 'GST %',
  status: 'Status',
  created_at: 'Created',
  updated_at: 'Updated',
};

const labelFor = (key) =>
  FIELD_LABELS[key] ||
  String(key)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const displayValue = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

const shortValue = (value, max = 90) => {
  const text = displayValue(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const rowTitle = (row) =>
  row?.name ||
  row?.customer_name ||
  row?.title ||
  row?.invoice_no ||
  row?.description ||
  (row?.id !== undefined && row?.id !== null ? `Record #${row.id}` : 'Record');

function RowFields({ row, limit = 6 }) {
  const entries = Object.entries(row || {}).filter(([key]) => key !== 'id');
  if (entries.length === 0) return <div style={{ fontSize: 11, color: 'var(--stone)' }}>No fields</div>;
  const shown = entries.slice(0, limit);
  const rest = entries.slice(limit);
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '3px 10px', fontSize: 11 }}>
        {shown.map(([key, value]) => (
          <div key={key} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={displayValue(value)}>
            <span style={{ color: 'var(--stone)' }}>{labelFor(key)}:</span> {shortValue(value)}
          </div>
        ))}
      </div>
      {rest.length > 0 && (
        <details style={{ marginTop: 4 }}>
          <summary style={{ fontSize: 11, cursor: 'pointer', color: 'var(--stone)' }}>
            +{rest.length} more fields
          </summary>
          <div style={{ fontSize: 11, marginTop: 4, display: 'grid', gap: 2 }}>
            {rest.map(([key, value]) => (
              <div key={key}>
                <span style={{ color: 'var(--stone)' }}>{labelFor(key)}:</span> {shortValue(value, 300)}
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

function diffTotals(summaryTables) {
  return Object.values(summaryTables || {}).reduce(
    (acc, table) => ({
      inserted: acc.inserted + Number(table.inserted || 0),
      updated: acc.updated + Number(table.updated || 0),
      deleted: acc.deleted + Number(table.deleted || 0),
    }),
    { inserted: 0, updated: 0, deleted: 0 }
  );
}

export default function ProposalReviewModal({ open, proposalId = null, onClose, onApplied, onDecision }) {
  const isOpen = open !== undefined ? Boolean(open) : Boolean(proposalId);
  const [loading, setLoading] = useState(false);
  const [proposals, setProposals] = useState([]);
  const [selectedProposalId, setSelectedProposalId] = useState(proposalId || null);
  const [proposalDetail, setProposalDetail] = useState(null);
  const [fetchingDiff, setFetchingDiff] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [activeTable, setActiveTable] = useState(null);
  const [confirmStale, setConfirmStale] = useState(false);
  const [parentSnapshotDate, setParentSnapshotDate] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNote, setBackupNote] = useState('');

  const loadProposals = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await window.electronAPI?.driveListProposals?.();
      if (res?.success) {
        const pending = (res.proposals || []).filter((p) => p.status === 'pending');
        setProposals(pending);
        const preferred = proposalId && pending.some((p) => p.id === proposalId) ? proposalId : pending[0]?.id || null;
        if (preferred && !selectedProposalId) {
          setSelectedProposalId(preferred);
        }
      } else {
        setError(res?.error || 'Failed to list proposals');
      }
    } catch (err) {
      setError(err?.message || 'Error communicating with Google Drive');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setError('');
      setSuccessMsg('');
      if (proposalId) setSelectedProposalId(proposalId);
      loadProposals();
    } else {
      setProposalDetail(null);
      setSelectedProposalId(null);
      setConfirmStale(false);
      setBackupNote('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, proposalId]);

  useEffect(() => {
    if (!selectedProposalId) {
      setProposalDetail(null);
      return;
    }
    let cancelled = false;
    setConfirmStale(false);
    setBackupNote('');
    setParentSnapshotDate('');
    const fetchDetail = async () => {
      setFetchingDiff(true);
      setError('');
      try {
        const res = await window.electronAPI?.driveFetchProposal?.({ fileId: selectedProposalId });
        if (!cancelled) {
          if (res?.success) {
            setProposalDetail(res.proposal);
            const tableNames = Object.keys(res.proposal?.diff?.tables || {});
            setActiveTable(tableNames.length > 0 ? tableNames[0] : null);
            // Find the timestamp of the snapshot this proposal branched from,
            // so the stale warning can say exactly what would be overwritten.
            if (res.proposal?.isStale && res.proposal?.parentSnapshotId) {
              try {
                const list = await window.electronAPI?.driveList?.();
                const parent = (list?.snapshots || []).find((s) => s.id === res.proposal.parentSnapshotId);
                if (!cancelled && parent?.createdAt) setParentSnapshotDate(parent.createdAt);
              } catch (err) {}
            }
          } else {
            setError(res?.error || 'Failed to read proposal diff');
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Error fetching proposal diff');
        }
      } finally {
        if (!cancelled) {
          setFetchingDiff(false);
        }
      }
    };
    fetchDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedProposalId]);

  const handleAccept = async () => {
    if (!selectedProposalId || actionBusy) return;
    setActionBusy(true);
    setError('');
    try {
      const res = await window.electronAPI?.driveAcceptProposal?.({
        fileId: selectedProposalId,
        expectedParentSnapshotId: proposalDetail?.parentSnapshotId || '',
      });
      if (res?.success) {
        setConfirmStale(false);
        setSuccessMsg('Proposal accepted and applied to books successfully!');
        if (typeof onApplied === 'function') onApplied(res);
        if (typeof onDecision === 'function') onDecision(res);
        setTimeout(() => {
          loadProposals();
          setSuccessMsg('');
        }, 1800);
      } else if (res?.pendingPublish) {
        setError('Applied locally — waiting to publish. Retry publish from Backup Centre when back online (no duplicate entries will be posted).');
      } else {
        setError(res?.error || 'Failed to accept proposal');
      }
    } catch (err) {
      setError(err?.message || 'Error accepting proposal');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReject = async () => {
    if (!selectedProposalId) return;
    setActionBusy(true);
    setError('');
    try {
      const res = await window.electronAPI?.driveRejectProposal?.({ fileId: selectedProposalId });
      if (res?.success) {
        setSuccessMsg('Proposal rejected.');
        setTimeout(() => {
          loadProposals();
          setSuccessMsg('');
        }, 1200);
      } else {
        setError(res?.error || 'Failed to reject proposal');
      }
    } catch (err) {
      setError(err?.message || 'Error rejecting proposal');
    } finally {
      setActionBusy(false);
    }
  };

  const handleBackupFirst = async () => {
    setBackupBusy(true);
    setBackupNote('');
    try {
      const res = await window.electronAPI?.driveBackup?.();
      if (res?.success) {
        setBackupNote('Safety backup of this PC created in Google Drive.');
      } else {
        setBackupNote(`Could not back up: ${res?.error || 'backup failed'}`);
      }
    } catch (err) {
      setBackupNote(`Could not back up: ${err.message}`);
    } finally {
      setBackupBusy(false);
    }
  };

  const currentDiff = proposalDetail?.diff;
  const tables = currentDiff?.tables || {};
  const tableNames = Object.keys(tables);
  const activeTableDiff = activeTable ? tables[activeTable] : null;
  const isStale = Boolean(proposalDetail?.isStale);
  // The proposal summary can be missing on older proposals: derive it from the
  // diff itself so the overwrite warning never says "no changes".
  const diffTableSummary = Object.fromEntries(
    tableNames.map((name) => {
      const table = tables[name] || {};
      return [name, {
        inserted: table.inserted?.length || 0,
        updated: table.updated?.length || 0,
        deleted: table.deleted?.length || 0,
      }];
    })
  );
  const summaryTables = proposalDetail?.summary?.tables || {};
  const effectiveTables = Object.keys(summaryTables).length > 0 ? summaryTables : diffTableSummary;
  const affectedTotals = diffTotals(effectiveTables);

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title="Web Proposals Review"
      subtitle="Review and approve changes submitted from the Invoix Web Portal before committing to ledger."
      size="modal-lg"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {error && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: 'var(--danger-soft)',
              color: 'var(--danger)',
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: 'var(--success-soft)',
              color: 'var(--success)',
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <CheckCircle2 size={16} />
            <span>{successMsg}</span>
          </div>
        )}

        {loading ? (
          <div style={{ padding: '36px 0', textAlign: 'center', color: 'var(--stone)' }}>
            <Loader2 className="animate-spin" size={24} style={{ margin: '0 auto 8px' }} />
            <p style={{ margin: 0, fontSize: 14 }}>Scanning Google Drive for web proposals…</p>
          </div>
        ) : proposals.length === 0 ? (
          <div
            style={{
              padding: '40px 20px',
              textAlign: 'center',
              borderRadius: 8,
              border: '1px dashed var(--line)',
              background: 'var(--paper-2)',
            }}
          >
            <Globe size={32} style={{ color: 'var(--stone)', margin: '0 auto 12px' }} />
            <h4 style={{ margin: '0 0 6px', fontSize: 15, color: 'var(--ink)' }}>
              No Pending Web Proposals
            </h4>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--stone)' }}>
              All edits from the web portal have been reviewed or none are currently queued in Google Drive.
            </p>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={loadProposals}
              style={{ marginTop: 16 }}
            >
              <RefreshCw size={14} style={{ marginRight: 6 }} /> Refresh
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: 16, minHeight: 380 }}>
            {/* Proposals List Rail */}
            <div
              style={{
                border: '1px solid var(--line)',
                borderRadius: 8,
                background: 'var(--paper)',
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div
                style={{
                  padding: '10px 12px',
                  background: 'var(--paper-2)',
                  borderBottom: '1px solid var(--line)',
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'var(--stone)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span>PENDING PROPOSALS ({proposals.length})</span>
                <button
                  type="button"
                  onClick={loadProposals}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--stone)',
                    padding: 2,
                  }}
                  title="Refresh list"
                >
                  <RefreshCw size={12} />
                </button>
              </div>
              <div style={{ overflowY: 'auto', flex: 1 }}>
                {proposals.map((p) => {
                  const isSelected = p.id === selectedProposalId;
                  return (
                    <div
                      key={p.id}
                      onClick={() => setSelectedProposalId(p.id)}
                      style={{
                        padding: '12px 14px',
                        cursor: 'pointer',
                        borderBottom: '1px solid var(--line-faint)',
                        background: isSelected ? 'var(--accent-soft)' : 'transparent',
                        borderLeft: isSelected ? '3px solid var(--accent)' : '3px solid transparent',
                        transition: 'background 0.15s ease',
                      }}
                    >
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: 'var(--ink)',
                          marginBottom: 4,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <Globe size={13} style={{ color: 'var(--accent)' }} />
                        <span>Web Edit</span>
                        {p.isStale && (
                          <span
                            style={{
                              fontSize: 10,
                              background: 'var(--danger-soft)',
                              color: 'var(--danger)',
                              padding: '1px 5px',
                              borderRadius: 4,
                              fontWeight: 700,
                            }}
                          >
                            STALE
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--stone)' }}>
                        {formatDate(p.createdTime)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Proposal Detail & Diff View */}
            <div
              style={{
                border: '1px solid var(--line)',
                borderRadius: 8,
                background: 'var(--paper)',
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              {fetchingDiff ? (
                <div style={{ padding: '60px 0', textAlign: 'center', color: 'var(--stone)' }}>
                  <Loader2 className="animate-spin" size={24} style={{ margin: '0 auto 8px' }} />
                  <p style={{ margin: 0, fontSize: 13 }}>Decryption and diff computation in progress…</p>
                </div>
              ) : !proposalDetail ? (
                <div style={{ padding: '60px 0', textAlign: 'center', color: 'var(--stone)' }}>
                  Select a proposal from the list to preview changes.
                </div>
              ) : (
                <>
                  {/* Meta Strip */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      paddingBottom: 12,
                      borderBottom: '1px solid var(--line)',
                      marginBottom: 12,
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 600,
                          color: 'var(--ink)',
                          marginBottom: 4,
                        }}
                      >
                        Proposal Changes Summary
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--stone)' }}>
                        Origin: Device <strong style={{ color: 'var(--ink)' }}>{proposalDetail.deviceId || 'web'}</strong> · Received{' '}
                        {formatDate(proposalDetail.createdTime)}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {Object.entries(effectiveTables).map(([tbl, s]) => (
                          <span
                            key={tbl}
                            style={{
                              fontSize: 11,
                              padding: '2px 8px',
                              borderRadius: 12,
                              background: 'var(--paper-2)',
                              border: '1px solid var(--line)',
                              color: 'var(--stone)',
                            }}
                          >
                            <strong>{tbl}:</strong> +{s.inserted} ~{s.updated} -{s.deleted}
                          </span>
                        ))}
                    </div>
                  </div>

                  {/* Stale Warning Banner if applicable */}
                  {isStale && (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 6,
                        background: 'var(--danger-soft)',
                        border: '1px solid var(--danger)',
                        color: 'var(--danger)',
                        fontSize: 12,
                        lineHeight: 1.5,
                        marginBottom: 12,
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                      }}
                    >
                      <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                      <div>
                        <strong>Stale snapshot:</strong> this proposal branched from snapshot{' '}
                        <code>{String(proposalDetail.parentSnapshotId || 'unknown').slice(0, 12)}…</code>
                        {parentSnapshotDate ? ` (${formatDate(parentSnapshotDate)})` : ''}, but your desktop books
                        have changed since. Accepting it overwrites those local changes.
                      </div>
                    </div>
                  )}

                  {/* Table Selector Tabs */}
                  {tableNames.length > 0 ? (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          gap: 6,
                          borderBottom: '1px solid var(--line)',
                          marginBottom: 12,
                          paddingBottom: 4,
                        }}
                      >
                        {tableNames.map((tbl) => (
                          <button
                            key={tbl}
                            type="button"
                            onClick={() => setActiveTable(tbl)}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: '6px 12px',
                              cursor: 'pointer',
                              fontSize: 12,
                              fontWeight: activeTable === tbl ? 700 : 500,
                              color: activeTable === tbl ? 'var(--accent-dark)' : 'var(--stone)',
                              borderBottom:
                                activeTable === tbl ? '2px solid var(--accent)' : '2px solid transparent',
                            }}
                          >
                            {tbl}
                          </button>
                        ))}
                      </div>

                      {/* Active Table Records Diff */}
                      <div style={{ flex: 1, overflowY: 'auto', maxHeight: 260 }}>
                        {activeTableDiff && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            {/* Inserted Records */}
                            {activeTableDiff.inserted?.length > 0 && (
                              <div>
                                <div
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: 'var(--success)',
                                    marginBottom: 6,
                                  }}
                                >
                                  ADDED RECORDS ({activeTableDiff.inserted.length})
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {activeTableDiff.inserted.map((row, idx) => (
                                    <div
                                      key={idx}
                                      style={{
                                        fontSize: 12,
                                        padding: '8px 10px',
                                        borderRadius: 6,
                                        background: 'var(--success-soft)',
                                        border: '1px solid var(--success)',
                                        color: 'var(--ink)',
                                      }}
                                    >
                                      <div style={{ fontWeight: 600, marginBottom: 4 }}>+ {rowTitle(row)}</div>
                                      <RowFields row={row} />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Updated Records */}
                            {activeTableDiff.updated?.length > 0 && (
                              <div>
                                <div
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: 'var(--accent-dark)',
                                    marginBottom: 6,
                                  }}
                                >
                                  MODIFIED RECORDS ({activeTableDiff.updated.length})
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                  {activeTableDiff.updated.map((item, idx) => {
                                    const changed = item.changedFields || [];
                                    const pk = item.pk ?? item.before?.id ?? item.after?.id;
                                    const pkLabel = pk && typeof pk === 'object'
                                      ? Object.entries(pk).map(([key, value]) => `${labelFor(key)} ${displayValue(value)}`).join(' · ')
                                      : displayValue(pk);
                                    return (
                                      <div
                                        key={idx}
                                        style={{
                                          padding: 8,
                                          borderRadius: 6,
                                          background: 'var(--paper-2)',
                                          border: '1px solid var(--line)',
                                          fontSize: 12,
                                        }}
                                      >
                                        <div
                                          style={{
                                            fontWeight: 600,
                                            fontSize: 12,
                                            color: 'var(--ink)',
                                            marginBottom: 4,
                                            display: 'flex',
                                            gap: 8,
                                            justifyContent: 'space-between',
                                          }}
                                        >
                                          <span>
                                            ~ {rowTitle(item.after || item.before)}
                                            {pk !== undefined && pk !== null ? <span className="mono" style={{ color: 'var(--stone)' }}> {pkLabel}</span> : null}
                                          </span>
                                          <span style={{ color: 'var(--stone)', fontWeight: 500 }}>
                                            {changed.length} {changed.length === 1 ? 'field' : 'fields'} changed
                                          </span>
                                        </div>
                                        <div style={{ display: 'grid', gap: 4 }}>
                                          {changed.map((field) => (
                                            <div
                                              key={field}
                                              style={{
                                                display: 'grid',
                                                gridTemplateColumns: 'minmax(120px, 0.8fr) 1fr 1fr',
                                                gap: 8,
                                                alignItems: 'center',
                                                fontSize: 11,
                                              }}
                                            >
                                              <span style={{ color: 'var(--stone)', fontWeight: 600 }}>{labelFor(field)}</span>
                                              <span
                                                style={{
                                                  padding: '3px 6px',
                                                  borderRadius: 4,
                                                  background: 'var(--danger-soft)',
                                                  color: 'var(--danger)',
                                                  textDecoration: 'line-through',
                                                  overflow: 'hidden',
                                                  textOverflow: 'ellipsis',
                                                  whiteSpace: 'nowrap',
                                                }}
                                                title={displayValue(item.before?.[field])}
                                              >
                                                {shortValue(item.before?.[field])}
                                              </span>
                                              <span
                                                style={{
                                                  padding: '3px 6px',
                                                  borderRadius: 4,
                                                  background: 'var(--success-soft)',
                                                  color: 'var(--success)',
                                                  overflow: 'hidden',
                                                  textOverflow: 'ellipsis',
                                                  whiteSpace: 'nowrap',
                                                }}
                                                title={displayValue(item.after?.[field])}
                                              >
                                                {shortValue(item.after?.[field])}
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Deleted Records */}
                            {activeTableDiff.deleted?.length > 0 && (
                              <div>
                                <div
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: 'var(--danger)',
                                    marginBottom: 6,
                                  }}
                                >
                                  DELETED RECORDS ({activeTableDiff.deleted.length})
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                  {activeTableDiff.deleted.map((row, idx) => (
                                    <div
                                      key={idx}
                                      style={{
                                        fontSize: 12,
                                        padding: '8px 10px',
                                        borderRadius: 6,
                                        background: 'var(--danger-soft)',
                                        border: '1px solid var(--danger)',
                                        color: 'var(--ink)',
                                      }}
                                    >
                                      <div style={{ fontWeight: 600, marginBottom: 4 }}>− {rowTitle(row)}</div>
                                      <RowFields row={row} />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div style={{ padding: '30px 0', textAlign: 'center', color: 'var(--stone)' }}>
                      No data modifications found in this proposal.
                    </div>
                  )}

                  {/* Stale overwrite confirmation */}
                  {confirmStale && (
                    <div
                      style={{
                        marginTop: 12,
                        padding: 12,
                        borderRadius: 8,
                        background: 'var(--danger-soft)',
                        border: '1px solid var(--danger)',
                        display: 'grid',
                        gap: 8,
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--danger)', display: 'flex', gap: 6, alignItems: 'center' }}>
                        <ShieldAlert size={15} /> Overwrite local changes?
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink)', lineHeight: 1.5 }}>
                        Accepting this stale proposal <b>overwrites changes made on this PC since{' '}
                        {parentSnapshotDate ? formatDate(parentSnapshotDate) : 'the snapshot it branched from'}</b>.
                        This cannot be undone from this screen.
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink)' }}>
                        Affected:{' '}
                        {affectedTotals.inserted + affectedTotals.updated + affectedTotals.deleted === 0
                          ? 'no row changes reported'
                          : `${affectedTotals.inserted} added, ${affectedTotals.updated} modified, ${affectedTotals.deleted} deleted across ${Object.keys(effectiveTables).length} tables`}
                      </div>
                      {backupNote && (
                        <div style={{ fontSize: 12, color: backupNote.startsWith('Safety') ? 'var(--success)' : 'var(--danger)' }}>
                          {backupNote}
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={handleBackupFirst}
                          disabled={backupBusy || actionBusy}
                        >
                          {backupBusy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Back up this PC first
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setConfirmStale(false)}
                          disabled={actionBusy}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={handleAccept}
                          disabled={actionBusy}
                        >
                          {actionBusy ? <Loader2 size={13} className="spin" /> : <AlertTriangle size={13} />} Overwrite &amp; apply
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Actions Footer */}
                  <div
                    style={{
                      marginTop: 16,
                      paddingTop: 12,
                      borderTop: '1px solid var(--line)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={handleReject}
                      disabled={actionBusy}
                      style={{ color: 'var(--danger)' }}
                    >
                      <ThumbsDown size={14} style={{ marginRight: 6 }} /> Reject Proposal
                    </button>

                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="small" style={{ color: 'var(--stone)' }}>
                        Affects {Object.keys(effectiveTables).length} tables ·{' '}
                        {affectedTotals.inserted + affectedTotals.updated + affectedTotals.deleted} rows
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={onClose}
                        disabled={actionBusy}
                      >
                        Close
                      </button>
                      {!confirmStale && (
                        <button
                          type="button"
                          className={isStale ? 'btn btn-ghost' : 'btn btn-primary'}
                          onClick={() => (isStale ? setConfirmStale(true) : handleAccept())}
                          disabled={actionBusy}
                          style={isStale ? { borderColor: 'var(--danger)', color: 'var(--danger)' } : undefined}
                        >
                          {actionBusy ? (
                            <Loader2 className="animate-spin" size={14} style={{ marginRight: 6 }} />
                          ) : isStale ? (
                            <AlertTriangle size={14} style={{ marginRight: 6 }} />
                          ) : (
                            <ThumbsUp size={14} style={{ marginRight: 6 }} />
                          )}
                          {isStale ? 'Accept & overwrite…' : 'Accept & Apply to Ledger'}
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
