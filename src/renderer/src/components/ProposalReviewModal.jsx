import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCode,
  Globe,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import Modal from './Modal';

function formatDate(value) {
  if (!value) return 'Unknown date';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function ProposalReviewModal({ open, onClose, onApplied }) {
  const [loading, setLoading] = useState(false);
  const [proposals, setProposals] = useState([]);
  const [selectedProposalId, setSelectedProposalId] = useState(null);
  const [proposalDetail, setProposalDetail] = useState(null);
  const [fetchingDiff, setFetchingDiff] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [activeTable, setActiveTable] = useState(null);

  const loadProposals = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await window.electronAPI?.driveListProposals?.();
      if (res?.success) {
        const pending = (res.proposals || []).filter((p) => p.status === 'pending');
        setProposals(pending);
        if (pending.length > 0 && !selectedProposalId) {
          setSelectedProposalId(pending[0].id);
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
    if (open) {
      setError('');
      setSuccessMsg('');
      loadProposals();
    } else {
      setProposalDetail(null);
      setSelectedProposalId(null);
    }
  }, [open]);

  useEffect(() => {
    if (!selectedProposalId) {
      setProposalDetail(null);
      return;
    }
    let cancelled = false;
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
    if (!selectedProposalId) return;
    setActionBusy(true);
    setError('');
    try {
      const res = await window.electronAPI?.driveAcceptProposal?.({ fileId: selectedProposalId });
      if (res?.success) {
        setSuccessMsg('Proposal accepted and applied to books successfully!');
        if (typeof onApplied === 'function') onApplied();
        setTimeout(() => {
          loadProposals();
          setSuccessMsg('');
        }, 1800);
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

  const currentDiff = proposalDetail?.diff;
  const tables = currentDiff?.tables || {};
  const tableNames = Object.keys(tables);
  const activeTableDiff = activeTable ? tables[activeTable] : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Web Proposals Review"
      subtitle="Review and approve changes submitted from the Invoix Web Portal before committing to ledger."
      size="large"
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
          <div style={{ padding: '36px 0', textAlign: 'center', color: 'var(--text-secondary)' }}>
            <Loader2 className="animate-spin" size={24} style={{ margin: '0 auto 8px' }} />
            <p style={{ margin: 0, fontSize: 14 }}>Scanning Google Drive for web proposals…</p>
          </div>
        ) : proposals.length === 0 ? (
          <div
            style={{
              padding: '40px 20px',
              textAlign: 'center',
              borderRadius: 8,
              border: '1px dashed var(--border)',
              background: 'var(--bg-main)',
            }}
          >
            <Globe size={32} style={{ color: 'var(--text-muted)', margin: '0 auto 12px' }} />
            <h4 style={{ margin: '0 0 6px', fontSize: 15, color: 'var(--text-primary)' }}>
              No Pending Web Proposals
            </h4>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
              All edits from the web portal have been reviewed or none are currently queued in Google Drive.
            </p>
            <button
              type="button"
              className="btn btn-outline"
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
                border: '1px solid var(--border)',
                borderRadius: 8,
                background: 'var(--bg-card)',
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div
                style={{
                  padding: '10px 12px',
                  background: 'var(--bg-main)',
                  borderBottom: '1px solid var(--border)',
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'var(--text-secondary)',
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
                    color: 'var(--text-muted)',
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
                        borderBottom: '1px solid var(--border-soft, var(--border))',
                        background: isSelected ? 'var(--accent-soft)' : 'transparent',
                        borderLeft: isSelected
                          ? '3px solid var(--accent)'
                          : '3px solid transparent',
                        transition: 'background 0.15s ease',
                      }}
                    >
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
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
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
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
                border: '1px solid var(--border)',
                borderRadius: 8,
                background: 'var(--bg-card)',
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              {fetchingDiff ? (
                <div style={{ padding: '60px 0', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  <Loader2 className="animate-spin" size={24} style={{ margin: '0 auto 8px' }} />
                  <p style={{ margin: 0, fontSize: 13 }}>Decryption and diff computation in progress…</p>
                </div>
              ) : !proposalDetail ? (
                <div style={{ padding: '60px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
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
                      borderBottom: '1px solid var(--border)',
                      marginBottom: 12,
                    }}
                  >
                    <div>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          marginBottom: 4,
                        }}
                      >
                        Proposal Changes Summary
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        Origin: Device <strong style={{ color: 'var(--text-primary)' }}>web</strong> · Received{' '}
                        {formatDate(proposalDetail.createdTime)}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 6 }}>
                      {proposalDetail.summary?.tables &&
                        Object.entries(proposalDetail.summary.tables).map(([tbl, s]) => (
                          <span
                            key={tbl}
                            style={{
                              fontSize: 11,
                              padding: '2px 8px',
                              borderRadius: 12,
                              background: 'var(--bg-main)',
                              border: '1px solid var(--border)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            <strong>{tbl}:</strong> +{s.inserted} ~{s.updated} -{s.deleted}
                          </span>
                        ))}
                    </div>
                  </div>

                  {/* Stale Warning Banner if applicable */}
                  {proposalDetail.isStale && (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 6,
                        background: 'var(--accent-soft)',
                        border: '1px solid var(--accent)',
                        color: 'var(--accent)',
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
                        <strong>Stale Snapshot Warning:</strong> This proposal branched from snapshot{' '}
                        <code>{proposalDetail.parentSnapshotId || 'unknown'}</code>, but your desktop books
                        have since advanced. Accepting will replace the ledger state with this proposal.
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
                          borderBottom: '1px solid var(--border)',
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
                              color: activeTable === tbl ? 'var(--accent)' : 'var(--text-secondary)',
                              borderBottom:
                                activeTable === tbl ? '2px solid var(--accent)' : '2px solid transparent',
                            }}
                          >
                            {tbl}
                          </button>
                        ))}
                      </div>

                      {/* Active Table Records Diff */}
                      <div style={{ flex: 1, overflowY: 'auto', maxHeight: 220 }}>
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
                                        border: '1px solid rgba(16, 185, 129, 0.2)',
                                        fontFamily: 'monospace',
                                        color: 'var(--text-primary)',
                                      }}
                                    >
                                      {JSON.stringify(row)}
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
                                    color: 'var(--accent)',
                                    marginBottom: 6,
                                  }}
                                >
                                  MODIFIED RECORDS ({activeTableDiff.updated.length})
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                  {activeTableDiff.updated.map((item, idx) => (
                                    <div
                                      key={idx}
                                      style={{
                                        padding: 8,
                                        borderRadius: 6,
                                        background: 'var(--bg-main)',
                                        border: '1px solid var(--border)',
                                        fontSize: 12,
                                      }}
                                    >
                                      <div
                                        style={{
                                          fontWeight: 600,
                                          fontSize: 11,
                                          color: 'var(--text-secondary)',
                                          marginBottom: 4,
                                        }}
                                      >
                                        PK: {JSON.stringify(item.pk)} · Changed:{' '}
                                        {item.changedFields?.join(', ')}
                                      </div>
                                      <div
                                        style={{
                                          display: 'grid',
                                          gridTemplateColumns: '1fr 1fr',
                                          gap: 8,
                                          fontFamily: 'monospace',
                                          fontSize: 11,
                                        }}
                                      >
                                        <div
                                          style={{
                                            padding: '6px 8px',
                                            borderRadius: 4,
                                            background: 'var(--danger-soft)',
                                            color: 'var(--danger)',
                                          }}
                                        >
                                          <strong>BEFORE:</strong>
                                          <div style={{ marginTop: 2 }}>
                                            {item.changedFields?.map((f) => (
                                              <div key={f}>
                                                {f}: {String(item.before?.[f])}
                                              </div>
                                            ))}
                                          </div>
                                        </div>
                                        <div
                                          style={{
                                            padding: '6px 8px',
                                            borderRadius: 4,
                                            background: 'var(--success-soft)',
                                            color: 'var(--success)',
                                          }}
                                        >
                                          <strong>AFTER:</strong>
                                          <div style={{ marginTop: 2 }}>
                                            {item.changedFields?.map((f) => (
                                              <div key={f}>
                                                {f}: {String(item.after?.[f])}
                                              </div>
                                            ))}
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  ))}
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
                                        border: '1px solid rgba(239, 68, 68, 0.2)',
                                        fontFamily: 'monospace',
                                        color: 'var(--text-primary)',
                                      }}
                                    >
                                      {JSON.stringify(row)}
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
                    <div style={{ padding: '30px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
                      No data modifications found in this proposal.
                    </div>
                  )}

                  {/* Actions Footer */}
                  <div
                    style={{
                      marginTop: 16,
                      paddingTop: 12,
                      borderTop: '1px solid var(--border)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={handleReject}
                      disabled={actionBusy}
                      style={{ color: 'var(--danger)' }}
                    >
                      <ThumbsDown size={14} style={{ marginRight: 6 }} /> Reject Proposal
                    </button>

                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={onClose}
                        disabled={actionBusy}
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={handleAccept}
                        disabled={actionBusy}
                        style={{
                          background: 'var(--success)',
                          borderColor: 'var(--success)',
                        }}
                      >
                        {actionBusy ? (
                          <Loader2 className="animate-spin" size={14} style={{ marginRight: 6 }} />
                        ) : (
                          <ThumbsUp size={14} style={{ marginRight: 6 }} />
                        )}
                        Accept & Apply to Ledger
                      </button>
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
