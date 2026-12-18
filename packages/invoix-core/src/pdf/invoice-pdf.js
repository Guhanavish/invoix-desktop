'use strict';

/**
 * Canonical A4 Minimal Invoice & e-Way Bill Annexure Document Builder
 *
 * Pure JS (zero Node APIs, zero DOM APIs) so Electron main process (`pdfmake`
 * Printer) and Web browser (`pdfmake/build/pdfmake.js`) generate identical
 * A4 PDF structures from the saved invoice facts and theme tokens.
 */

const INR_SYMBOL = '\u20B9';

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function formatNum(num, decimals = 2) {
  if (num === null || num === undefined || num === '') return '0.00';
  const n = Number(num);
  if (!Number.isFinite(n)) return '0.00';
  return n.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtMoney(num) {
  const n = Number(num) || 0;
  if (n < 0) return `-${INR_SYMBOL}${formatNum(Math.abs(n))}`;
  return `${INR_SYMBOL}${formatNum(n)}`;
}

function fmtSignedMoney(num) {
  const n = Number(num) || 0;
  if (n > 0) return `+${INR_SYMBOL}${formatNum(n)}`;
  if (n < 0) return `-${INR_SYMBOL}${formatNum(Math.abs(n))}`;
  return `${INR_SYMBOL}0.00`;
}

function fmtDate(val) {
  if (!val) return '';
  const str = String(val).trim();
  if (!str) return '';
  // Preserve time component when present (e.g. "2026-11-24 14:32:10" or ISO)
  const spaceMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](.+))?$/);
  if (spaceMatch) {
    const [, y, m, d, time] = spaceMatch;
    return time ? `${d}-${m}-${y} ${time}` : `${d}-${m}-${y}`;
  }
  return str;
}

function nonEmpty(val) {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  return s;
}

function groupQuantitiesByUnit(items = []) {
  const map = new Map();
  for (const it of items) {
    const qty = Number(it.quantity) || 0;
    const unit = nonEmpty(it.unit) || 'Nos';
    map.set(unit, round2((map.get(unit) || 0) + qty));
  }
  return Array.from(map.entries()).map(([unit, qty]) => ({ unit, qty }));
}

function computeTaxSummaryGroups(items = [], forceInterState = null) {
  const groups = new Map();
  for (const it of items) {
    const taxable = round2(it.taxable_value);
    const cgst = round2(it.cgst);
    const sgst = round2(it.sgst);
    const igst = round2(it.igst);
    const cess = round2(it.cess);
    const hasInter = forceInterState !== null ? Boolean(forceInterState) : (igst > 0 || (Number(it.igst_rate) || 0) > 0);
    const rate = round2(it.gst_rate);
    const cgstRate = hasInter ? 0 : (it.cgst_rate != null ? Number(it.cgst_rate) : round2(rate / 2));
    const sgstRate = hasInter ? 0 : (it.sgst_rate != null ? Number(it.sgst_rate) : round2(rate / 2));
    const igstRate = hasInter ? (it.igst_rate != null ? Number(it.igst_rate) : rate) : 0;
    const cessRate = Number(it.cess_rate) || 0;
    const hsn = nonEmpty(it.hsn_code) || '—';
    const key = `${hsn}|${hasInter ? 'I' : 'L'}|${cgstRate}|${sgstRate}|${igstRate}|${cessRate}`;

    if (!groups.has(key)) {
      groups.set(key, {
        hsn,
        isInter: hasInter,
        gstRate: rate,
        cgstRate,
        sgstRate,
        igstRate,
        cessRate,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        cess: 0,
        totalTax: 0,
      });
    }
    const g = groups.get(key);
    g.taxable = round2(g.taxable + taxable);
    g.cgst = round2(g.cgst + cgst);
    g.sgst = round2(g.sgst + sgst);
    g.igst = round2(g.igst + igst);
    g.cess = round2(g.cess + cess);
    g.totalTax = round2(g.cgst + g.sgst + g.igst + g.cess);
  }
  return Array.from(groups.values());
}

function buildEffectiveAddresses(invoice = {}, company = {}) {
  const isPurchase = invoice.type === 'Purchase';

  // Legacy fallback notice: only if historical bill_from_address & bill_from_name were absent
  const hasBillFromSnap = Boolean(nonEmpty(invoice.bill_from_address) || nonEmpty(invoice.bill_from_name));
  const hasBillToSnap = Boolean(nonEmpty(invoice.bill_to_address) || nonEmpty(invoice.bill_to_name));

  let billFromLines = [];
  if (nonEmpty(invoice.bill_from_address)) {
    billFromLines = invoice.bill_from_address.split('\n').map((l) => l.trim()).filter(Boolean);
  } else if (!isPurchase) {
    const cityPin = [nonEmpty(company.city), nonEmpty(invoice.bill_from_pincode || company.pincode)].filter(Boolean).join(' - ');
    const stName = nonEmpty(invoice.bill_from_state || company.state);
    const stCode = invoice.bill_from_state_code || company.state_code || '';
    const gst = nonEmpty(invoice.bill_from_gstin || company.gstin);
    const phones = [nonEmpty(invoice.bill_from_phone || company.phone), nonEmpty(invoice.bill_from_alt_phone || company.alt_phone)].filter(Boolean).join(', ');
    billFromLines = [
      nonEmpty(invoice.bill_from_name || company.name),
      nonEmpty(company.address),
      [nonEmpty(company.locality), nonEmpty(company.district)].filter(Boolean).join(', '),
      cityPin,
      stName ? `State: ${stName}${stCode ? ` (${stCode})` : ''}` : '',
      gst ? `GSTIN: ${gst}` : '',
      phones ? `Tel: ${phones}` : '',
      nonEmpty(invoice.bill_from_email || company.email),
    ].filter(Boolean);
  } else {
    const cityPin = [nonEmpty(invoice.customer_city), nonEmpty(invoice.customer_pincode)].filter(Boolean).join(' - ');
    billFromLines = [
      nonEmpty(invoice.customer_name),
      nonEmpty(invoice.customer_address),
      cityPin,
      nonEmpty(invoice.customer_state) ? `State: ${invoice.customer_state}${invoice.customer_state_code ? ` (${invoice.customer_state_code})` : ''}` : '',
      nonEmpty(invoice.customer_gstin) ? `GSTIN: ${invoice.customer_gstin}` : '',
      nonEmpty(invoice.customer_phone) ? `Tel: ${invoice.customer_phone}` : '',
    ].filter(Boolean);
  }

  let billToLines = [];
  if (nonEmpty(invoice.bill_to_address)) {
    billToLines = invoice.bill_to_address.split('\n').map((l) => l.trim()).filter(Boolean);
  } else if (isPurchase) {
    billToLines = [
      nonEmpty(company.name),
      nonEmpty(company.address),
      [nonEmpty(company.city), nonEmpty(company.pincode)].filter(Boolean).join(' - '),
      nonEmpty(company.state) ? `State: ${company.state}${company.state_code ? ` (${company.state_code})` : ''}` : '',
      nonEmpty(company.gstin) ? `GSTIN: ${company.gstin}` : '',
    ].filter(Boolean);
  } else {
    const cityPin = [nonEmpty(invoice.bill_to_city || invoice.customer_city), nonEmpty(invoice.bill_to_pincode || invoice.customer_pincode)].filter(Boolean).join(' - ');
    const stName = nonEmpty(invoice.bill_to_state || invoice.customer_state);
    const stCode = invoice.bill_to_state_code || invoice.customer_state_code || '';
    const gst = nonEmpty(invoice.bill_to_gstin || invoice.customer_gstin);
    billToLines = [
      nonEmpty(invoice.bill_to_name || invoice.customer_name),
      nonEmpty(invoice.customer_address),
      nonEmpty(invoice.bill_to_district) ? invoice.bill_to_district : '',
      cityPin,
      stName ? `State: ${stName}${stCode ? ` (${stCode})` : ''}` : '',
      gst ? `GSTIN: ${gst}` : 'GSTIN: URP',
      nonEmpty(invoice.bill_to_phone || invoice.customer_phone) ? `Tel: ${invoice.bill_to_phone || invoice.customer_phone}` : '',
    ].filter(Boolean);
  }

  const hasDistinctDispatch = Boolean(
    nonEmpty(invoice.dispatch_from_address) ||
    (invoice.dispatch_same_as_bill_from === 0 && (nonEmpty(invoice.dispatch_from_name) || nonEmpty(invoice.dispatch_from_gstin)))
  );
  const dispatchFromLines = hasDistinctDispatch
    ? [
        nonEmpty(invoice.dispatch_from_name),
        ...nonEmpty(invoice.dispatch_from_address).split('\n').map((l) => l.trim()).filter(Boolean),
        [nonEmpty(invoice.dispatch_from_city), nonEmpty(invoice.dispatch_from_district)].filter(Boolean).join(', '),
        [nonEmpty(invoice.dispatch_from_state), invoice.dispatch_from_state_code ? `(${invoice.dispatch_from_state_code})` : '', nonEmpty(invoice.dispatch_from_pincode)].filter(Boolean).join(' '),
        nonEmpty(invoice.dispatch_from_gstin) ? `GSTIN: ${invoice.dispatch_from_gstin}` : '',
      ].filter(Boolean)
    : [];

  const hasDistinctShip = Boolean(
    nonEmpty(invoice.ship_to_address) ||
    (invoice.ship_same_as_bill_to === 0 && (nonEmpty(invoice.ship_to_name) || nonEmpty(invoice.ship_to_gstin)))
  );
  const shipToLines = hasDistinctShip
    ? [
        nonEmpty(invoice.ship_to_name),
        ...nonEmpty(invoice.ship_to_address).split('\n').map((l) => l.trim()).filter(Boolean),
        [nonEmpty(invoice.ship_to_city), nonEmpty(invoice.ship_to_district)].filter(Boolean).join(', '),
        [nonEmpty(invoice.ship_to_state), invoice.ship_to_state_code ? `(${invoice.ship_to_state_code})` : '', nonEmpty(invoice.ship_to_pincode)].filter(Boolean).join(' '),
        nonEmpty(invoice.ship_to_gstin) ? `GSTIN: ${invoice.ship_to_gstin}` : '',
      ].filter(Boolean)
    : [];

  // Deduplicate identical consecutive lines when name was included both in *_name and *_address[0]
  const dedupeLines = (lines) => {
    const out = [];
    for (const line of lines) {
      if (!out.includes(line)) out.push(line);
    }
    return out;
  };

  return {
    billFromName: nonEmpty(invoice.bill_from_name) || billFromLines[0] || (isPurchase ? nonEmpty(invoice.customer_name) : nonEmpty(company.name)),
    billFromGstin: nonEmpty(invoice.bill_from_gstin) || (isPurchase ? nonEmpty(invoice.customer_gstin) : nonEmpty(company.gstin)),
    billFromState: nonEmpty(invoice.bill_from_state) || (isPurchase ? nonEmpty(invoice.customer_state) : nonEmpty(company.state)),
    billFromStateCode: invoice.bill_from_state_code || (isPurchase ? invoice.customer_state_code : company.state_code) || '',
    billFromLines: dedupeLines(billFromLines),
    dispatchFromLines: dedupeLines(dispatchFromLines),
    hasDistinctDispatch,
    billToName: nonEmpty(invoice.bill_to_name) || billToLines[0] || (isPurchase ? nonEmpty(company.name) : nonEmpty(invoice.customer_name)),
    billToGstin: nonEmpty(invoice.bill_to_gstin) || (isPurchase ? nonEmpty(company.gstin) : nonEmpty(invoice.customer_gstin)),
    billToState: nonEmpty(invoice.bill_to_state) || (isPurchase ? nonEmpty(company.state) : nonEmpty(invoice.customer_state)),
    billToStateCode: invoice.bill_to_state_code || (isPurchase ? company.state_code : invoice.customer_state_code) || '',
    billToLines: dedupeLines(billToLines),
    shipToLines: dedupeLines(shipToLines),
    hasDistinctShip,
    legacyMasterFallback: !hasBillFromSnap || !hasBillToSnap,
  };
}

function buildQrNode(qrPayload, fit = 68) {
  const q = nonEmpty(qrPayload);
  if (!q) return null;
  if (q.startsWith('data:image/')) {
    return { image: q, width: fit, height: fit };
  }
  return { qr: q, fit };
}

function resolveSellerBank(invoice = {}, company = {}) {
  const isPurchase = invoice.type === 'Purchase';
  const hasSnap = Boolean(nonEmpty(invoice.seller_bank_name) || nonEmpty(invoice.seller_bank_account) || nonEmpty(invoice.seller_bank_ifsc));
  if (hasSnap) {
    return {
      holder: nonEmpty(invoice.seller_bank_holder),
      bankName: nonEmpty(invoice.seller_bank_name),
      account: nonEmpty(invoice.seller_bank_account),
      branch: nonEmpty(invoice.seller_bank_branch),
      ifsc: nonEmpty(invoice.seller_bank_ifsc),
    };
  }
  // Strict rule: Sales bills NEVER fall back to customer bank; only legacy Sales rows fall back to company bank.
  if (!isPurchase) {
    return {
      holder: nonEmpty(company.bank_account_holder || company.name),
      bankName: nonEmpty(company.bank_name),
      account: nonEmpty(company.bank_account),
      branch: nonEmpty(company.bank_branch),
      ifsc: nonEmpty(company.bank_ifsc),
    };
  }
  return null;
}

function defaultSections() {
  return [
    { id: 'header', visible: true },
    { id: 'billTo', visible: true },
    { id: 'shipping', visible: true },
    { id: 'items', visible: true },
    { id: 'totals', visible: true },
    { id: 'words', visible: true },
    { id: 'tax', visible: true },
    { id: 'bank', visible: true },
    { id: 'declaration', visible: true },
    { id: 'notes', visible: true },
    { id: 'footer', visible: true },
  ];
}

/**
 * Build a pure pdfmake documentDefinition object from saved facts.
 */
function buildInvoicePdfDefinition({
  invoice = {},
  company = {},
  items = [],
  ewayBill = null,
  theme = null,
  themeColors: tcInput = null,
  logoBase64 = null,
  defaultFont = 'Roboto',
  includeAnnexure = null,
} = {}) {
  const effectiveEway = ewayBill || invoice.eway_bill || null;
  const isPurchase = invoice.type === 'Purchase';
  const docTitle = isPurchase ? 'PURCHASE BILL' : 'TAX INVOICE';

  const ink = '#111827';
  const subInk = '#374151';
  const mutedInk = '#6B7280';
  const lineColor = '#D1D5DB';
  const faintBg = '#F9FAFB';
  const accent = (tcInput && tcInput.title) || '#111827';
  const ruleColor = (tcInput && tcInput.rule) || lineColor;

  const sections = (theme && Array.isArray(theme.sections) && theme.sections.length)
    ? theme.sections
    : defaultSections();
  const isVisible = (id) => {
    if (id === 'header' || id === 'billTo' || id === 'items' || id === 'totals') return true;
    const s = sections.find((x) => x.id === id);
    return !s || s.visible !== false;
  };
  const showHsn = theme ? theme.showHsn !== false : true;
  const showUnit = theme ? theme.showUnit !== false : true;
  const showDiscount = theme ? theme.showDiscount !== false : true;
  const logoPos = (theme && theme.logoPosition) || 'left';

  const addrs = buildEffectiveAddresses(invoice, company);

  const logoNode = logoBase64 && logoPos !== 'none'
    ? { image: logoBase64, width: 52, height: 52 }
    : null;

  const eInvIrn = nonEmpty(invoice.irn || invoice.einvoice_irn);
  const eInvAckNo = nonEmpty(invoice.ack_no || invoice.einvoice_ack_no);
  const eInvAckDate = nonEmpty(invoice.ack_date || invoice.einvoice_ack_date);
  const eInvQrNode = buildQrNode(invoice.signed_qr || invoice.einvoice_qr_text, 64);

  const sellerHeaderStack = [
    { text: addrs.billFromLines[0] || nonEmpty(company.name) || 'Seller', style: 'sellerName' },
    ...addrs.billFromLines.slice(1).map((line) => ({ text: line, style: 'mutedLine' })),
  ];

  const docMetaRows = [
    ['Document', docTitle],
    ['Invoice No', nonEmpty(invoice.invoice_no) || '—'],
    ['Date', fmtDate(invoice.invoice_date) || '—'],
    nonEmpty(invoice.supply_type) ? ['Supply Type', invoice.supply_type] : null,
    nonEmpty(invoice.place_of_supply) ? ['Place of Supply', String(invoice.place_of_supply)] : null,
    invoice.is_reverse_charge ? ['Reverse Charge', 'Yes'] : null,
    nonEmpty(effectiveEway?.eway_bill_no || invoice.eway_bill_no) ? ['e-Way Bill No', nonEmpty(effectiveEway?.eway_bill_no || invoice.eway_bill_no)] : null,
    nonEmpty(invoice.due_date) ? ['Due Date', fmtDate(invoice.due_date)] : null,
  ].filter(Boolean);

  const secHeader = [];
  if (logoCenter(logoNode, logoPos)) {
    secHeader.push({ ...logoNode, alignment: 'center', margin: [0, 0, 0, 6] });
  }
  secHeader.push({
    columns: [
      {
        width: '*',
        stack: [
          ...(logoNode && logoPos === 'left'
            ? [{ columns: [{ width: 60, stack: [logoNode] }, { width: '*', stack: sellerHeaderStack }], columnGap: 8 }]
            : sellerHeaderStack),
        ],
      },
      {
        width: 215,
        stack: [
          ...(logoNode && logoPos === 'right' ? [{ ...logoNode, alignment: 'right', margin: [0, 0, 0, 4] }] : []),
          { text: docTitle, style: 'docHeading', color: accent, alignment: 'right', margin: [0, 0, 0, 4] },
          {
            table: {
              widths: [78, '*'],
              body: docMetaRows.map(([k, v]) => [
                { text: k, style: 'kvLabel', border: [false, false, false, false] },
                { text: v, style: 'kvValue', alignment: 'right', border: [false, false, false, false] },
              ]),
            },
            layout: { paddingTop: () => 1.5, paddingBottom: () => 1.5, paddingLeft: () => 0, paddingRight: () => 0 },
          },
        ],
      },
    ],
    columnGap: 14,
    margin: [0, 0, 0, 6],
  });

  if (eInvIrn || eInvAckNo || eInvAckDate || eInvQrNode) {
    secHeader.push({
      table: {
        widths: eInvQrNode ? ['*', 72] : ['*'],
        body: [[
          {
            stack: [
              { text: 'e-INVOICE PARTICULARS', style: 'sectionLabel', margin: [0, 0, 0, 2] },
              ...(eInvIrn ? [{ text: [{ text: 'IRN: ', bold: true }, { text: eInvIrn }], fontSize: 7.5, color: ink }] : []),
              ...((eInvAckNo || eInvAckDate) ? [{
                text: [
                  eInvAckNo ? `Ack No: ${eInvAckNo}` : '',
                  eInvAckDate ? `Ack Date: ${fmtDate(eInvAckDate)}` : '',
                ].filter(Boolean).join('   |   '),
                fontSize: 7.5,
                color: subInk,
                margin: [0, 1, 0, 0],
              }] : []),
            ],
            margin: [6, 4, 6, 4],
          },
          ...(eInvQrNode ? [{ ...eInvQrNode, alignment: 'center', margin: [2, 3, 2, 3] }] : []),
        ]],
      },
      layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
      margin: [0, 0, 0, 8],
    });
  } else {
    secHeader.push({
      canvas: [{ type: 'line', x1: 0, y1: 0, x2: 539, y2: 0, lineWidth: 1, lineColor: ruleColor }],
      margin: [0, 0, 0, 8],
    });
  }

  // Address Roles block
  const secBillTo = [
    {
      table: {
        widths: ['50%', '50%'],
        body: [
          [
            {
              stack: [
                { text: isPurchase ? 'BILLED TO (BUYER)' : 'BILL TO (BUYER)', style: 'sectionLabel', margin: [0, 0, 0, 3] },
                ...addrs.billToLines.map((line, idx) => ({
                  text: line,
                  bold: idx === 0,
                  fontSize: idx === 0 ? 9.5 : 8,
                  color: idx === 0 ? ink : subInk,
                  margin: [0, 0, 0, 1],
                })),
              ],
              margin: [6, 5, 6, 5],
            },
            {
              stack: [
                { text: 'CONSIGNEE / SHIP TO', style: 'sectionLabel', margin: [0, 0, 0, 3] },
                ...(addrs.hasDistinctShip
                  ? addrs.shipToLines.map((line, idx) => ({
                      text: line,
                      bold: idx === 0,
                      fontSize: idx === 0 ? 9.5 : 8,
                      color: idx === 0 ? ink : subInk,
                      margin: [0, 0, 0, 1],
                    }))
                  : [{ text: 'Same as Bill To', italics: true, fontSize: 8.5, color: mutedInk }]),
                ...(addrs.hasDistinctDispatch
                  ? [
                      { text: 'DISPATCH FROM (BRANCH / ORIGIN)', style: 'sectionLabel', margin: [0, 6, 0, 2] },
                      ...addrs.dispatchFromLines.map((line, idx) => ({
                        text: line,
                        bold: idx === 0,
                        fontSize: 8,
                        color: subInk,
                        margin: [0, 0, 0, 1],
                      })),
                    ]
                  : [
                      { text: 'DISPATCH FROM', style: 'sectionLabel', margin: [0, 6, 0, 2] },
                      { text: 'Same as Bill From', italics: true, fontSize: 8, color: mutedInk },
                    ]),
              ],
              margin: [6, 5, 6, 5],
            },
          ],
        ],
      },
      layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
      margin: [0, 0, 0, 8],
    },
  ];

  // Compact Trade References & Dispatch section (only populated entries — zero grid of empty labels!)
  const refPairs = [
    nonEmpty(invoice.delivery_note_ref)
      ? ['Delivery Note', `${invoice.delivery_note_ref}${nonEmpty(invoice.delivery_note_date) ? ` (${fmtDate(invoice.delivery_note_date)})` : ''}`]
      : (nonEmpty(invoice.delivery_note_date) ? ['Delivery Note Date', fmtDate(invoice.delivery_note_date)] : null),
    nonEmpty(invoice.supplier_ref)
      ? ['Seller / Supplier Ref', `${invoice.supplier_ref}${nonEmpty(invoice.supplier_ref_date) ? ` (${fmtDate(invoice.supplier_ref_date)})` : ''}`]
      : (nonEmpty(invoice.supplier_ref_date) ? ['Seller Ref Date', fmtDate(invoice.supplier_ref_date)] : null),
    nonEmpty(invoice.other_references) ? ['Other References', invoice.other_references] : null,
    nonEmpty(invoice.buyers_order_no)
      ? ["Buyer's Order No", `${invoice.buyers_order_no}${nonEmpty(invoice.buyers_order_date) ? ` (${fmtDate(invoice.buyers_order_date)})` : ''}`]
      : (nonEmpty(invoice.buyers_order_date) ? ["Buyer's Order Date", fmtDate(invoice.buyers_order_date)] : null),
    nonEmpty(invoice.mode_terms_of_payment) ? ['Payment Terms', invoice.mode_terms_of_payment] : null,
    nonEmpty(invoice.dispatch_doc_no) ? ['Dispatch Doc No', invoice.dispatch_doc_no] : null,
    nonEmpty(invoice.dispatched_through) ? ['Dispatched Through', invoice.dispatched_through] : null,
    nonEmpty(invoice.destination) ? ['Destination', invoice.destination] : null,
    nonEmpty(invoice.bill_of_lading_no)
      ? ['Bill of Lading / LR-RR', `${invoice.bill_of_lading_no}${nonEmpty(invoice.bill_of_lading_date) ? ` (${fmtDate(invoice.bill_of_lading_date)})` : ''}`]
      : (nonEmpty(invoice.bill_of_lading_date) ? ['Bill of Lading Date', fmtDate(invoice.bill_of_lading_date)] : null),
    nonEmpty(invoice.vehicle_no) ? ['Vehicle No', invoice.vehicle_no] : null,
    nonEmpty(invoice.terms_of_delivery) ? ['Terms of Delivery', invoice.terms_of_delivery] : null,
  ].filter(Boolean);

  const secShipping = [];
  if (refPairs.length > 0) {
    const refRows = [];
    for (let i = 0; i < refPairs.length; i += 2) {
      const a = refPairs[i];
      const b = refPairs[i + 1];
      refRows.push([
        { text: [{ text: `${a[0]}: `, color: mutedInk, fontSize: 7.5 }, { text: a[1], bold: true, fontSize: 8, color: ink }], margin: [5, 3, 5, 3] },
        b
          ? { text: [{ text: `${b[0]}: `, color: mutedInk, fontSize: 7.5 }, { text: b[1], bold: true, fontSize: 8, color: ink }], margin: [5, 3, 5, 3] }
          : { text: '', margin: [5, 3, 5, 3] },
      ]);
    }
    secShipping.push({
      table: { widths: ['50%', '50%'], body: refRows },
      layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
      margin: [0, 0, 0, 8],
    });
  }

  // Items Table (repeats header cleanly on continuation pages, never breaks rows across page boundary)
  const hasAnyMrp = items.some((it) => nonEmpty(it.mrp_marginal));
  const hasAnyDiscount = showDiscount && (Number(invoice.discount_total) > 0 || items.some((it) => Number(it.discount_percent) > 0));

  const itemColsSpec = [
    { key: 'sn', label: '#', width: 18, align: 'center' },
    { key: 'desc', label: 'Description', width: '*', align: 'left' },
    ...(showHsn ? [{ key: 'hsn', label: 'HSN/SAC', width: 46, align: 'center' }] : []),
    ...(hasAnyMrp ? [{ key: 'mrp', label: 'MRP/Marg.', width: 52, align: 'right' }] : []),
    { key: 'qty', label: 'Qty', width: 44, align: 'right' },
    { key: 'rate', label: 'Rate', width: 52, align: 'right' },
    ...(hasAnyDiscount ? [{ key: 'disc', label: 'Disc%', width: 32, align: 'right' }] : []),
    { key: 'taxable', label: 'Taxable', width: 56, align: 'right' },
    { key: 'gst', label: 'GST', width: 32, align: 'right' },
    { key: 'total', label: 'Amount', width: 62, align: 'right' },
  ];

  const itemsBody = [
    itemColsSpec.map((c) => ({
      text: c.label,
      style: 'tblHeader',
      alignment: c.align,
      fillColor: faintBg,
      margin: [3, 4, 3, 4],
    })),
    ...items.map((it, idx) => {
      const extraMeta = [
        nonEmpty(it.item_notes),
        (nonEmpty(it.pack_count) || nonEmpty(it.pack_type)) ? `Pack: ${[nonEmpty(it.pack_count), nonEmpty(it.pack_type)].filter(Boolean).join(' ')}` : '',
        Number(it.net_weight) > 0 ? `Net Wt: ${it.net_weight}${nonEmpty(it.net_weight_unit) ? ` ${it.net_weight_unit}` : ''}` : '',
      ].filter(Boolean).join(' · ');

      const qtyText = `${formatNum(it.quantity, Number(it.quantity) % 1 === 0 ? 0 : 2)}${showUnit && nonEmpty(it.unit) ? ` ${it.unit}` : ''}`;
      const rateText = `${fmtMoney(it.rate)}${nonEmpty(it.rate_per_unit) ? ` / ${it.rate_per_unit}` : ''}`;

      const rowCells = {
        sn: { text: String(idx + 1), alignment: 'center', fontSize: 8, color: mutedInk },
        desc: extraMeta
          ? {
              stack: [
                { text: nonEmpty(it.description) || 'Item', bold: true, fontSize: 8.5, color: ink },
                { text: extraMeta, fontSize: 7.5, color: mutedInk, margin: [0, 1, 0, 0] },
              ],
            }
          : { text: nonEmpty(it.description) || 'Item', bold: true, fontSize: 8.5, color: ink },
        hsn: { text: nonEmpty(it.hsn_code) || '—', alignment: 'center', fontSize: 8 },
        mrp: { text: nonEmpty(it.mrp_marginal) || '—', alignment: 'right', fontSize: 7.5 },
        qty: { text: qtyText, alignment: 'right', fontSize: 8 },
        rate: { text: rateText, alignment: 'right', fontSize: 8 },
        disc: { text: Number(it.discount_percent) > 0 ? `${Number(it.discount_percent)}%` : '—', alignment: 'right', fontSize: 8 },
        taxable: { text: fmtMoney(it.taxable_value), alignment: 'right', fontSize: 8 },
        gst: { text: `${Number(it.gst_rate) || 0}%`, alignment: 'right', fontSize: 8 },
        total: { text: fmtMoney(it.total), alignment: 'right', bold: true, fontSize: 8.5, color: ink },
      };

      return itemColsSpec.map((c) => ({ ...rowCells[c.key], margin: [3, 4, 3, 4] }));
    }),
  ];

  const qtySummaryText = groupQuantitiesByUnit(items)
    .map((q) => `${formatNum(q.qty, q.qty % 1 === 0 ? 0 : 2)} ${q.unit}`)
    .join(', ');

  const secItems = [
    {
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: itemColsSpec.map((c) => c.width),
        body: itemsBody,
      },
      layout: {
        hLineColor: () => lineColor,
        vLineColor: () => lineColor,
        hLineWidth: (i) => (i === 0 || i === 1 || i === itemsBody.length ? 0.75 : 0.4),
        vLineWidth: () => 0.4,
      },
      margin: [0, 0, 0, 8],
    },
  ];

  // Totals & Amount in Words (kept unbreakable together)
  const taxableSum = round2((Number(invoice.sub_total) || 0) - (Number(invoice.discount_total) || 0));
  const summaryLines = [
    ['Total Quantity', qtySummaryText || '0'],
    ['Sub Total', fmtMoney(invoice.sub_total)],
    ...(showDiscount && Number(invoice.discount_total) > 0 ? [['Discount', `-${fmtMoney(invoice.discount_total)}`]] : []),
    ['Taxable Value', fmtMoney(taxableSum)],
    ...(Number(invoice.cgst_total) > 0 ? [['CGST', fmtMoney(invoice.cgst_total)]] : []),
    ...(Number(invoice.sgst_total) > 0 ? [['SGST', fmtMoney(invoice.sgst_total)]] : []),
    ...(Number(invoice.igst_total) > 0 ? [['IGST', fmtMoney(invoice.igst_total)]] : []),
    ...(Number(invoice.cess_total) > 0 ? [['Cess', fmtMoney(invoice.cess_total)]] : []),
    ...(Number(invoice.other_charges) !== 0 ? [[nonEmpty(invoice.other_charges_label) || 'Other Charges', fmtSignedMoney(invoice.other_charges)]] : []),
    ...(Number(invoice.round_off) !== 0 ? [['Round-Off', fmtSignedMoney(invoice.round_off)]] : []),
  ];

  const wordsStack = [];
  if (isVisible('words')) {
    wordsStack.push(
      { text: 'AMOUNT CHARGEABLE IN WORDS (INR)', style: 'sectionLabel', margin: [0, 0, 0, 2] },
      { text: nonEmpty(invoice.amount_in_words) || '—', italics: true, bold: true, fontSize: 8.5, color: ink, margin: [0, 0, 0, 6] }
    );
    if (nonEmpty(invoice.tax_amount_in_words)) {
      wordsStack.push(
        { text: 'TAX AMOUNT IN WORDS (INR)', style: 'sectionLabel', margin: [0, 0, 0, 2] },
        { text: invoice.tax_amount_in_words, italics: true, fontSize: 8, color: subInk, margin: [0, 0, 0, 4] }
      );
    }
  }
  if (invoice.is_reverse_charge) {
    wordsStack.push({ text: 'Tax Payable on Reverse Charge: Yes', bold: true, fontSize: 8, color: accent });
  }
  if (invoice.e_and_oe !== 0) {
    wordsStack.push({ text: 'E. & O.E.', bold: true, fontSize: 7.5, color: mutedInk, margin: [0, 4, 0, 0] });
  }

  const secTotals = [
    {
      unbreakable: true,
      table: {
        widths: ['*', 220],
        body: [[
          { stack: wordsStack.length ? wordsStack : [{ text: '' }], margin: [6, 5, 6, 5] },
          {
            stack: [
              ...summaryLines.map(([lbl, val]) => ({
                columns: [
                  { text: lbl, fontSize: 8, color: subInk, width: '*' },
                  { text: val, fontSize: 8, bold: true, alignment: 'right', color: ink, width: 'auto' },
                ],
                margin: [0, 0, 0, 2.5],
              })),
              { canvas: [{ type: 'line', x1: 0, y1: 2, x2: 206, y2: 2, lineWidth: 1, lineColor: ink }], margin: [0, 2, 0, 4] },
              {
                columns: [
                  { text: 'GRAND TOTAL', fontSize: 10, bold: true, color: accent, width: '*' },
                  { text: fmtMoney(invoice.grand_total), fontSize: 11, bold: true, alignment: 'right', color: accent, width: 'auto' },
                ],
              },
            ],
            fillColor: faintBg,
            margin: [7, 5, 7, 5],
          },
        ]],
      },
      layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
      margin: [0, 0, 0, 8],
    },
  ];

  // Tax Summary Group Table (Row 12)
  const isInterOverall = Number(invoice.igst_total) > 0 && Number(invoice.cgst_total) === 0;
  const taxGroups = computeTaxSummaryGroups(items, items.some((x) => Number(x.igst) > 0) || isInterOverall ? null : false);
  const hasCessGroup = taxGroups.some((g) => g.cess > 0);
  const secTax = [];
  if (taxGroups.length > 0) {
    const useInterCols = taxGroups.some((g) => g.isInter);
    const useIntraCols = taxGroups.some((g) => !g.isInter);
    const taxHead = [
      { text: 'HSN/SAC', style: 'tblHeader', fillColor: faintBg },
      { text: 'Taxable', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
      ...(useIntraCols
        ? [
            { text: 'CGST %', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
            { text: 'CGST Amt', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
            { text: 'SGST %', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
            { text: 'SGST Amt', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
          ]
        : []),
      ...(useInterCols
        ? [
            { text: 'IGST %', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
            { text: 'IGST Amt', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
          ]
        : []),
      ...(hasCessGroup ? [{ text: 'Cess', style: 'tblHeader', alignment: 'right', fillColor: faintBg }] : []),
      { text: 'Total Tax', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
    ];
    const taxBody = [
      taxHead.map((cell) => ({ ...cell, margin: [3, 3, 3, 3] })),
      ...taxGroups.map((g) => [
        { text: g.hsn, fontSize: 7.5 },
        { text: fmtMoney(g.taxable), alignment: 'right', fontSize: 7.5 },
        ...(useIntraCols
          ? [
              { text: g.isInter ? '—' : `${g.cgstRate}%`, alignment: 'right', fontSize: 7.5 },
              { text: fmtMoney(g.cgst), alignment: 'right', fontSize: 7.5 },
              { text: g.isInter ? '—' : `${g.sgstRate}%`, alignment: 'right', fontSize: 7.5 },
              { text: fmtMoney(g.sgst), alignment: 'right', fontSize: 7.5 },
            ]
          : []),
        ...(useInterCols
          ? [
              { text: g.isInter ? `${g.igstRate}%` : '—', alignment: 'right', fontSize: 7.5 },
              { text: fmtMoney(g.igst), alignment: 'right', fontSize: 7.5 },
            ]
          : []),
        ...(hasCessGroup ? [{ text: fmtMoney(g.cess), alignment: 'right', fontSize: 7.5 }] : []),
        { text: fmtMoney(g.totalTax), alignment: 'right', bold: true, fontSize: 7.5 },
      ].map((c) => ({ ...c, margin: [3, 2.5, 3, 2.5] }))),
      [
        { text: 'Total', bold: true, fontSize: 8 },
        { text: fmtMoney(taxGroups.reduce((s, g) => s + g.taxable, 0)), alignment: 'right', bold: true, fontSize: 8 },
        ...(useIntraCols
          ? [
              { text: '', fontSize: 7.5 },
              { text: fmtMoney(taxGroups.reduce((s, g) => s + g.cgst, 0)), alignment: 'right', bold: true, fontSize: 8 },
              { text: '', fontSize: 7.5 },
              { text: fmtMoney(taxGroups.reduce((s, g) => s + g.sgst, 0)), alignment: 'right', bold: true, fontSize: 8 },
            ]
          : []),
        ...(useInterCols
          ? [
              { text: '', fontSize: 7.5 },
              { text: fmtMoney(taxGroups.reduce((s, g) => s + g.igst, 0)), alignment: 'right', bold: true, fontSize: 8 },
            ]
          : []),
        ...(hasCessGroup ? [{ text: fmtMoney(taxGroups.reduce((s, g) => s + g.cess, 0)), alignment: 'right', bold: true, fontSize: 8 }] : []),
        { text: fmtMoney(taxGroups.reduce((s, g) => s + g.totalTax, 0)), alignment: 'right', bold: true, fontSize: 8 },
      ].map((c) => ({ ...c, fillColor: faintBg, margin: [3, 3, 3, 3] })),
    ];
    secTax.push({
      unbreakable: true,
      stack: [
        { text: 'TAX SUMMARY', style: 'sectionLabel', margin: [0, 0, 0, 3] },
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            widths: taxHead.map((_, i) => (i === 0 ? 50 : '*')),
            body: taxBody,
          },
          layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
        },
      ],
      margin: [0, 0, 0, 8],
    });
  }

  // Bank Details (Seller only on Sales!) & Closing Matter (Row 13 & Row 14)
  const bank = resolveSellerBank(invoice, company);
  const bankRows = bank
    ? [
        bank.holder ? ['A/c Holder', bank.holder] : null,
        bank.bankName ? ['Bank Name', bank.bankName] : null,
        bank.account ? ['Account No', bank.account] : null,
        (bank.branch || bank.ifsc)
          ? ['Branch & IFSC', [bank.branch, bank.ifsc ? `IFSC: ${bank.ifsc}` : ''].filter(Boolean).join(' · ')]
          : null,
      ].filter(Boolean)
    : [];

  const secBank = [];
  if (bankRows.length > 0) {
    secBank.push({
      unbreakable: true,
      table: {
        widths: ['*'],
        body: [[{
          stack: [
            { text: "SELLER'S BANK DETAILS", style: 'sectionLabel', margin: [0, 0, 0, 3] },
            ...bankRows.map(([k, v]) => ({ text: `${k}: ${v}`, fontSize: 8, color: subInk, margin: [0, 0, 0, 1.5] })),
          ],
          fillColor: faintBg,
          margin: [6, 4, 6, 4],
        }]],
      },
      layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
      margin: [0, 0, 0, 8],
    });
  }

  const declText = nonEmpty(invoice.declaration_text)
    || nonEmpty(company.declaration_text)
    || 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.';
  const secDeclaration = [
    {
      stack: [
        { text: 'DECLARATION', style: 'sectionLabel', margin: [0, 0, 0, 2] },
        { text: declText, fontSize: 7.5, color: subInk },
      ],
      margin: [0, 0, 0, 6],
    },
  ];

  const notesText = nonEmpty(invoice.notes) || nonEmpty(theme?.customNotes);
  const termsText = nonEmpty(invoice.terms) || nonEmpty(theme?.customTerms);
  const secNotes = notesText
    ? [{ text: [{ text: 'Notes: ', bold: true, fontSize: 8 }, { text: notesText, fontSize: 8, color: subInk }], margin: [0, 0, 0, 6] }]
    : [];

  const jurisdiction = nonEmpty(invoice.jurisdiction_text) || nonEmpty(company.jurisdiction_text);
  const compNote = nonEmpty(invoice.computer_generated_note) || nonEmpty(company.computer_generated_note) || 'This is a computer-generated invoice.';
  const sigName = nonEmpty(invoice.authorised_signatory) || nonEmpty(company.authorised_signatory);
  const sigDesig = nonEmpty(invoice.signatory_designation) || nonEmpty(company.signatory_designation);
  const sigLabel = nonEmpty(theme?.signatureLabel) || 'Authorised Signatory';

  const secFooter = [
    {
      unbreakable: true,
      table: {
        widths: ['58%', '42%'],
        body: [[
          {
            stack: [
              ...(termsText ? [{ text: 'TERMS & CONDITIONS', style: 'sectionLabel', margin: [0, 0, 0, 2] }, { text: termsText, fontSize: 7.5, color: subInk }] : [{ text: '' }]),
            ],
            margin: [6, 5, 6, 5],
          },
          {
            stack: [
              { text: `for ${addrs.billFromName || 'Issuer'}`, bold: true, fontSize: 8.5, alignment: 'right', color: ink, margin: [0, 0, 0, 20] },
              ...(sigName ? [{ text: sigName, bold: true, fontSize: 8, alignment: 'right', color: ink }] : []),
              ...(sigDesig ? [{ text: sigDesig, fontSize: 7.5, alignment: 'right', color: mutedInk }] : []),
              { text: sigLabel, fontSize: 7.5, alignment: 'right', color: subInk, margin: [0, 2, 0, 0] },
            ],
            margin: [6, 5, 6, 5],
          },
        ]],
      },
      layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
      margin: [0, 0, 0, 6],
    },
    {
      text: [
        jurisdiction ? (/jurisdiction/i.test(jurisdiction) ? (jurisdiction.toLowerCase().startsWith('subject') ? jurisdiction : `Subject to ${jurisdiction}`) : `Subject to ${jurisdiction} Jurisdiction`) : '',
        compNote,
        invoice.e_and_oe !== 0 ? 'E. & O.E.' : '',
      ].filter(Boolean).join('   ·   '),
      alignment: 'center',
      fontSize: 7.5,
      color: mutedInk,
      margin: [0, 2, 0, 0],
    },
  ];

  const sectionBlocks = {
    header: secHeader,
    billTo: secBillTo,
    shipping: secShipping,
    items: secItems,
    totals: secTotals,
    words: [], // Rendered cleanly inside secTotals to remain unbroken with Grand Total
    tax: secTax,
    bank: secBank,
    declaration: secDeclaration,
    notes: secNotes,
    footer: secFooter,
  };

  const content = [];
  for (const s of sections) {
    if (!isVisible(s.id)) continue;
    const block = sectionBlocks[s.id];
    if (Array.isArray(block) && block.length > 0) {
      content.push(...block);
    }
  }

  // Optional Page 2+: e-Way Bill Annexure (only when enabled AND data exists — never emits a blank page)
  const ewbNo = nonEmpty(effectiveEway?.eway_bill_no || invoice.eway_bill_no);
  const ewbDate = nonEmpty(effectiveEway?.eway_bill_date || invoice.eway_bill_date);
  const ewbValidFrom = nonEmpty(effectiveEway?.valid_from);
  const ewbValidTo = nonEmpty(effectiveEway?.valid_to);
  const ewbGenBy = nonEmpty(effectiveEway?.generated_by);
  const ewbMode = nonEmpty(effectiveEway?.transport_mode);
  const ewbDist = effectiveEway?.distance ? `${effectiveEway.distance} ${nonEmpty(effectiveEway.distance_unit) || 'KM'}` : '';
  const ewbSupply = nonEmpty(effectiveEway?.supply_type);
  const ewbSubSupply = nonEmpty(effectiveEway?.sub_supply_type);
  const ewbTxnType = nonEmpty(effectiveEway?.transaction_type);
  const ewbTransName = nonEmpty(effectiveEway?.transporter_name);
  const ewbTransId = nonEmpty(effectiveEway?.transporter_id);
  const ewbDocNo = nonEmpty(effectiveEway?.transport_doc_no);
  const ewbDocDate = nonEmpty(effectiveEway?.transport_doc_date);
  const ewbVehNo = nonEmpty(effectiveEway?.vehicle_no || invoice.vehicle_no);
  const ewbFromPlace = nonEmpty(effectiveEway?.from_place);
  const ewbCewb = nonEmpty(effectiveEway?.cewb_no);
  const ewbQrNode = buildQrNode(effectiveEway?.eway_qr, 68);

  const hasEwayData = Boolean(
    ewbNo || ewbDate || ewbMode || ewbTransName || ewbTransId || ewbDocNo || ewbCewb || ewbQrNode
  );
  const shouldIncludeAnnexure = includeAnnexure === true
    ? hasEwayData
    : includeAnnexure === false
    ? false
    : (Boolean(invoice.include_eway_annexure) || Boolean(ewbNo)) && hasEwayData;

  if (shouldIncludeAnnexure) {
    content.push({
      text: 'e-Way Bill Annexure',
      style: 'docHeading',
      color: accent,
      pageBreak: 'before',
      margin: [0, 0, 0, 6],
    });

    // Row 15 & 16: Identification & e-Way Details
    const ewbMetaPairs = [
      ewbNo ? ['e-Way Bill No', ewbNo] : null,
      ewbDate ? ['Generated Date/Time', fmtDate(ewbDate)] : null,
      ewbGenBy ? ['Generated By', ewbGenBy] : null,
      ewbValidFrom ? ['Valid From', fmtDate(ewbValidFrom)] : null,
      ewbValidTo ? ['Valid Until', fmtDate(ewbValidTo)] : null,
      ewbMode ? ['Mode of Transport', ewbMode] : null,
      ewbDist ? ['Approx. Distance', ewbDist] : null,
      ewbSupply ? ['Supply Type', ewbSupply] : null,
      ewbSubSupply ? ['Sub-Supply Type', ewbSubSupply] : null,
      ewbTxnType ? ['Transaction Type', ewbTxnType] : null,
      ['Source Document', `${docTitle} #${nonEmpty(invoice.invoice_no)} (${fmtDate(invoice.invoice_date)})`],
      eInvIrn ? ['IRN', eInvIrn] : null,
      (eInvAckNo || eInvAckDate) ? ['Ack No / Date', [eInvAckNo, fmtDate(eInvAckDate)].filter(Boolean).join(' / ')] : null,
    ].filter(Boolean);

    const ewbMetaTableRows = ewbMetaPairs.map(([k, v]) => [
      { text: k, style: 'kvLabel', margin: [5, 3, 5, 3] },
      { text: v, style: 'kvValue', margin: [5, 3, 5, 3] },
    ]);

    content.push({
      table: {
        widths: ewbQrNode ? ['*', 76] : ['*'],
        body: [[
          {
            table: { widths: [120, '*'], body: ewbMetaTableRows },
            layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
            border: [false, false, false, false],
          },
          ...(ewbQrNode ? [{ ...ewbQrNode, alignment: 'center', margin: [4, 6, 4, 4] }] : []),
        ]],
      },
      layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
      margin: [0, 0, 0, 8],
    });

    // Row 17: Effective Annexure Addresses
    content.push({
      table: {
        widths: ['50%', '50%'],
        body: [
          [
            {
              stack: [
                { text: 'FROM (BILL FROM)', style: 'sectionLabel', margin: [0, 0, 0, 2] },
                ...addrs.billFromLines.map((l, i) => ({ text: l, bold: i === 0, fontSize: 8, color: i === 0 ? ink : subInk })),
                { text: 'DISPATCH FROM', style: 'sectionLabel', margin: [0, 6, 0, 2] },
                ...(addrs.hasDistinctDispatch
                  ? addrs.dispatchFromLines.map((l) => ({ text: l, fontSize: 8, color: subInk }))
                  : [{ text: 'Same as Bill From', italics: true, fontSize: 8, color: mutedInk }]),
              ],
              margin: [6, 5, 6, 5],
            },
            {
              stack: [
                { text: 'TO (BILL TO)', style: 'sectionLabel', margin: [0, 0, 0, 2] },
                ...addrs.billToLines.map((l, i) => ({ text: l, bold: i === 0, fontSize: 8, color: i === 0 ? ink : subInk })),
                { text: 'SHIP TO', style: 'sectionLabel', margin: [0, 6, 0, 2] },
                ...(addrs.hasDistinctShip
                  ? addrs.shipToLines.map((l) => ({ text: l, fontSize: 8, color: subInk }))
                  : [{ text: 'Same as Bill To', italics: true, fontSize: 8, color: mutedInk }]),
              ],
              margin: [6, 5, 6, 5],
            },
          ],
        ],
      },
      layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.5, vLineWidth: () => 0.5 },
      margin: [0, 0, 0, 8],
    });

    // Row 18: Annexure Goods & Totals
    const ewbGoodsBody = [
      [
        { text: 'HSN', style: 'tblHeader', fillColor: faintBg },
        { text: 'Product & Description', style: 'tblHeader', fillColor: faintBg },
        { text: 'Quantity', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
        { text: 'Taxable Amt', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
        { text: 'Tax Rate (%)', style: 'tblHeader', alignment: 'right', fillColor: faintBg },
      ].map((c) => ({ ...c, margin: [4, 3, 4, 3] })),
      ...items.map((it) => {
        const rateStr = (Number(it.igst) > 0 || Number(it.igst_rate) > 0)
          ? `IGST ${Number(it.igst_rate || it.gst_rate) || 0}%`
          : `CGST ${(Number(it.cgst_rate) || (Number(it.gst_rate) || 0) / 2)}% + SGST ${(Number(it.sgst_rate) || (Number(it.gst_rate) || 0) / 2)}%`;
        return [
          { text: nonEmpty(it.hsn_code) || '—', fontSize: 8 },
          { text: nonEmpty(it.description) || 'Item', fontSize: 8 },
          { text: `${formatNum(it.quantity, Number(it.quantity) % 1 === 0 ? 0 : 2)} ${nonEmpty(it.unit) || 'Nos'}`, alignment: 'right', fontSize: 8 },
          { text: fmtMoney(it.taxable_value), alignment: 'right', fontSize: 8 },
          { text: rateStr, alignment: 'right', fontSize: 8 },
        ].map((c) => ({ ...c, margin: [4, 3, 4, 3] }));
      }),
    ];

    content.push({
      stack: [
        { text: 'GOODS & TAXABLE AMOUNTS', style: 'sectionLabel', margin: [0, 0, 0, 3] },
        {
          table: { headerRows: 1, dontBreakRows: true, widths: [52, '*', 64, 72, 92], body: ewbGoodsBody },
          layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
          margin: [0, 0, 0, 6],
        },
        {
          text: [
            `Taxable: ${fmtMoney(taxableSum)}`,
            Number(invoice.cgst_total) > 0 ? `CGST: ${fmtMoney(invoice.cgst_total)}` : '',
            Number(invoice.sgst_total) > 0 ? `SGST: ${fmtMoney(invoice.sgst_total)}` : '',
            Number(invoice.igst_total) > 0 ? `IGST: ${fmtMoney(invoice.igst_total)}` : '',
            Number(invoice.cess_total) > 0 ? `Cess: ${fmtMoney(invoice.cess_total)}` : '',
            Number(invoice.other_charges) !== 0 ? `${nonEmpty(invoice.other_charges_label) || 'Other'}: ${fmtSignedMoney(invoice.other_charges)}` : '',
            Number(invoice.round_off) !== 0 ? `Round-Off: ${fmtSignedMoney(invoice.round_off)}` : '',
            `Total Invoice Amount: ${fmtMoney(invoice.grand_total)}`,
          ].filter(Boolean).join('   |   '),
          bold: true,
          fontSize: 8,
          color: ink,
          margin: [0, 0, 0, 8],
        },
      ],
    });

    // Row 19 & 20: Transportation & Vehicle Details
    const transportRows = [
      (ewbTransName || ewbTransId)
        ? ['Transporter', [ewbTransName, ewbTransId ? `ID: ${ewbTransId}` : ''].filter(Boolean).join(' · ')]
        : null,
      (ewbDocNo || ewbDocDate)
        ? ['Transport Doc', [ewbDocNo, ewbDocDate ? `Date: ${fmtDate(ewbDocDate)}` : ''].filter(Boolean).join(' · ')]
        : null,
      ewbVehNo ? ['Vehicle No', ewbVehNo] : null,
      ewbFromPlace ? ['From Place', ewbFromPlace] : null,
      ewbCewb ? ['CEWB No', ewbCewb] : null,
    ].filter(Boolean);

    if (transportRows.length > 0) {
      content.push({
        unbreakable: true,
        stack: [
          { text: 'TRANSPORTATION & VEHICLE DETAILS', style: 'sectionLabel', margin: [0, 0, 0, 3] },
          {
            table: {
              widths: [110, '*'],
              body: transportRows.map(([k, v]) => [
                { text: k, style: 'kvLabel', margin: [5, 3, 5, 3] },
                { text: v, style: 'kvValue', margin: [5, 3, 5, 3] },
              ]),
            },
            layout: { hLineColor: () => lineColor, vLineColor: () => lineColor, hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
          },
        ],
      });
    }
  }

  return {
    pageSize: 'A4',
    pageMargins: [28, 28, 28, 36],
    info: {
      title: `${docTitle} ${nonEmpty(invoice.invoice_no)}`.trim(),
      author: addrs.billFromName || 'Invoix',
      creator: 'Invoix',
      producer: 'Invoix PDF Engine',
    },
    defaultStyle: {
      font: defaultFont || 'Roboto',
      fontSize: 8.5,
      color: ink,
    },
    footer: (currentPage, pageCount) => ({
      columns: [
        { text: `${docTitle} ${nonEmpty(invoice.invoice_no) || ''}`, fontSize: 7.5, color: mutedInk },
        { text: `Page ${currentPage} of ${pageCount}`, fontSize: 7.5, color: mutedInk, alignment: 'right' },
      ],
      margin: [28, 6, 28, 0],
    }),
    styles: {
      sellerName: { fontSize: 13, bold: true, color: ink, margin: [0, 0, 0, 2] },
      mutedLine: { fontSize: 8, color: subInk, margin: [0, 0, 0, 1] },
      docHeading: { fontSize: 13, bold: true, letterSpacing: 0.6 },
      sectionLabel: { fontSize: 7, bold: true, color: mutedInk, letterSpacing: 0.7 },
      tblHeader: { fontSize: 7.5, bold: true, color: ink },
      kvLabel: { fontSize: 7.5, color: mutedInk },
      kvValue: { fontSize: 8, bold: true, color: ink },
    },
    content,
  };
}

function logoCenter(logoNode, logoPos) {
  return Boolean(logoNode && logoPos === 'center');
}

module.exports = {
  INR_SYMBOL,
  formatNum,
  fmtMoney,
  fmtSignedMoney,
  fmtDate,
  groupQuantitiesByUnit,
  computeTaxSummaryGroups,
  buildEffectiveAddresses,
  resolveSellerBank,
  buildInvoicePdfDefinition,
};
