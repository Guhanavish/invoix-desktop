const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../packages/invoix-core/src');

test('Feature J: getOpenInvoices and allocatePayment handle partial settlements accurately', () => {
  // Mock in-memory database
  const invoices = [
    { id: 101, invoice_no: 'INV-101', company_id: 1, customer_id: 5, grand_total: 1000, paid_amount: 0 },
    { id: 102, invoice_no: 'INV-102', company_id: 1, customer_id: 5, grand_total: 2500, paid_amount: 0 },
    { id: 103, invoice_no: 'INV-103', company_id: 2, customer_id: 5, grand_total: 3000, paid_amount: 0 }, // Company 2 isolation
  ];
  const settlements = [];

  const mockDb = {
    prepare(sql) {
      if (sql.includes('FROM invoices i') && sql.includes('WHERE i.company_id = ? AND i.customer_id = ?')) {
        return {
          all(cid, pid) {
            return invoices
              .filter((i) => i.company_id === cid && i.customer_id === pid)
              .map((i) => {
                const settled = settlements
                  .filter((s) => s.invoice_id === i.id)
                  .reduce((sum, s) => sum + s.amount, 0);
                return {
                  id: i.id,
                  invoice_number: i.invoice_no,
                  invoice_date: '2026-01-15',
                  due_date: '2026-02-15',
                  total: i.grand_total,
                  settled_amount: settled,
                };
              });
          },
        };
      }
      if (sql.includes('FROM invoices') && sql.includes('WHERE id = ? AND company_id = ?')) {
        return {
          get(id, cid) {
            const found = invoices.find((i) => i.id === id && i.company_id === cid);
            return found ? { id: found.id, total: found.grand_total, paid_amount: found.paid_amount } : null;
          },
        };
      }
      if (sql.includes('FROM settlements') && sql.includes('WHERE invoice_id = ?')) {
        return {
          get(invId) {
            const sum = settlements.filter((s) => s.invoice_id === invId).reduce((a, b) => a + b.amount, 0);
            return { settled: sum };
          },
        };
      }
      if (sql.includes('INSERT INTO settlements')) {
        return {
          run(cid, vId, pId, invId, amt, mode, chqNo, chqDt, bName, bBranch, isPdc, pdcDue, pdcStat) {
            settlements.push({ company_id: cid, invoice_id: invId, amount: amt });
            const inv = invoices.find((i) => i.id === invId);
            if (inv) inv.paid_amount += amt;
            return { lastInsertRowid: settlements.length };
          },
        };
      }
      if (sql.includes('last_insert_rowid')) {
        return { get: () => ({ id: settlements.length }) };
      }
      // allocatePayment verifies allocations never exceed the payment voucher.
      if (sql.includes('FROM vouchers') && sql.includes('WHERE id = ? AND company_id = ?')) {
        return {
          get(id, cid) {
            return { id, company_id: cid, amount: 100000 };
          },
        };
      }
      if (sql.includes('UPDATE invoices') && sql.includes('paid_amount')) {
        return {
          run(paid, id) {
            const inv = invoices.find((i) => i.id === id);
            if (inv) inv.paid_amount = paid;
          },
        };
      }
      throw new Error('Unhandled SQL in mockDb: ' + sql);
    },
  };

  // 1. Initial open invoices for Company 1 Party 5
  const initialOpen = core.getOpenInvoices(mockDb, 1, 5);
  assert.equal(initialOpen.length, 2);
  assert.equal(initialOpen[0].outstanding_amount, 1000);
  assert.equal(initialOpen[1].outstanding_amount, 2500);

  // 2. Allocate partial payment of 400 on INV-101
  const allocRes = core.allocatePayment(mockDb, 1, {
    paymentVoucherId: 1,
    partyId: 5,
    allocations: [{ invoiceId: 101, amount: 400 }],
  });
  assert.equal(allocRes.ok, true);
  assert.equal(allocRes.settlements.length, 1);
  assert.equal(allocRes.settlements[0].amount, 400);

  // Remaining balance on INV-101 should now be 600
  const afterOpen = core.getOpenInvoices(mockDb, 1, 5);
  const inv101 = afterOpen.find((i) => i.id === 101);
  assert.equal(inv101.outstanding_amount, 600);
  assert.equal(inv101.settled_amount, 400);

  // 3. Overpayment policy: attempting to allocate 700 on remaining 600 balance must fail
  assert.throws(
    () => {
      core.allocatePayment(mockDb, 1, {
        paymentVoucherId: 2,
        partyId: 5,
        allocations: [{ invoiceId: 101, amount: 700 }],
      });
    },
    /Over-allocation rejected/
  );

  // 4. Company isolation: accessing Company 2 invoice under Company 1 must fail
  assert.throws(
    () => {
      core.allocatePayment(mockDb, 1, {
        paymentVoucherId: 3,
        partyId: 5,
        allocations: [{ invoiceId: 103, amount: 500 }],
      });
    },
    /Invoice #103 not found for company 1/
  );
});

test('Feature J: aging bucket assignment and non-negative rounding calculations', () => {
  const { getAgingBucket } = require('../packages/invoix-core/src/reports/engine');
  const asOfDate = '2026-06-01';
  const asOfMs = new Date(asOfDate).getTime();

  function computeAging(dueDateStr, balance) {
    const dueMs = new Date(dueDateStr).getTime();
    const diffDays = Math.max(0, Math.floor((asOfMs - dueMs) / (1000 * 60 * 60 * 24)));
    return {
      diffDays,
      // Assert against the same bucket function the reports use.
      bucket: getAgingBucket(diffDays),
      roundedBalance: core.round2(balance),
    };
  }

  assert.equal(computeAging('2026-06-01', 123.456).bucket, '0-30');
  assert.equal(computeAging('2026-06-01', 123.456).roundedBalance, 123.46);
  assert.equal(computeAging('2026-04-27', 500).bucket, '31-60');
  assert.equal(computeAging('2026-03-18', 750).bucket, '61-90');
  assert.equal(computeAging('2026-02-01', 1000).bucket, '90+');
  assert.equal(getAgingBucket(0), '0-30');
  assert.equal(getAgingBucket(30), '0-30');
  assert.equal(getAgingBucket(31), '31-60');
  assert.equal(getAgingBucket(60), '31-60');
  assert.equal(getAgingBucket(91), '90+');
});
