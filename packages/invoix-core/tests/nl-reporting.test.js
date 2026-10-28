'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createReportPlan, executeReportPlan } = require('../src');
const { createTestDatabase } = require('./helpers/test-db');

test('Natural-Language Reporting Suite (§Wave 5, Item 46 / S7)', async (t) => {
  await t.test('1. Stage 1 turns natural language questions into safe validated QueryPlan', () => {
    const plan1 = createReportPlan('What were my total sales this month?');
    assert.strictEqual(plan1.intent, 'SALES_SUMMARY');
    assert.strictEqual(plan1.targetEntity, 'invoices');
    assert.ok(plan1.dateRange.from, 'Must extract start of month');

    const plan2 = createReportPlan('Show top 5 customers by revenue');
    assert.strictEqual(plan2.intent, 'TOP_CUSTOMERS');
    assert.strictEqual(plan2.limit, 5);

    const plan3 = createReportPlan('List overdue unpaid bills');
    assert.strictEqual(plan3.intent, 'OVERDUE_INVOICES');
  });

  await t.test('2. Stage 2 executes QueryPlan safely against SQLite without raw SQL strings', async () => {
    const db = await createTestDatabase();

    // Insert dummy invoices using valid column names
    db.prepare(`
      INSERT INTO invoices (company_id, customer_id, invoice_no, invoice_date, sub_total, cgst_total, sgst_total, grand_total)
      VALUES (1, 1, 'INV-NL-01', '2026-10-10', 10000, 900, 900, 11800)
    `).run();
    db.prepare(`
      INSERT INTO invoices (company_id, customer_id, invoice_no, invoice_date, sub_total, cgst_total, sgst_total, grand_total)
      VALUES (1, 1, 'INV-NL-02', '2026-10-15', 20000, 1800, 1800, 23600)
    `).run();

    const plan = createReportPlan('Show total sales');
    const result = executeReportPlan(db, plan, 1);

    assert.ok(result.answer.includes('35,400.00'), 'Answer must state correct grand total');
    assert.strictEqual(result.summary.invoice_count, 2);
    assert.strictEqual(result.summary.taxable_value, 30000);
  });
});
