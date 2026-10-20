'use strict';

const test = require('node:test');
const assert = require('node:assert');
const core = require('../src');

test('Money utilities: integer paise math and balancing', () => {
  assert.strictEqual(core.toPaise(123.45), 12345);
  assert.strictEqual(core.fromPaise(12345), 123.45);
  assert.strictEqual(core.round2(10.555), 10.56);
  assert.strictEqual(core.round2(10.554), 10.55);

  const balancedEntries = [
    { debit: 118, credit: 0 },
    { debit: 0, credit: 100 },
    { debit: 0, credit: 18 }
  ];
  assert.strictEqual(core.isBalanced(balancedEntries), true);
  assert.doesNotThrow(() => core.assertBalanced(balancedEntries));

  const unbalanced = [
    { debit: 100, credit: 0 },
    { debit: 0, credit: 99.99 }
  ];
  assert.strictEqual(core.isBalanced(unbalanced), false);
  assert.throws(() => core.assertBalanced(unbalanced), core.UnbalancedVoucherError);
});

test('TDL DSL evaluator', () => {
  const expr = 'taxableValue * rate / 100 + cess';
  const result = core.tdl.defaultRegistry.evalExpr(expr, {
    taxableValue: 1000,
    rate: 18,
    cess: 50
  });
  assert.strictEqual(result, 230);

  const condExpr = 'if placeOfSupplyStateCode = taxUnitStateCode then 9 else 18';
  const intra = core.tdl.defaultRegistry.evalExpr(condExpr, {
    placeOfSupplyStateCode: '27',
    taxUnitStateCode: '27'
  });
  assert.strictEqual(intra, 9);

  const inter = core.tdl.defaultRegistry.evalExpr(condExpr, {
    placeOfSupplyStateCode: '29',
    taxUnitStateCode: '27'
  });
  assert.strictEqual(inter, 18);
});

test('Posting Engine: Double entry balance assertion for Sales', () => {
  const voucher = {
    id: 1,
    company_id: 1,
    party_id: 10,
    voucher_date: '2026-06-01',
    place_of_supply_code: '27',
    narration: 'Test sales voucher'
  };

  const items = [
    {
      line_no: 1,
      item_id: 101,
      taxable_value: 10000,
      gst_rate: 18,
      quantity: 10,
      rate: 1000,
      discount_percent: 0,
      cess_rate: 0
    }
  ];

  const context = {
    taxUnitStateCode: '27',
    partyLedgerId: 501,
    salesLedgerId: 401,
    cgstLedgerId: 201,
    sgstLedgerId: 202,
    igstLedgerId: 203,
    cessLedgerId: 204
  };

  const entries = core.postSalesVoucher(voucher, items, context);
  assert.strictEqual(entries.length, 4); // Party Dr, Sales Cr, CGST Cr, SGST Cr

  const totalDebit = entries.reduce((s, e) => s + (e.debit || 0), 0);
  const totalCredit = entries.reduce((s, e) => s + (e.credit || 0), 0);
  assert.strictEqual(core.round2(totalDebit), 11800);
  assert.strictEqual(core.round2(totalCredit), 11800);
  assert.strictEqual(core.isBalanced(entries), true);
});

test('Posting Engine: Double entry balance for Receipt & Payment', () => {
  const receiptEntries = core.postReceiptVoucher(
    { id: 2, company_id: 1, party_id: 10, voucher_date: '2026-06-02' },
    5000,
    { cashBankLedgerId: 101, partyLedgerId: 501 }
  );
  assert.strictEqual(core.isBalanced(receiptEntries), true);

  const paymentEntries = core.postPaymentVoucher(
    { id: 3, company_id: 1, party_id: 20, voucher_date: '2026-06-03' },
    3500,
    { cashBankLedgerId: 101, partyLedgerId: 601 }
  );
  assert.strictEqual(core.isBalanced(paymentEntries), true);
});

test('Stock Valuation: Moving Weighted Average and FIFO', () => {
  const engine = new core.StockValuationEngine();

  // Buy 10 units @ 100
  const r1 = engine.recordInward('SKU1', 1, 0, 10, 100, '2026-06-01', 1);
  assert.strictEqual(r1.valuation_rate, 100);
  assert.strictEqual(r1.balance_qty, 10);
  assert.strictEqual(r1.balance_value, 1000);

  // Buy 10 units @ 200 -> Average should be (1000 + 2000)/20 = 150
  const r2 = engine.recordInward('SKU1', 1, 0, 10, 200, '2026-06-02', 2);
  assert.strictEqual(r2.valuation_rate, 150);
  assert.strictEqual(r2.balance_qty, 20);
  assert.strictEqual(r2.balance_value, 3000);

  // Issue 5 units
  const r3 = engine.recordOutward('SKU1', 1, 0, 5, '2026-06-03', 3);
  assert.strictEqual(r3.cost_of_goods, 750);
  assert.strictEqual(r3.balance_qty, 15);
  assert.strictEqual(r3.balance_value, 2250);
});

test('GSTR-1 JSON and CSV payload generation', () => {
  const vouchers = [
    {
      voucher_no: 'INV-001',
      voucher_date: '2026-06-15',
      party_gstin: '27ABCDE1234F1Z5',
      place_of_supply_code: '27',
      grand_total: 11800,
      sub_total: 10000,
      cgst_total: 900,
      sgst_total: 900,
      igst_total: 0,
      items: [
        {
          hsn_code: '8471',
          description: 'Computer Hardware',
          quantity: 1,
          unit: 'NOS',
          taxable_value: 10000,
          gst_rate: 18,
          cgst: 900,
          sgst: 900,
          igst: 0,
          cess: 0,
          total: 11800
        }
      ]
    }
  ];

  const payload = core.generateGstr1({
    gstin: '27AAAAA0000A1Z5',
    fp: '062026',
    vouchers
  });

  assert.strictEqual(payload.version, 'GST3.0.4');
  assert.strictEqual(payload.b2b.length, 1);
  assert.strictEqual(payload.b2b[0].ctin, '27ABCDE1234F1Z5');
  assert.strictEqual(payload.b2b[0].inv[0].inum, 'INV-001');
  assert.strictEqual(payload.b2b[0].inv[0].val, 11800);
  assert.strictEqual(payload.hsn.data.length, 1);
  assert.strictEqual(payload.hsn.data[0].hsn_sc, '8471');

  const csv = core.generateGstr1B2BCsv(payload);
  assert.ok(csv.includes('27ABCDE1234F1Z5'));
  assert.ok(csv.includes('INV-001'));
});

test('GSTR-3B calculation and reconciliation', () => {
  const vouchers = [
    {
      type: 'SALES',
      sub_total: 50000,
      cgst_total: 4500,
      sgst_total: 4500,
      igst_total: 0,
      cess_total: 0,
      grand_total: 59000,
      place_of_supply_code: '27'
    },
    {
      type: 'PURCHASE',
      sub_total: 30000,
      cgst_total: 2700,
      sgst_total: 2700,
      igst_total: 0,
      cess_total: 0,
      grand_total: 35400,
      place_of_supply_code: '27',
      is_reverse_charge: 0
    }
  ];

  const gstr3b = core.generateGstr3B({ vouchers, taxUnitStateCode: '27' });
  assert.strictEqual(gstr3b.table_3_1.a.txval, 50000);
  assert.strictEqual(gstr3b.table_3_1.a.camt, 4500);
  assert.strictEqual(gstr3b.table_4.a.all_other.camt, 2700);
  assert.strictEqual(gstr3b.table_4.c.camt, 2700);
});

test('GSTR-2A reconciliation fuzzy matcher', () => {
  const booksVouchers = [
    {
      voucher_no: 'PUR-001',
      voucher_date: '2026-06-10',
      party_gstin: '27VENDOR1234A1Z1',
      sub_total: 10000,
      cgst_total: 900,
      sgst_total: 900,
      grand_total: 11800
    },
    {
      voucher_no: 'PUR-002',
      voucher_date: '2026-06-12',
      party_gstin: '27VENDOR1234A1Z1',
      sub_total: 5000,
      cgst_total: 450,
      sgst_total: 450,
      grand_total: 5900
    }
  ];

  const portalJson = {
    b2b: [
      {
        ctin: '27VENDOR1234A1Z1',
        inv: [
          {
            inum: 'PUR-001',
            idt: '10062026',
            val: 11800,
            itms: [{ itm_det: { txval: 10000, camt: 900, samt: 900 } }]
          }
        ]
      }
    ]
  };

  const report = core.reconcileGstr2A(booksVouchers, portalJson);
  assert.strictEqual(report.summary.matched_count, 1);
  assert.strictEqual(report.summary.missing_in_2a_count, 1);
  assert.strictEqual(report.summary.itc_at_risk_unfiled, 900);
});

test('E-way bill validity duration calculation and validation', () => {
  assert.deepStrictEqual(core.calculateValidityDuration(45), { days: 1, hours: 24 });
  assert.deepStrictEqual(core.calculateValidityDuration(90), { days: 2, hours: 48 });
  assert.deepStrictEqual(core.calculateValidityDuration(180), { days: 4, hours: 96 });
  assert.deepStrictEqual(core.calculateValidityDuration(350), { days: 5, hours: 120 });

  assert.strictEqual(core.validateVehicleNumber('MH12AB1234').valid, true);
  assert.strictEqual(core.validateVehicleNumber('invalid vehicle').valid, false);
});

test('E-invoice IRN and QR generation', () => {
  const irn = core.computeIRN('27AAAAA0000A1Z5', '2026-27', 'INV', 'INV-001');
  assert.strictEqual(typeof irn, 'string');
  assert.strictEqual(irn.length, 64);

  const einv = core.generateEinvoicePayload({
    voucher_no: 'INV-001',
    voucher_date: '2026-06-15',
    company_gstin: '27AAAAA0000A1Z5',
    party_gstin: '27BBBBB0000B1Z6',
    sub_total: 10000,
    cgst_total: 900,
    sgst_total: 900,
    grand_total: 11800,
    items: [{ hsn_code: '8471', description: 'Laptop', quantity: 1, rate: 10000, taxable_value: 10000, gst_rate: 18, cgst: 900, samt: 900, total: 11800 }]
  });

  assert.strictEqual(einv.irn.length, 64);
  assert.ok(einv.qrString.includes('IRN:'));
});

test('MT940 parser', () => {
  const mt940Text = `
:20:STMT202606
:25:9876543210
:28C:001/1
:60F:C260601INR50000,00
:61:2606050605C15000,00NTRFCHQ00123//REF999
:86:NEFT PAYMENT RECEIVED FROM ABC TRADERS
:62F:C260630INR65000,00
`;
  const result = core.parseMT940(mt940Text);
  assert.strictEqual(result.statement.accountNumber, '9876543210');
  assert.strictEqual(result.statement.openingBalance, 50000);
  assert.strictEqual(result.statement.closingBalance, 65000);
  assert.strictEqual(result.lines.length, 1);
  assert.strictEqual(result.lines[0].credit, 15000);
  assert.strictEqual(result.lines[0].debit, 0);
  assert.ok(result.lines[0].description.includes('ABC TRADERS'));
});

test('Legacy XML envelope parser and builder', () => {
  const xml = `
<ENVELOPE>
  <BODY>
    <EXPORTDATA>
      <REQUESTDATA>
        <LEDGERLIST>
          <LEDGER Name="Customer A" Parent="Sundry Debtors" Id="101" IsGroup="No">
            <OPENINGBALANCE>12500.50</OPENINGBALANCE>
          </LEDGER>
        </LEDGERLIST>
      </REQUESTDATA>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>
`;
  const parsed = core.parseLegacyXml(xml);
  assert.ok(parsed.root);
  const ledgers = core.mapLegacyLedgers(parsed.root, 1);
  assert.strictEqual(ledgers.length, 1);
  assert.strictEqual(ledgers[0].name, 'Customer A');
  assert.strictEqual(ledgers[0].kind, 'RECEIVABLE');
  assert.strictEqual(ledgers[0].opening_balance, 12500.50);

  const exported = core.exportLedgersToXml(ledgers);
  assert.ok(exported.includes('<LEDGER Name="Customer A"'));
  assert.ok(exported.includes('<OPENINGBALANCE>12500.5</OPENINGBALANCE>'));
});
