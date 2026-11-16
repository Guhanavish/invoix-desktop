import React from 'react';

/**
 * Four-cell editorial folio strip — the same grammar as the Dashboard.
 * Cells are rules in a single sheet, not floating cards. Pass at most four
 * items; the strip collapses to 2×2 below 900px and 1 column below 620px.
 *
 * item: { label, value, meta, icon, accent }
 */
export default function FolioStrip({ items = [], className = '' }) {
  const cells = items.filter(Boolean).slice(0, 4);
  if (cells.length === 0) return null;

  return (
    <div className={`folio-strip${className ? ` ${className}` : ''}`}>
      {cells.map((item, index) => {
        const Icon = item.icon;
        const isText = typeof item.value === 'string' && item.value.length > 12;
        return (
          <div key={item.label} className={`folio-cell${item.accent ? ' is-accent' : ''}`}>
            <div className="folio-cell-top">
              <span className="folio-index">{String(index + 1).padStart(2, '0')}</span>
              {Icon ? (
                <span className="folio-icon" aria-hidden="true">
                  <Icon size={14} />
                </span>
              ) : null}
            </div>
            <div>
              <div className="folio-label">{item.label}</div>
              <div className={`folio-value${isText ? ' is-text' : ''}`}>{item.value}</div>
            </div>
            {item.meta ? <div className="folio-meta">{item.meta}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
