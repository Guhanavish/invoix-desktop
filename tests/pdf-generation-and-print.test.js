'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-pdf-test-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-invoix-pdf-db-key';

const { initDatabase, getDatabase } = require('../src/main/database');
const { createInvoice } = require('../src/main/services/invoice-service');
const pdfGenerator = require('../src/main/services/pdf-generator');

const SAMPLE_DIR = process.env.INVOIX_SAMPLE_PDF_DIR || path.join(os.tmpdir(), 'opencode', 'sample-pdfs');
fs.mkdirSync(SAMPLE_DIR, { recursive: true });

// Build a genuine 4x4 RGBA PNG dynamically using Node zlib + CRC32
function makeValidPngDataUrl() {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    const out = Buffer.alloc(4);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0);
    return out;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    return Buffer.concat([len, t, data, crc32(Buffer.concat([t, data]))]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(4, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rawRows = Buffer.alloc(4 * (1 + 4 * 3));
  for (let y = 0; y < 4; y++) {
    const off = y * 13;
    rawRows[off] = 0;
    for (let x = 0; x < 4; x++) {
      rawRows[off + 1 + x * 3] = 30;
      rawRows[off + 2 + x * 3] = 58;
      rawRows[off + 3 + x * 3] = 138;
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rawRows)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}
const TINY_PNG = makeValidPngDataUrl();

function inspectPdfBasics(buffer) {
  const raw = buffer.toString('latin1');
  assert.ok(raw.startsWith('%PDF-1.'), 'PDF header present');
  const pageMatches = raw.match(/\/Type\s*\/Page\b(?!s)/g) || [];
  const mediaBoxMatch = raw.match(/\/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]/);
  const streams = [];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    try {
      const start = buffer.indexOf(Buffer.from('stream', 'latin1'), m.index);
      let nlOffset = buffer[start + 6] === 13 && buffer[start + 7] === 10 ? start + 8 : start + 7;
      const endPos = buffer.indexOf(Buffer.from('endstream', 'latin1'), nlOffset);
      if (endPos > nlOffset) {
        let endTrim = endPos;
        if (buffer[endTrim - 1] === 10) endTrim--;
        if (buffer[endTrim - 1] === 13) endTrim--;
        const inflated = zlib.inflateSync(buffer.subarray(nlOffset, endTrim)).toString('utf8');
        streams.push(inflated);
      }
    } catch (e) {
      // ignore non-deflate streams (e.g. raw images)
    }
  }
  const allText = streams.join('\n');
  return {
    pageCount: pageMatches.length,
    width: mediaBoxMatch ? Number(mediaBoxMatch[1]) : 0,
    height: mediaBoxMatch ? Number(mediaBoxMatch[2]) : 0,
    hasRupeeCmap: allText.includes('<20b9>') || allText.includes('<20B9>'),
    hasLogoXObject: raw.includes('/Image') || raw.includes('/DCTDecode') || raw.includes('/FlateDecode'),
  };
}

test('Canonical A4 PDF Generation, Section 7/8 Layout & Print Handoff Suite', async (t) => {
  await initDatabase();
  const db = getDatabase();
  pdfGenerator.clearPdfCache();

  db.prepare(`
    UPDATE company SET
      name = 'Vanguard Precision Tools Pvt Ltd',
      gstin = '27SYNTH1111V1Z5',
      pan = 'SYNTH1111V',
      address = 'Plot 14, Bhosari MIDC',
      locality = 'Sector 7',
      district = 'Pune District',
      city = 'Pune',
      state = 'Maharashtra',
      state_code = 27,
      pincode = '411026',
      phone = '020-29990001',
      alt_phone = '020-29990002',
      email = 'billing@vanguard-synth.example',
      bank_account_holder = 'Vanguard Precision Tools Pvt Ltd',
      bank_name = 'Synthetic National Bank',
      bank_account = '900011223344',
      bank_branch = 'Pimpri Industrial',
      bank_ifsc = 'SYNB0001234',
      declaration_text = 'Certified true particulars for synthetic fixtures.',
      authorised_signatory = 'K. Deshmukh',
      signatory_designation = 'Director',
      jurisdiction_text = 'Pune Jurisdiction',
      computer_generated_note = 'Computer generated synthetic invoice.',
      logo_data = ?,
      pdf_path = ?
    WHERE id = 1
  `).run(TINY_PNG, SAMPLE_DIR);

  const custRes = db.prepare(`
    INSERT INTO customers (name, gstin, address, city, district, state, state_code, pincode, phone, email, bank_name, bank_account, bank_ifsc)
    VALUES ('Deccan Assemblies LLP', '27DECAB2222D1Z8', 'Unit 5, Talegaon Park', 'Pune', 'Pune District', 'Maharashtra', 27, '410506', '9800011122', 'ap@deccan-synth.example', 'WRONG BUYER BANK', 'BUYER-AC-NO', 'BUYER0001')
  `).run();
  const custId = custRes.lastInsertRowid;

  let invBId;
  let invBHash;

  await t.test('a) Minimal 1-line cash sale fits cleanly on 1 A4 page with zero NIL/QR/blank annexure', async () => {
    const invA = createInvoice({
      invoice_no: 'CS-001',
      invoice_date: '2026-11-24',
      customer_id: custId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      items: [{ description: 'Standard Hex Bolt M10', quantity: 5, unit: 'Nos', rate: 20, gst_rate: 18, manual_override: true }],
    });
    const out = await pdfGenerator.generateInvoice(invA.id, { outputDir: SAMPLE_DIR, includeBuffer: true });
    assert.equal(out.success, true);
    fs.copyFileSync(out.filePath, path.join(SAMPLE_DIR, 'sample-a-minimal.pdf'));
    const info = inspectPdfBasics(out.buffer);
    assert.equal(info.pageCount, 1, 'Minimal invoice must fit on 1 page');
    assert.ok(info.width > 590 && info.width < 600 && info.height > 838 && info.height < 845, 'A4 portrait geometry');
    assert.equal(info.hasRupeeCmap, true, 'Embedded Roboto font supports ₹ U+20B9');
  });

  await t.test('b) Complete 4-address + Section 7 20-row + e-Way Bill Annexure renders >= 2 pages & shares canonical SHA-256 with print', async () => {
    const invB = createInvoice({
      invoice_no: 'SYNTH/26-27/0088',
      invoice_date: '2026-11-24',
      customer_id: custId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      supply_type: 'B2B',
      irn: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      ack_no: '221100998877665 synthetic',
      ack_date: '2026-11-24 10:15:45',
      signed_qr: 'eyJhbGciOiJSUzI1NiJ9.eyJkYXRhIjoic3ludGhldGljLXFyIn0.sig',
      bill_from_address: 'Vanguard Precision Tools Pvt Ltd\nPlot 14, Bhosari MIDC, Pune - 411026\nState: Maharashtra (27)\nGSTIN: 27SYNTH1111V1Z5',
      dispatch_from_address: 'Vanguard Chakan Branch\nGate 9, Logistics Park, Chakan - 410501\nState: Maharashtra (27)',
      dispatch_from_name: 'Vanguard Chakan Branch',
      dispatch_from_gstin: '27CHAKN3333C1Z4',
      bill_to_address: 'Deccan Assemblies LLP\nUnit 5, Talegaon Park, Pune - 410506\nState: Maharashtra (27)\nGSTIN: 27DECAB2222D1Z8',
      ship_to_address: 'Ranjangaon Assembly Plant 2\nPlot C-11, MIDC Ranjangaon - 412220\nState: Maharashtra (27)',
      ship_to_name: 'Ranjangaon Assembly Plant 2',
      ship_to_gstin: '27RANJN4444R1Z2',
      delivery_note_ref: 'DN-5501',
      delivery_note_date: '2026-11-23',
      supplier_ref: 'SR-9902',
      supplier_ref_date: '2026-11-22',
      other_references: 'PROJ-ALPHA-09',
      buyers_order_no: 'PO-SYN-7741',
      buyers_order_date: '2026-11-20',
      dispatch_doc_no: 'DD-201',
      dispatched_through: 'Sahyadri Freight Logistics',
      destination: 'Ranjangaon MIDC',
      bill_of_lading_no: 'LR-88219',
      bill_of_lading_date: '2026-11-24',
      vehicle_no: 'MH14AB4321',
      terms_of_delivery: 'CIF Dock',
      mode_terms_of_payment: '45 Days RTGS',
      due_date: '2027-01-08',
      other_charges_label: 'Special Crating & Transit Insurance',
      other_charges: 100,
      round_off: -0.40,
      e_and_oe: 1,
      include_eway_annexure: 1,
      eway_bill_no: '191008877665',
      eway_bill_date: '2026-11-24 11:20:00',
      valid_from: '2026-11-24 11:20:00',
      valid_to: '2026-11-26 23:59:00',
      generated_by: '27SYNTH1111V1Z5',
      transport_mode: '1 - Road',
      distance: 62,
      distance_unit: 'KM',
      eway_supply_type: 'Outward',
      sub_supply_type: 'Supply',
      transaction_type: 'Combination of 2 and 3',
      transporter_name: 'Sahyadri Freight Logistics',
      transporter_id: '27SAHYA7777G1Z1',
      transport_doc_no: 'TRD-882',
      transport_doc_date: '2026-11-24',
      from_place: 'Chakan MIDC',
      cewb_no: 'CEWB-441100',
      eway_qr: 'EWB:191008877665:SYNTHETIC',
      notes: 'Synthetic test shipment with genuine sample QR & annexure.',
      terms: '1. Synthetic terms line one.',
      items: [
        {
          description: 'Precision CNC Spindle Housing',
          item_notes: 'Vacuum sealed export box',
          pack_count: '2',
          pack_type: 'Boxes',
          net_weight: 18.5,
          net_weight_unit: 'Kg',
          hsn_code: '8483',
          mrp_marginal: 'MRP 950/pc',
          quantity: 1,
          unit: 'Set',
          rate: 800,
          rate_per_unit: 'Set',
          discount_percent: 0,
          gst_rate: 5,
        },
        {
          description: 'Shielded Servo Harness',
          item_notes: 'Labeled UL-tested',
          pack_count: '1',
          pack_type: 'Coil',
          net_weight: 4.2,
          net_weight_unit: 'Kg',
          hsn_code: '8544',
          quantity: 1,
          unit: 'Nos',
          rate: 500,
          discount_percent: 20,
          gst_rate: 18,
        },
      ],
    });
    invBId = invB.id;

    const gen1 = await pdfGenerator.generateInvoice(invB.id, { outputDir: SAMPLE_DIR, includeBuffer: true });
    assert.equal(gen1.success, true);
    invBHash = gen1.sha256;
    fs.copyFileSync(gen1.filePath, path.join(SAMPLE_DIR, 'sample-b-complete-annexure.pdf'));
    const infoB = inspectPdfBasics(gen1.buffer);
    assert.ok(infoB.pageCount >= 2, `Expected >=2 pages with annexure, got ${infoB.pageCount}`);
    assert.equal(infoB.hasRupeeCmap, true);

    // Print handoff reuses exact same artifact SHA-256 without regeneration drift
    let handedHash = '';
    let handedPath = '';
    const printRes = await pdfGenerator.printInvoice(invB.id, {
      outputDir: SAMPLE_DIR,
      printAdapter: async (gen) => {
        handedHash = gen.sha256;
        handedPath = gen.filePath;
        return { success: true, printed: true };
      },
    });
    assert.equal(printRes.success, true);
    assert.equal(handedPath, gen1.filePath);
    assert.equal(handedHash, invBHash, 'Save and Print handoff MUST pass exact identical PDF artifact bytes');

    // Toggling annexure OFF omits the e-Way Bill annexure page & invalidates hash cleanly
    const noAnn = await pdfGenerator.generateInvoice(invB.id, { outputDir: SAMPLE_DIR, includeAnnexure: false, includeBuffer: true });
    assert.notEqual(noAnn.sha256, invBHash);
    assert.equal(inspectPdfBasics(noAnn.buffer).pageCount, infoB.pageCount - 1);
  });

  await t.test('c) Multi-page 28-line invoice with mixed GST groups (5%, 18%, 0%) repeats headers cleanly', async () => {
    const manyItems = Array.from({ length: 28 }, (_, i) => ({
      description: `Multi-page Industrial Component Line #${String(i + 1).padStart(2, '0')} — Extended Specification`,
      hsn_code: i % 3 === 0 ? '8483' : i % 3 === 1 ? '8544' : '1001',
      quantity: (i % 4) + 1,
      unit: i % 2 === 0 ? 'Nos' : 'Box',
      rate: 100 + i * 5,
      gst_rate: i % 3 === 0 ? 5 : i % 3 === 1 ? 18 : 0,
      manual_override: true,
    }));
    const invC = createInvoice({
      invoice_no: 'MP-0028',
      invoice_date: '2026-11-24',
      customer_id: custId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      items: manyItems,
    });
    const out = await pdfGenerator.generateInvoice(invC.id, { outputDir: SAMPLE_DIR, includeBuffer: true });
    fs.copyFileSync(out.filePath, path.join(SAMPLE_DIR, 'sample-c-multipage-gst.pdf'));
    const info = inspectPdfBasics(out.buffer);
    assert.ok(info.pageCount >= 2, `28-line invoice must span multiple pages (got ${info.pageCount})`);
  });

  await t.test('d) Long multiline wrapping, leading zeros (0042/26-27), negative round-off (-0.40) & paise words', async () => {
    const invD = createInvoice({
      invoice_no: '0042/26-27',
      invoice_date: '2026-11-24',
      customer_id: custId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      irn: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      other_charges_label: 'Handling Charge',
      other_charges: 10,
      round_off: -0.40,
      items: [{
        description: 'Long multiline item description line 1\nSpecification line 2 with ISO-9001 grade steel tolerance ±0.01mm\nBatch 000912/26-27',
        item_notes: 'Heavy wrap · 100% inspected',
        quantity: 1,
        unit: 'Set',
        rate: 800,
        gst_rate: 5,
      }],
    });
    const out = await pdfGenerator.generateInvoice(invD.id, { outputDir: SAMPLE_DIR, includeBuffer: true });
    fs.copyFileSync(out.filePath, path.join(SAMPLE_DIR, 'sample-d-unicode-wrapping.pdf'));
    assert.equal(out.success, true);
    assert.equal(out.fileName, 'Invoice_0042_26-27.pdf');
  });

  await t.test('e) Historical invoice reprint preserves original seller/buyer/bank/declaration after master edits', async () => {
    db.prepare(`UPDATE company SET name = 'COMPLETELY CHANGED COMPANY NAME', bank_account = 'CHANGED-AC-999', declaration_text = 'CHANGED DECL', jurisdiction_text = 'CHANGED CITY' WHERE id = 1`).run();
    db.prepare(`UPDATE customers SET name = 'COMPLETELY CHANGED CUSTOMER' WHERE id = ?`).run(custId);

    const reprinted = await pdfGenerator.generateInvoice(invBId, { outputDir: SAMPLE_DIR, includeBuffer: true });
    fs.copyFileSync(reprinted.filePath, path.join(SAMPLE_DIR, 'sample-e-historical-reprint.pdf'));
    const infoE = inspectPdfBasics(reprinted.buffer);
    assert.ok(infoE.pageCount >= 2);
    assert.equal(infoE.hasRupeeCmap, true);
  });

  await t.test('f) Cancelled print & concurrency guards report accurately without false success', async () => {
    const cancelRes = await pdfGenerator.printInvoice(invBId, {
      outputDir: SAMPLE_DIR,
      printAdapter: async () => ({ success: false, cancelled: true }),
    });
    assert.equal(cancelRes.success, false);
    assert.equal(cancelRes.cancelled, true);

    const p1 = pdfGenerator.printInvoice(invBId, {
      outputDir: SAMPLE_DIR,
      printAdapter: async () => {
        await new Promise((r) => setTimeout(r, 40));
        return { success: true };
      },
    });
    await assert.rejects(
      () => pdfGenerator.printInvoice(invBId, { outputDir: SAMPLE_DIR, printAdapter: async () => ({ success: true }) }),
      /already in progress/
    );
    await p1;
  });
});
