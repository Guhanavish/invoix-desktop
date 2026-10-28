import React from 'react';

export default function EmptyState({ icon: Icon, title, subtitle }) {
  return (
    <div className="empty-state">
      {Icon && <Icon size={28} />}
      {title && <div className="empty-title">{title}</div>}
      {subtitle && <div className="empty-sub">{subtitle}</div>}
    </div>
  );
}
