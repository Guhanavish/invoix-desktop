import React from 'react';

export default function FolioStrip({ items = [], className = '' }) {
  const cells = items.filter(Boolean).slice(0, 4);
  if (cells.length === 0) return null;

  return (
    <div className={`folio-strip${className ? ` ${className}` : ''}`}>
      {cells.map((item) => {
        const Icon = item.icon;
        const isText = typeof item.value === 'string' && item.value.length > 12;
        return (
          <div key={item.label} className={`folio-cell${item.accent ? ' is-accent' : ''}`}>
            <div className="folio-cell-top">
              <div className="folio-label">{item.label}</div>
              {Icon ? (
                <span className="folio-icon" aria-hidden="true">
                  <Icon size={14} />
                </span>
              ) : null}
            </div>
            <div className={`folio-value${isText ? ' is-text' : ''}`}>{item.value}</div>
            {item.meta ? <div className="folio-meta">{item.meta}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
