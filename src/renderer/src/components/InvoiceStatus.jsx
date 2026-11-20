import React from 'react';

export default function InvoiceStatus({ invoice }) {
  const paid = Number(invoice.paid_amount || 0) >= Number(invoice.grand_total);
  const overdue = !paid && invoice.due_date && invoice.due_date < new Date().toLocaleDateString('en-CA');
  const tone = paid ? 'paid' : overdue ? 'unpaid' : 'neutral';
  return <span className={`badge badge-${tone}`}>{paid ? 'Paid' : overdue ? 'Overdue' : 'Open'}</span>;
}
