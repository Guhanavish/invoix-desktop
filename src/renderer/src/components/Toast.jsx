import React from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react';

const ICONS = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
};

export default function Toast({ message, type = 'success' }) {
  if (!message) return null;
  // Backwards-compatible alias used by some pages.
  const kind = type === 'warn' ? 'warning' : type;
  const Icon = ICONS[kind] || CheckCircle2;
  return createPortal(
    <div
      className={`toast ${kind !== 'success' ? `toast-${kind}` : ''}`.trim()}
      role={kind === 'error' ? 'alert' : 'status'}
      aria-live={kind === 'error' ? 'assertive' : 'polite'}
    >
      <Icon size={15} />
      <span>{message}</span>
    </div>,
    document.body
  );
}
