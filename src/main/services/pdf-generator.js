const { getDatabase } = require('../database');
const PdfPrinter = require('pdfmake');
const crypto = require('crypto');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { app } = require('electron');
const core = require('../../../packages/invoix-core/src');
const { parseTheme, themeColors, getThemeForVoucherType } = require('./bill-theme');

function formatDate(dateStr) {
  return core.fmtDate ? core.fmtDate(dateStr) : String(dateStr || '');
}

// Local number formatter for cheque/layout figures. Uses the core formatter so
// the grouping matches the rest of the books, with an en-IN fallback for legacy
// builds that predate the exported helper.
function formatNum(amount) {
  const value = Number(amount) || 0;
  if (typeof core.formatRupees === 'function') return core.formatRupees(value);
  return value.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function loadVfsRobotoFonts() {
  try {
    const vfs = require('pdfmake/build/vfs_fonts.js');
    const getFont = (name) => {
      const data = (vfs && vfs[name]) || (vfs && vfs.pdfMake && vfs.pdfMake.vfs && vfs.pdfMake.vfs[name]);
      return data ? Buffer.from(data, 'base64') : null;
    };
    const robotoRegular = getFont('Roboto-Regular.ttf');
    if (robotoRegular) {
      return {
        normal: robotoRegular,
        bold: getFont('Roboto-Medium.ttf') || robotoRegular,
        italics: getFont('Roboto-Italic.ttf') || robotoRegular,
        bolditalics: getFont('Roboto-MediumItalic.ttf') || getFont('Roboto-Italic.ttf') || robotoRegular,
      };
    }
  } catch (e) {
    console.warn('[pdf-generator] Could not load vfs Roboto fonts:', e.message);
  }
  return null;
}

const fonts = {};
const robotoFontDef = loadVfsRobotoFonts();
if (robotoFontDef) fonts.Roboto = robotoFontDef;

const winFontsDir = 'C:\\Windows\\Fonts';
if (fs.existsSync(path.join(winFontsDir, 'arial.ttf'))) {
  fonts.Arial = {
    normal: path.join(winFontsDir, 'arial.ttf'),
    bold: fs.existsSync(path.join(winFontsDir, 'arialbd.ttf')) ? path.join(winFontsDir, 'arialbd.ttf') : path.join(winFontsDir, 'arial.ttf'),
    italics: fs.existsSync(path.join(winFontsDir, 'ariali.ttf')) ? path.join(winFontsDir, 'ariali.ttf') : path.join(winFontsDir, 'arial.ttf'),
    bolditalics: fs.existsSync(path.join(winFontsDir, 'arialbi.ttf')) ? path.join(winFontsDir, 'arialbi.ttf') : path.join(winFontsDir, 'arial.ttf'),
  };
}

let defaultFont = fonts.Roboto ? 'Roboto' : (fonts.Arial ? 'Arial' : 'Helvetica');
if (!fonts[defaultFont]) {
  fonts.Helvetica = {
    normal: 'Helvetica',
    bold: 'Helvetica-Bold',
    italics: 'Helvetica-Oblique',
    bolditalics: 'Helvetica-BoldOblique',
  };
}

const printer = new PdfPrinter(fonts);
const artifactCache = new Map();
const inFlightPrints = new Map();

function clearPdfCache() {
  artifactCache.clear();
}

// A cached artifact is only valid for the exact company master row that produced
// it. Hash the row itself (except logo_data, which has its own logoHash below)
// so bank details / signatory / declaration / jurisdiction / address edits
// invalidate the cache even when the invoice has not changed. Object keys are
// sorted so the signature is stable across SQLite row-read order changes.
function companyRevisionSig(company = {}) {
  const picked = {};
  for (const key of Object.keys(company || {}).sort()) {
    if (key === 'logo_data') continue; // covered by logoHash in revisionSig
    const value = company[key];
    if (value === undefined || value === null) continue;
    picked[key] = value;
  }
  return crypto.createHash('sha256').update(JSON.stringify(picked)).digest('hex');
}

function getPdfDir(company) {
  // Honor the folder chosen in Settings. Create it if it was typed in but
  // doesn't exist yet; only fall back to Documents when creation fails.
  const configured = company?.pdf_path && String(company.pdf_path).trim();
  if (configured) {
    try {
      fs.mkdirSync(configured, { recursive: true });
      return configured;
    } catch (e) {}
  }
  const baseDir = (app && typeof app.getPath === 'function')
    ? app.getPath('documents')
    : (process.env.INVOIX_USER_DATA || os.homedir());
  const dir = path.join(baseDir, 'Invoix PDFs');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function renderPdfDocToBuffer(docDefinition) {
  const pdfDoc = printer.createPdfKitDocument(docDefinition);
  return new Promise((resolve, reject) => {
    const chunks = [];
    pdfDoc.on('data', (chunk) => chunks.push(chunk));
    pdfDoc.on('end', () => resolve(Buffer.concat(chunks)));
    pdfDoc.on('error', reject);
    pdfDoc.end();
  });
}

function loadInvoiceBundle(db, invoiceId) {
  const invoice = db.prepare(`
    SELECT i.*, c.name as customer_name, c.gstin as customer_gstin,
      c.address as customer_address, c.city as customer_city, c.district as customer_district,
      c.state as customer_state, c.state_code as customer_state_code,
      c.pincode as customer_pincode, c.phone as customer_phone, c.alt_phone as customer_alt_phone,
      c.email as customer_email,
      c.bank_name as customer_bank_name, c.bank_account as customer_bank_account,
      c.bank_branch as customer_bank_branch, c.bank_ifsc as customer_bank_ifsc
    FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.id = ?
  `).get(invoiceId);
  if (!invoice) throw new Error('Invoice not found');

  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(invoice.company_id || 1) || {};
  const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id ASC').all(invoiceId);
  let ewayBill = null;
  try {
    ewayBill = db.prepare('SELECT * FROM eway_bills WHERE invoice_id = ? ORDER BY id DESC LIMIT 1').get(invoiceId) || null;
  } catch (e) {
    ewayBill = null;
  }
  return { invoice, company, items, ewayBill };
}

async function generateInvoice(invoiceId, options = {}) {
  const db = getDatabase();
  const { invoice, company, items, ewayBill } = loadInvoiceBundle(db, invoiceId);
  const isPurchase = invoice.type === 'Purchase';
  const voucherTypeId = invoice.voucher_type_id || (isPurchase ? 6 : 1);
  const themeObj = getThemeForVoucherType(db, company ? company.id : 1, voucherTypeId);
  const theme = themeObj.theme;
  const tc = themeColors(theme);

  let logoBase64 = company.logo_data && String(company.logo_data).startsWith('data:image/')
    ? company.logo_data
    : null;
  if (!logoBase64 && company.logo_path && fs.existsSync(company.logo_path)) {
    try {
      const ext = path.extname(company.logo_path).toLowerCase().replace('.', '');
      const mimeMap = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };
      const mime = mimeMap[ext] || 'image/png';
      const data = fs.readFileSync(company.logo_path);
      logoBase64 = `data:${mime};base64,${data.toString('base64')}`;
    } catch (e) {
      // ignore logo errors
    }
  }

  const includeAnnexure = options.includeAnnexure !== undefined
    ? Boolean(options.includeAnnexure)
    : undefined;

  const docDefinition = core.buildInvoicePdfDefinition({
    invoice,
    company,
    items,
    ewayBill,
    theme,
    themeColors: tc,
    logoBase64,
    defaultFont,
    includeAnnexure,
  });

  const pdfDir = options.outputDir || getPdfDir(company);
  const safeNo = String(invoice.invoice_no || invoice.id).replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileName = `${isPurchase ? 'Purchase' : 'Invoice'}_${safeNo}.pdf`;
  const filePath = path.join(pdfDir, fileName);

  const profileRoot = process.env.INVOIX_USER_DATA || '';
  const revisionSig = crypto.createHash('sha256').update(JSON.stringify({
    profileRoot,
    companyId: company.id || 1,
    companySig: companyRevisionSig(company),
    invoice,
    items,
    ewayBill,
    theme,
    logoHash: logoBase64 ? crypto.createHash('sha256').update(logoBase64).digest('hex') : '',
    includeAnnexure: includeAnnexure ?? null,
    filePath,
  })).digest('hex');

  let cached = artifactCache.get(revisionSig);
  if (!cached) {
    const buffer = await renderPdfDocToBuffer(docDefinition);
    if (!buffer || buffer.length < 100) {
      throw new Error('Generated PDF output was empty.');
    }
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    cached = { buffer, sha256, byteLength: buffer.length };
    if (artifactCache.size > 40) {
      const oldestKey = artifactCache.keys().next().value;
      artifactCache.delete(oldestKey);
    }
    artifactCache.set(revisionSig, cached);
  }

  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await fs.promises.writeFile(tempPath, cached.buffer);
  await fs.promises.rename(tempPath, filePath);
  const stat = await fs.promises.stat(filePath);
  if (!stat.size || stat.size !== cached.byteLength) {
    throw new Error('Written invoice PDF failed completeness check.');
  }

  return {
    success: true,
    filePath,
    fileName,
    sha256: cached.sha256,
    byteLength: cached.byteLength,
    revisionSig,
    buffer: options.includeBuffer ? cached.buffer : undefined,
  };
}

async function waitForPdfViewerReady(win) {
  await win.webContents.executeJavaScript(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.readyState))))'
  );
}

// Print the GENERATED invoice PDF (never an HTML screenshot or live app UI).
async function printInvoice(invoiceId, options = {}) {
  const lockKey = `invoice:${invoiceId}`;
  if (inFlightPrints.has(lockKey)) {
    throw new Error('A print operation for this invoice is already in progress.');
  }
  const job = (async () => {
    const gen = await generateInvoice(invoiceId, options);
    if (!gen || !gen.success || !gen.filePath) {
      throw new Error('Could not generate the PDF to print.');
    }
    if (typeof options.printAdapter === 'function') {
      const adapterResult = await options.printAdapter(gen);
      return {
        ...adapterResult,
        filePath: gen.filePath,
        fileName: gen.fileName,
        sha256: gen.sha256,
        byteLength: gen.byteLength,
      };
    }

    const { BrowserWindow } = require('electron');
    const { pathToFileURL } = require('url');
    const win = new BrowserWindow({
      show: false,
      webPreferences: { plugins: true, nodeIntegration: false, contextIsolation: true },
    });
    try {
      const loadDone = new Promise((resolve, reject) => {
        win.webContents.once('did-finish-load', resolve);
        win.webContents.once('did-fail-load', (_, code, desc) => reject(new Error(`PDF viewer failed (${code}): ${desc}`)));
      });
      await Promise.all([win.loadURL(pathToFileURL(gen.filePath).href), loadDone]);
      await waitForPdfViewerReady(win);

      const printResult = await new Promise((resolve) => {
        try {
          win.webContents.print({ silent: Boolean(options.silent), printBackground: true }, (success, failureReason) => {
            resolve({ success, failureReason });
          });
        } catch (e) {
          resolve({ success: false, failureReason: e.message });
        }
      });

      if (!printResult.success) {
        const reason = String(printResult.failureReason || '').toLowerCase();
        if (reason === 'cancelled' || reason === 'canceled') {
          return {
            success: false,
            cancelled: true,
            filePath: gen.filePath,
            fileName: gen.fileName,
            sha256: gen.sha256,
            byteLength: gen.byteLength,
          };
        }
        throw new Error('Print failed: ' + (printResult.failureReason || 'Printer unavailable'));
      }

      return {
        success: true,
        printed: true,
        filePath: gen.filePath,
        fileName: gen.fileName,
        sha256: gen.sha256,
        byteLength: gen.byteLength,
      };
    } finally {
      try { win.destroy(); } catch (e) {}
    }
  })();
  inFlightPrints.set(lockKey, job);
  try {
    return await job;
  } finally {
    inFlightPrints.delete(lockKey);
  }
}

// Cheque layout generation (3.6 x 2.0 in / 259.2 x 144 pt)
async function generateChequePdf(settlement) {
  const db = getDatabase();
  const company = db.prepare('SELECT * FROM company LIMIT 1').get() || {};
  const core = require('../../../packages/invoix-core/src');

  const payee = settlement.party_name || settlement.payee || `Party #${settlement.party_id || ''}`;
  const amount = Number(settlement.amount || 0);
  const words = core.toRupeesInWords(amount);
  const chequeDate = settlement.cheque_date || settlement.pdc_due_date || new Date().toISOString().slice(0, 10);
  const formattedDate = formatDate(chequeDate);

  const docDefinition = {
    pageSize: { width: 259.2, height: 144 },
    pageMargins: [14, 10, 14, 10],
    defaultStyle: { font: defaultFont, fontSize: 8 },
    content: [
      // Top row: A/C Payee Cross + Date
      {
        columns: [
          {
            text: '=== A/C PAYEE ONLY ===',
            fontSize: 7,
            bold: true,
            color: '#1a365d'
          },
          {
            text: `DATE: ${formattedDate}`,
            alignment: 'right',
            bold: true,
            fontSize: 8
          }
        ],
        margin: [0, 0, 0, 8]
      },
      // Payee line
      {
        text: [
          { text: 'PAY  ', bold: true, fontSize: 8 },
          { text: `*** ${payee} ***`, bold: true, fontSize: 9 }
        ],
        margin: [0, 4, 0, 6]
      },
      // Amount in words
      {
        text: [
          // core.toRupeesInWords already includes "Rupees ... Only".
          { text: 'AMOUNT IN WORDS  ', bold: true, fontSize: 7 },
          { text: `*** ${words} ***`, italics: true, fontSize: 8 }
        ],
        margin: [0, 0, 0, 10]
      },
      // Amount in figures and signature
      {
        columns: [
          {
            table: {
              body: [
                [
                  { text: '₹', bold: true, fontSize: 10 },
                  { text: `*** ${formatNum(amount)} ***`, bold: true, fontSize: 10 }
                ]
              ]
            },
            layout: 'lightHorizontalLines',
            width: 'auto'
          },
          {
            text: [
              { text: `For ${company.name || 'Company'}\n\n\n`, fontSize: 7, bold: true },
              { text: 'AUTHORISED SIGNATORY', fontSize: 6, color: '#4a5568' }
            ],
            alignment: 'right'
          }
        ],
        margin: [0, 4, 0, 0]
      }
    ]
  };

  const pdfDoc = printer.createPdfKitDocument(docDefinition);
  const fileName = `Cheque-${settlement.cheque_no || settlement.id || 'Draft'}.pdf`;
  const outDir = app.getPath('temp') || os.tmpdir();
  const filePath = path.join(outDir, fileName);

  return new Promise((resolve, reject) => {
    const stream = fs.createWriteStream(filePath);
    pdfDoc.pipe(stream);
    pdfDoc.end();
    stream.on('finish', () => resolve({ success: true, filePath, fileName }));
    stream.on('error', reject);
  });
}

async function printCheque(settlement) {
  const gen = await generateChequePdf(settlement);
  if (!gen || !gen.success || !gen.filePath) {
    throw new Error('Could not generate the cheque PDF to print.');
  }
  const { BrowserWindow } = require('electron');
  const { pathToFileURL } = require('url');
  const win = new BrowserWindow({
    show: false,
    webPreferences: { plugins: true, nodeIntegration: false, contextIsolation: true },
  });
  try {
    const loadDone = new Promise((resolve, reject) => {
      win.webContents.once('did-finish-load', resolve);
      win.webContents.once('did-fail-load', (_, code, desc) => reject(new Error(`PDF viewer failed (${code}): ${desc}`)));
    });
    await Promise.all([win.loadURL(pathToFileURL(gen.filePath).href), loadDone]);
    await waitForPdfViewerReady(win);
    const r = await new Promise((resolve) => {
      try {
        win.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
          resolve({ success, failureReason });
        });
      } catch (e) {
        resolve({ success: false, failureReason: e.message });
      }
    });
    if (!r.success) {
      const reason = String(r.failureReason || '').toLowerCase();
      if (reason === 'cancelled' || reason === 'canceled') {
        return { success: false, cancelled: true, filePath: gen.filePath, fileName: gen.fileName };
      }
      throw new Error('Print failed: ' + (r.failureReason || 'Printer unavailable'));
    }
    return { success: true, printed: true, filePath: gen.filePath, fileName: gen.fileName };
  } finally {
    try { win.destroy(); } catch (e) {}
  }
}

module.exports = {
  generateInvoice,
  printInvoice,
  generateChequePdf,
  printCheque,
  clearPdfCache,
  loadInvoiceBundle,
};

