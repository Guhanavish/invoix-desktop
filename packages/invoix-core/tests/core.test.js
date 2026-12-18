'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const core = require('../src');
const { validateRuleDef } = require('../src/rules/validate');

test('Money utilities: integer paise math and balancing', () => {
  assert.equal(core.toPaise(123.45), 12345);
  assert.equal(core.fromPaise(12345), 123.45);
  assert.equal(core.round2(10.555), 10.56);
  assert.equal(core.round2(10.554), 10.55);

  const balancedEntries = [
    { debit: 118, credit: 0 },
    { debit: 0, credit: 100 },
    { debit: 0, credit: 18 }
  ];
  assert.equal(core.isBalanced(balancedEntries), true);
  assert.doesNotThrow(() => core.assertBalanced(balancedEntries));

  const unbalanced = [
    { debit: 100, credit: 0 },
    { debit: 0, credit: 99.99 }
  ];
  assert.equal(core.isBalanced(unbalanced), false);
  assert.throws(() => core.assertBalanced(unbalanced), core.UnbalancedVoucherError);
});

test('TDL DSL evaluator', () => {
  const expr = 'taxableValue * rate / 100 + cess';
  const result = core.tdl.defaultRegistry.evalExpr(expr, {
    taxableValue: 1000,
    rate: 18,
    cess: 50
  });
  assert.equal(result, 230);

  const condExpr = 'if placeOfSupplyStateCode = taxUnitStateCode then 9 else 18';
  const intra = core.tdl.defaultRegistry.evalExpr(condExpr, {
    placeOfSupplyStateCode: '27',
    taxUnitStateCode: '27'
  });
  assert.equal(intra, 9);

  const inter = core.tdl.defaultRegistry.evalExpr(condExpr, {
    placeOfSupplyStateCode: '29',
    taxUnitStateCode: '27'
  });
  assert.equal(inter, 18);
});

test('Posting Engine: Table-driven balance matrix across all 20 voucher types', () => {
  const CASES = [
    { key: 'SALES',            party: true,  items: true,  stock: true,  gst: true,  cash: false },
    { key: 'PURCHASE',         party: true,  items: true,  stock: true,  gst: true,  cash: false },
    { key: 'RECEIPT',          party: true,  items: false, stock: false, gst: false, cash: true  },
    { key: 'PAYMENT',          party: true,  items: false, stock: false, gst: false, cash: true  },
    { key: 'CONTRA',           party: true,  items: false, stock: false, gst: false, cash: true  },
    { key: 'JOURNAL',          party: false, items: false, stock: false, gst: false, cash: false },
    { key: 'DEBIT_NOTE',       party: true,  items: true,  stock: true,  gst: true,  cash: false },
    { key: 'CREDIT_NOTE',      party: true,  items: true,  stock: true,  gst: true,  cash: false },
    { key: 'SALES_ORDER',      party: true,  items: true,  stock: false, gst: false, cash: false },
    { key: 'PURCHASE_ORDER',   party: true,  items: true,  stock: false, gst: false, cash: false },
    { key: 'DELIVERY_NOTE',    party: true,  items: true,  stock: true,  gst: false, cash: false },
    { key: 'RECEIPT_NOTE',     party: true,  items: true,  stock: true,  gst: false, cash: false },
    { key: 'JOB_MATERIAL_IN',  party: true,  items: true,  stock: true,  gst: false, cash: false },
    { key: 'JOB_MATERIAL_OUT', party: true,  items: true,  stock: true,  gst: false, cash: false },
    { key: 'PHYSICAL_STOCK',   party: false, items: true,  stock: true,  gst: false, cash: false },
    { key: 'STOCK_JOURNAL',    party: false, items: true,  stock: true,  gst: false, cash: false },
    { key: 'PAYROLL',          party: false, items: true,  stock: false, gst: false, cash: true  },
    { key: 'POS',              party: true,  items: true,  stock: true,  gst: true,  cash: true  },
    { key: 'REVERSING_JOURNAL',party: false, items: false, stock: false, gst: false, cash: false },
    { key: 'MEMORANDUM',       party: false, items: true,  stock: false, gst: false, cash: false },
  ];

  const standardItems = [
    {
      line_no: 1,
      item_id: 101,
      product_id: 101,
      taxable_value: 1000,
      gst_rate: 18,
      quantity: 10,
      rate: 100,
      discount_percent: 0,
      cess_rate: 0,
      total: 1180,
    }
  ];

  const journalLines = [
    { ledger_id: 201, debit: 500, credit: 0, narration: 'Office Rent' },
    { ledger_id: 202, debit: 0, credit: 500, narration: 'Bank' }
  ];

  const context = {
    taxUnitStateCode: '27',
    ledgers: {
      sales: 101,
      purchase: 102,
      receivable: 201,
      payable: 202,
      bank: 301,
      cash: 302,
      output_cgst: 401,
      output_sgst: 402,
      output_igst: 403,
      output_cess: 404,
      input_cgst: 405,
      input_sgst: 406,
      input_igst: 407,
      input_cess: 408,
      salary_expense: 501,
    }
  };

  for (const c of CASES) {
    let itemsToPass = [];
    if (c.key === 'JOURNAL' || c.key === 'REVERSING_JOURNAL') {
      itemsToPass = journalLines;
    } else if (c.items) {
      itemsToPass = standardItems;
    }

    const voucher = {
      id: 99,
      voucher_no: `TEST-${c.key}-001`,
      voucher_date: '2026-06-01',
      internal_key: c.key,
      party_id: c.party ? 501 : 0,
      party_ledger_id: c.party ? 201 : 0,
      grand_total: 1180,
      amount: 1180,
      place_of_supply: '27', // intra-state
    };

    // 1. Post voucher
    const res1 = core.postVoucher(voucher, itemsToPass, context);

    // 2. Idempotency assertion: posting again yields identical entries
    const res2 = core.postVoucher(voucher, itemsToPass, context);
    assert.deepEqual(res1.entries, res2.entries, `Posting ${c.key} must be idempotent`);

    // 3. Balance assertion: Σ debit === Σ credit exactly in integer paise
    if (res1.entries.length > 0) {
      assert.equal(core.isBalanced(res1.entries), true, `Entries for ${c.key} must be balanced`);
      const totalDr = core.round2(res1.entries.reduce((s, e) => s + (e.debit || 0), 0));
      const totalCr = core.round2(res1.entries.reduce((s, e) => s + (e.credit || 0), 0));
      assert.equal(totalDr, totalCr, `Debit (${totalDr}) must equal Credit (${totalCr}) for ${c.key}`);

      if (c.gst) {
        assert.equal(res1.taxSummary.grand_total, 1180);
        // Intra-state (27 vs 27) -> CGST 90, SGST 90, IGST 0
        assert.equal(res1.taxSummary.cgst_total, 90);
        assert.equal(res1.taxSummary.sgst_total, 90);
        assert.equal(res1.taxSummary.igst_total, 0);
      }

      if (c.cash) {
        // Cash-affecting cases post to a cash/bank ledger
        const cashEntries = res1.entries.filter(e => e.ledger_id === context.ledgers.bank || e.ledger_id === context.ledgers.cash);
        assert.ok(cashEntries.length >= 1, `Cash-affecting ${c.key} must post to cash/bank ledger`);
      }
    }

    // 4. Stock-affecting assertion
    if (c.stock) {
      assert.ok(res1.stockEntries.length > 0, `Stock-affecting ${c.key} must emit stockEntries`);
      assert.equal(res1.stockEntries[0].item_id, 101);
    }
  }
});

test('Statutory honesty: local reference hash vs official portal issuance', () => {
  const localRef = core.computeLocalReferenceHash('27AAAAA0000A1Z5', '2026-27', 'INV', 'INV-001');
  assert.equal(typeof localRef, 'string');
  assert.equal(localRef.length, 64);

  const einv = core.generateEinvoicePayload({
    voucher_no: 'INV-001',
    voucher_date: '2026-06-15',
    company_gstin: '27AAAAA0000A1Z5',
    party_gstin: '27BBBBB0000B1Z6',
    sub_total: 10000,
    cgst_total: 900,
    sgst_total: 900,
    grand_total: 11800,
    items: [{ hsn_code: '8471', description: 'Laptop', quantity: 1, rate: 10000, taxable_value: 10000, gst_rate: 18, cgst: 900, sgst: 900, total: 11800 }]
  });

  // CRITICAL HONESTY ASSERTION: No locally computed IRN or Ack fields in request payload
  assert.equal(einv.payload.Irn, undefined, 'Payload Irn field must be undefined');
  assert.equal(einv.payload.AckNo, undefined, 'Payload AckNo field must be undefined');
  assert.equal(einv.payload.AckDt, undefined, 'Payload AckDt field must be undefined');

  // Local QR code must be labelled as non-official
  assert.ok(einv.localQrReference.startsWith('NOT_OFFICIAL_QR'), 'Local QR placeholder must be clearly labelled');

  // E-way bill payload must NOT populate ewbNo
  const ewb = core.generateEwayBillPayload({
    voucher_no: 'INV-001',
    voucher_date: '2026-06-15',
    company_gstin: '27AAAAA0000A1Z5',
    party_gstin: '27BBBBB0000B1Z6',
    sub_total: 10000,
    grand_total: 11800,
    distance: 120,
    items: [{ hsn_code: '8471', description: 'Laptop', quantity: 1, rate: 10000, taxable_value: 10000, total: 11800 }]
  });

  assert.equal(ewb.ewbNo, undefined, 'EWB payload must not locally fabricate ewbNo');
  assert.equal(ewb.distance, 120);
  assert.equal(ewb.estimatedValidity.days, 1);
});

test('StatutoryPortalClient: hermetic mock testing of registration and errors', async () => {
  let callCount = 0;

  // Fake portal mock handler
  const mockHandler = async ({ method, path, body, attempt }) => {
    callCount++;
    if (path === '/eivital/v1.03/auth') {
      return { httpStatus: 200, body: { status: '1', data: { AuthToken: 'mock-jwt-auth-token-12345' } } };
    }
    if (path === '/eivital/v1.03/Invoice') {
      if (body.SellerDtls?.Gstin === 'FAIL_PORTAL') {
        return {
          httpStatus: 400,
          body: {
            status: '0',
            errorDetails: [{ errorCode: '2150', errorMessage: 'Duplicate IRN: Document number already registered' }]
          }
        };
      }
      return {
        httpStatus: 200,
        body: {
          status: '1',
          data: {
            Irn: 'PORTAL-OFFICIAL-IRN-3fa85f64-5717-4562-b3fc-2c963f66afa6-1234567890',
            AckNo: 112233445566778,
            AckDt: '2026-10-20 12:30:00',
            SignedQRCode: 'OFFICIAL_SIGNED_QR_DATA_BASE64_STREAM',
            SignedInvoice: 'OFFICIAL_JWT_SIGNED_INVOICE'
          }
        }
      };
    }
    if (path === '/ewaybillapi/v1.03/ewayapi/genewaybill') {
      return {
        httpStatus: 200,
        body: {
          status: '1',
          data: {
            ewayBillNo: 121098765432,
            validFrom: '2026-10-20T12:00:00.000Z',
            validUpto: '2026-10-23T23:59:59.000Z'
          }
        }
      };
    }
    return { httpStatus: 404, body: { error: 'Not found' } };
  };

  const client = new core.StatutoryPortalClient({
    baseUrl: 'https://mock.portal.example.com',
    authMode: 'NIC_SESSION',
    credentials: { username: 'user1', password: 'pwd', appKey: 'app123', gstin: '27AAAAA0000A1Z5' },
    mockHandler,
  });

  // 1. Success case: returns real portal-issued identifiers
  const result = await client.registerEinvoice({
    SellerDtls: { Gstin: '27AAAAA0000A1Z5' },
    DocDtls: { No: 'INV-100' }
  });

  assert.equal(result.irn, 'PORTAL-OFFICIAL-IRN-3fa85f64-5717-4562-b3fc-2c963f66afa6-1234567890');
  assert.equal(result.ackNo, '112233445566778');
  assert.equal(result.signedQr, 'OFFICIAL_SIGNED_QR_DATA_BASE64_STREAM');

  // 2. Failure case: portal rejection produces StatutoryPortalError with exact message and retryable=false
  await assert.rejects(
    async () => {
      await client.registerEinvoice({
        SellerDtls: { Gstin: 'FAIL_PORTAL' },
        DocDtls: { No: 'INV-100' }
      });
    },
    (err) => {
      assert.ok(err instanceof core.StatutoryPortalError);
      assert.equal(err.retryable, false, '4xx error must not be retryable');
      assert.equal(err.portalMessage, 'Duplicate IRN: Document number already registered');
      return true;
    }
  );

  // 3. E-Way bill generation success
  const ewbRes = await client.generateEwaybill({ fromGstin: '27AAAAA0000A1Z5' });
  assert.equal(ewbRes.ewbNo, '121098765432');
  assert.equal(ewbRes.validTo, '2026-10-23T23:59:59.000Z');
});

test('Rule Registry & Digest Canonical Verification', () => {
  const digest = core.ruleDigest;
  assert.equal(typeof digest, 'string');
  assert.equal(digest.length, 64);

  const expectedDigestPath = path.resolve(__dirname, '../src/rules/expected-digest.txt');
  if (fs.existsSync(expectedDigestPath)) {
    const expected = fs.readFileSync(expectedDigestPath, 'utf8').trim();
    assert.equal(digest, expected, 'Registry digest must equal expected-digest.txt');
  }

  // Schema validation rejects invalid rule definitions
  assert.throws(
    () => validateRuleDef('tax.gst.json', { $schema: 'test', version: '1.0.0', regime: 'INVALID', slabs: [] }),
    /regime must be 'INDIA' or 'GST'/
  );

  assert.throws(
    () => validateRuleDef('ledger-groups.json', { $schema: 'test', version: '1.0.0', groups: [] }),
    /groups must be a non-empty array/
  );

  assert.throws(
    () => validateRuleDef('voucher-types.json', { $schema: 'test', version: '1.0.0', voucher_types: [{ internal_key: 'SALES' }] }),
    /missing required voucher type/
  );

  // Registry rejects invalid rule when validation requested (§4.4)
  const reg = new core.tdl.RuleRegistry();
  assert.throws(
    () => reg.register('tax.gst', { $schema: 'test', version: '1.0.0', regime: 'INVALID', slabs: [] }, { validate: true }),
    /regime must be 'INDIA' or 'GST'/
  );
});

test('Stock Valuation: Moving Weighted Average and FIFO', () => {
  const engine = new core.StockValuationEngine();

  // Buy 10 units @ 100
  const r1 = engine.recordInward('SKU1', 1, 0, 10, 100, '2026-06-01', 1);
  assert.equal(r1.valuation_rate, 100);
  assert.equal(r1.balance_qty, 10);
  assert.equal(r1.balance_value, 1000);

  // Buy 10 units @ 200 -> Average should be (1000 + 2000)/20 = 150
  const r2 = engine.recordInward('SKU1', 1, 0, 10, 200, '2026-06-02', 2);
  assert.equal(r2.valuation_rate, 150);
  assert.equal(r2.balance_qty, 20);
  assert.equal(r2.balance_value, 3000);

  // Issue 5 units
  const r3 = engine.recordOutward('SKU1', 1, 0, 5, '2026-06-03', 3);
  assert.equal(r3.cost_of_goods, 750);
  assert.equal(r3.balance_qty, 15);
  assert.equal(r3.balance_value, 2250);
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
      cess_total: 0,
      items: [
        {
          hsn_code: '8471',
          description: 'Laptop',
          quantity: 1,
          rate: 10000,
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

  const gstr1 = core.generateGstr1({
    gstin: '27AAAAA0000A1Z5',
    fp: '062026',
    vouchers
  });

  assert.equal(gstr1.gstin, '27AAAAA0000A1Z5');
  assert.equal(gstr1.b2b.length, 1);
  assert.equal(gstr1.b2b[0].ctin, '27ABCDE1234F1Z5');

  const csv = core.exportGstr1Csv(gstr1);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM for Excel compatibility');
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
  assert.equal(gstr3b.table_3_1.a.txval, 50000);
  assert.equal(gstr3b.table_3_1.a.camt, 4500);
  assert.equal(gstr3b.table_4.a.all_other.camt, 2700);
  assert.equal(gstr3b.table_4.c.camt, 2700);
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
  assert.equal(report.summary.matched_count, 1);
  assert.equal(report.summary.missing_in_2a_count, 1);
  assert.equal(report.summary.itc_at_risk_unfiled, 900);
});

test('E-way bill validity duration calculation and validation', () => {
  assert.deepEqual(core.calculateValidityDuration(40), { days: 1, hours: 24, isOdc: false, kmPerDay: 200 });
  assert.deepEqual(core.calculateValidityDuration(90), { days: 1, hours: 24, isOdc: false, kmPerDay: 200 });
  assert.deepEqual(core.calculateValidityDuration(180), { days: 1, hours: 24, isOdc: false, kmPerDay: 200 });
  assert.deepEqual(core.calculateValidityDuration(350), { days: 2, hours: 48, isOdc: false, kmPerDay: 200 });

  assert.equal(core.validateVehicleNumber('MH12AB1234').valid, true);
  assert.equal(core.validateVehicleNumber('invalid vehicle').valid, false);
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
  assert.equal(result.statement.accountNumber, '9876543210');
  assert.equal(result.statement.openingBalance, 50000);
  assert.equal(result.statement.closingBalance, 65000);
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].credit, 15000);
  assert.equal(result.lines[0].debit, 0);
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
  assert.equal(ledgers.length, 1);
  assert.equal(ledgers[0].name, 'Customer A');
  assert.equal(ledgers[0].kind, 'RECEIVABLE');
  assert.equal(ledgers[0].opening_balance, 12500.50);

  const exported = core.exportLedgersToXml(ledgers);
  assert.ok(exported.includes('<LEDGER Name="Customer A"'));
  assert.ok(exported.includes('<OPENINGBALANCE>12500.5</OPENINGBALANCE>'));
});
