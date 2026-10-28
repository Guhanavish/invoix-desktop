import React from 'react';

/**
 * Shared editorial page header — the same grammar as the Dashboard and
 * Settings heroes: mono eyebrow, display title, hairline rule, actions right.
 * `kicker` lets a page name its own folio section; `icon` is rendered as a
 * small glyph inside the eyebrow rather than a coloured tile.
 */
export default function PageHeader({
  icon: Icon,
  title,
  subtitle,
  actions,
  badge,
  kicker = 'Company folio',
  breadcrumbs,
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav className="page-breadcrumbs" aria-label="Breadcrumb">
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.label || idx}>
                {idx > 0 && <span className="breadcrumb-sep" aria-hidden="true">/</span>}
                {crumb.path ? (
                  <a href={`#${crumb.path}`} className="breadcrumb-link">{crumb.label}</a>
                ) : (
                  <span className="breadcrumb-current">{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        )}
        <span className="page-eyebrow">
          {Icon ? <Icon size={13} strokeWidth={2} aria-hidden="true" /> : null}
          <span>{kicker}</span>
        </span>
        <div className="page-title-row">
          <h1 className="page-title">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
