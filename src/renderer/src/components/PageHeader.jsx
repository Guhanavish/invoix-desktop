import React from 'react';

export default function PageHeader({
  icon: Icon,
  title,
  subtitle,
  actions,
  badge,
  kicker,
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
        {kicker && <p className="page-eyebrow">{kicker}</p>}
        <div className="page-title-row">
          {Icon && <Icon className="page-title-icon" size={21} aria-hidden="true" />}
          <h1 className="page-title">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
