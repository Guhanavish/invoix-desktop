import React from 'react';
import { CheckCircle2, AlertTriangle } from 'lucide-react';

export default function Toast({ message, type = 'success' }) {
  if (!message) return null;
  const isError = type === 'error';
  return (
    <div className={`toast ${isError ? 'toast-error' : ''}`.trim()} role="status" aria-live="polite">
      {isError ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
      <span>{message}</span>
    </div>
  );
}
