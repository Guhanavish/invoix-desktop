const { getDatabase } = require('../database');
const PdfPrinter = require('pdfmake');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { app } = require('electron');
const { parseTheme, themeColors, getThemeForVoucherType } = require('./bill-theme');

function formatDate(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : dateStr;
}

const winFontsDir = 'C:\\Windows\\Fonts';
let fonts = {};
let defaultFont = 'Arial';

const hasWinArial = fs.existsSync(path.join(winFontsDir, 'arial.ttf'));
if (hasWinArial) {
  fonts = {
    Arial: {
      normal: path.join(winFontsDir, 'arial.ttf'),
      bold: path.join(winFontsDir, 'arialbd.ttf'),
      italics: path.join(winFontsDir, 'ariali.ttf'),
      bolditalics: path.join(winFontsDir, 'arialbi.ttf'),
    },
  };
  defaultFont = 'Arial';
} else {
  try {
    const vfs = require('pdfmake/build/vfs_fonts.js');
    const getFont = (name) => {
      const data = (vfs && vfs[name]) || (vfs && vfs.pdfMake && vfs.pdfMake.vfs && vfs.pdfMake.vfs[name]);
      return data ? Buffer.from(data, 'base64') : null;
    };
    const robotoRegular = getFont('Roboto-Regular.ttf');
    const robotoMedium = getFont('Roboto-Medium.ttf') || robotoRegular;
    const robotoItalic = getFont('Roboto-Italic.ttf') || robotoRegular;
    const robotoMediumItalic = getFont('Roboto-MediumItalic.ttf') || robotoItalic;

    if (robotoRegular) {
      fonts = {
        Roboto: {
          normal: robotoRegular,
          bold: robotoMedium,
          italics: robotoItalic,
          bolditalics: robotoMediumItalic,
        },
      };
      defaultFont = 'Roboto';
    }
  } catch (e) {
    console.warn('[pdf-generator] Could not load vfs fallback fonts:', e.message);
  }
}

if (!fonts[defaultFont]) {
  fonts = {
    Helvetica: {
      normal: 'Helvetica',
      bold: 'Helvetica-Bold',
      italics: 'Helvetica-Oblique',
      bolditalics: 'Helvetica-BoldOblique',
    },
  };
  defaultFont = 'Helvetica';
}

const printer = new PdfPrinter(fonts);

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
  const dir = path.join(app.getPath('documents'), 'Invoix PDFs');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function generateInvoice(invoiceId) {
  const db = getDatabase();

  const invoice = db.prepare(`
    SELECT i.*, c.name as customer_name, c.gstin as customer_gstin,
      c.address as customer_address, c.city as customer_city,
      c.state as customer_state, c.state_code as customer_state_code,
      c.pincode as customer_pincode, c.phone as customer_phone, c.email as customer_email,
      c.bank_name as customer_bank_name, c.bank_account as customer_bank_account,
      c.bank_branch as customer_bank_branch, c.bank_ifsc as customer_bank_ifsc
    FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.id = ?
  `).get(invoiceId);

  if (!invoice) throw new Error('Invoice not found');

  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(invoice.company_id || 1);
  const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(invoiceId);

  const isPurchase = invoice.type === 'Purchase';
  const voucherTypeId = invoice.voucher_type_id || (isPurchase ? 6 : 1);

  // Bill theme: per-voucher-type colors + section order/visibility, falling
  // back to per-company default and system default (see bill-theme.js).
  const themeObj = getThemeForVoucherType(db, company ? company.id : 1, voucherTypeId);
  const theme = themeObj.theme;
  const tc = themeColors(theme);
  const sectionVisible = (id) => {
    const s = theme.sections.find((x) => x.id === id);
    return !s || s.visible !== false;
  };

  // For Sales: supplier=company, buyer=customer
  // For Purchase: supplier=customer(vendor), buyer=company
  const supplier = isPurchase ? {
    name: invoice.customer_name,
    address: invoice.customer_address || '',
    street: `${invoice.customer_city || ''}${invoice.customer_pincode ? ` - ${invoice.customer_pincode}` : ''}`,
    gstin: invoice.customer_gstin || '',
    state: invoice.customer_state || '',
    stateCode: invoice.customer_state_code || '',
    phone: invoice.customer_phone || '',
    email: invoice.customer_email || '',
  } : {
    name: company.name || '',
    address: company.address || '',
    street: `${company.city || ''}${company.pincode ? ` - ${company.pincode}` : ''}`,
    gstin: company.gstin || '',
    state: company.state || '',
    stateCode: company.state_code || '',
    phone: company.phone || '',
    email: company.email || '',
    pan: company.pan || '',
    website: company.website || '',
  };

  const buyer = isPurchase ? {
    name: company.name || 'My Company',
    address: company.address || '',
    street: `${company.city || ''}${company.pincode ? ` - ${company.pincode}` : ''}`,
    gstin: company.gstin || '',
    state: company.state || '',
    stateCode: company.state_code || '',
    phone: company.phone || '',
  } : {
    name: invoice.customer_name,
    address: invoice.customer_address || '',
    street: `${invoice.customer_city || ''}${invoice.customer_pincode ? ` - ${invoice.customer_pincode}` : ''}`,
    gstin: invoice.customer_gstin || '',
    state: invoice.customer_state || '',
    stateCode: invoice.customer_state_code || '',
    phone: invoice.customer_phone || '',
  };

  const docTitle = isPurchase ? 'PURCHASE BILL' : 'TAX INVOICE';

  const hasShipping = invoice.delivery_note_ref || invoice.buyers_order_no ||
    invoice.dispatch_doc_no || invoice.dispatched_through || invoice.vehicle_no ||
    invoice.bill_of_lading_no || invoice.terms_of_delivery ||
    invoice.mode_terms_of_payment || invoice.destination;

  const totalQty = items.reduce((s, i) => s + (parseFloat(i.quantity) || 0), 0);

  // Load logo as base64 if exists
  let logoBase64 = null;
  if (company.logo_path && fs.existsSync(company.logo_path)) {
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

  // Bill sections as named blocks so the saved theme can reorder and
  // toggle them. Data-driven conditionals (shipping, tax, notes) stay
  // inside their block; theme visibility is applied at assembly below.
  // (docDefinition is assembled after the last section.)
  const showLogo = logoBase64 && theme.logoPosition !== 'none';
  const logoLeft = showLogo && (theme.logoPosition === 'left' || !theme.logoPosition);
  const logoRight = showLogo && theme.logoPosition === 'right';
  const logoCenter = showLogo && theme.logoPosition === 'center';

  const secHeader = [
      ...(logoCenter ? [
        { image: logoBase64, width: 80, height: 80, alignment: 'center', margin: [0, 0, 0, 8] },
      ] : []),
      {
        columns: [
          {
            width: '*',
            stack: [
              ...(logoLeft ? [
                { image: logoBase64, width: 80, height: 80, alignment: 'left', margin: [0, 0, 0, 4] },
              ] : []),
              { text: supplier.name, style: 'companyName' },
              supplier.address ? { text: supplier.address, style: 'companyDetail' } : {},
              { text: supplier.street, style: 'companyDetail' },
              { text: `GSTIN/UIN: ${supplier.gstin}`, style: 'companyDetail' },
              !isPurchase && supplier.pan ? { text: `PAN: ${supplier.pan}`, style: 'companyDetail' } : {},
              { text: `Contact: ${supplier.phone}`, style: 'companyDetail' },
              supplier.email ? { text: `Email: ${supplier.email}`, style: 'companyDetail' } : {},
              !isPurchase && supplier.website ? { text: `Website: ${supplier.website}`, style: 'companyDetail' } : {},
            ],
          },
          {
            width: 'auto',
            stack: [
              ...(logoRight ? [
                { image: logoBase64, width: 80, height: 80, alignment: 'right', margin: [0, 0, 0, 4] },
              ] : []),
              { text: docTitle, style: 'titlePill' },
              { text: '', margin: [0, 4] },
              { text: `Invoice No: ${invoice.invoice_no}`, style: 'invoiceNo' },
              { text: `Date: ${formatDate(invoice.invoice_date)}`, style: 'accentMeta' },
              invoice.is_reverse_charge ? { text: 'Reverse Charge: Yes', style: 'invoiceDetail', color: tc.warn } : {},
            ],
            alignment: 'right',
          },
        ],
        margin: [0, 0, 0, 12],
      },

      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 530, y2: 0, lineWidth: 1, lineColor: tc.rule }] },
      { text: '', margin: [0, 4] },
  ];

  const secBillTo = [
      {
        columns: [
          {
            width: '50%',
            stack: [
              { text: 'Bill To:', style: 'sectionTitle' },
              ...(invoice.bill_to_address
                ? [{ text: invoice.bill_to_address.replace(/, /g, '\n'), style: 'valueText' }]
                : [
                    { text: buyer.name, style: 'valueText' },
                    buyer.address ? { text: buyer.address, style: 'valueText' } : {},
                    { text: buyer.street, style: 'valueText' },
                  ]),
              { text: `GSTIN/UIN: ${buyer.gstin || 'URP'}`, style: 'valueText' },
              buyer.phone ? { text: `Mobile: ${buyer.phone}`, style: 'valueText' } : {},
              { text: `State: ${buyer.state} (Code: ${buyer.stateCode || ''})`, style: 'valueText' },
            ],
          },
          {
            width: '50%',
            stack: [
              { text: 'Document Details:', style: 'sectionTitle', alignment: 'right' },
              { text: `Type: Bill of Supply`, style: 'valueText', alignment: 'right' },
              { text: `Invoice No: ${invoice.invoice_no}`, style: 'valueText', alignment: 'right' },
              { text: `Date: ${formatDate(invoice.invoice_date)}`, style: 'valueText', alignment: 'right' },
            ],
          },
        ],
        margin: [0, 0, 0, 10],
      },

      ...(invoice.ship_to_address ? [
        {
          stack: [
            { text: 'Ship To:', style: 'sectionTitle' },
            { text: invoice.ship_to_address.replace(/, /g, '\n'), style: 'valueText', margin: [0, 2, 0, 0] },
          ],
          margin: [0, 4, 0, 8],
        },
      ] : []),
  ];

  const secShipping = [
      ...(hasShipping ? [
        {
          stack: [
            { text: 'Shipping Details:', style: 'sectionTitle', margin: [0, 0, 0, 4] },
            {
              table: {
                widths: ['20%', '30%', '20%', '30%'],
                body: [
                  [
                    { text: 'Delivery Note Ref', style: 'shippingLabel' },
                    { text: invoice.delivery_note_ref || '-', style: 'shippingValue' },
                    { text: "Buyer's Order No", style: 'shippingLabel' },
                    { text: invoice.buyers_order_no || '-', style: 'shippingValue' },
                  ],
                  [
                    { text: 'Dispatch Doc No', style: 'shippingLabel' },
                    { text: invoice.dispatch_doc_no || '-', style: 'shippingValue' },
                    { text: 'Dispatched Through', style: 'shippingLabel' },
                    { text: invoice.dispatched_through || '-', style: 'shippingValue' },
                  ],
                  [
                    { text: 'Bill of Lading / LR-RR No', style: 'shippingLabel' },
                    { text: invoice.bill_of_lading_no || '-', style: 'shippingValue' },
                    { text: 'Terms of Delivery', style: 'shippingLabel' },
                    { text: invoice.terms_of_delivery || '-', style: 'shippingValue' },
                  ],
                  [
                    { text: 'Mode / Terms of Payment', style: 'shippingLabel' },
                    { text: invoice.mode_terms_of_payment || '-', style: 'shippingValue' },
                    { text: 'Other References', style: 'shippingLabel' },
                    { text: invoice.other_references || '-', style: 'shippingValue' },
                  ],
                  [
                    { text: 'Destination', style: 'shippingLabel' },
                    { text: invoice.destination || '-', style: 'shippingValue' },
                    { text: 'Vehicle No', style: 'shippingLabel' },
                    { text: invoice.vehicle_no || '-', style: 'shippingValue' },
                  ],
                ],
              },
              layout: 'noBorders',
            },
          ],
          margin: [0, 0, 0, 8],
        },
      ] : []),
  ];

  const hasHsn = theme.showHsn !== false;
  const hasUnit = theme.showUnit !== false;

  const tableHeaderRow = [
    { text: 'Sl No', style: 'tableHeaderText' },
    { text: 'Description of Goods', style: 'tableHeaderText' },
    ...(hasHsn ? [{ text: 'HSN/SAC', style: 'tableHeaderText', alignment: 'center' }] : []),
    { text: 'Qty', style: 'tableHeaderText', alignment: 'right' },
    { text: 'Rate', style: 'tableHeaderText', alignment: 'right' },
    ...(hasUnit ? [{ text: 'Per', style: 'tableHeaderText', alignment: 'center' }] : []),
    { text: 'Taxable Value', style: 'tableHeaderText', alignment: 'right' },
    { text: 'Amount', style: 'tableHeaderText', alignment: 'right' },
  ];

  const tableWidths = [
    20,
    '*',
    ...(hasHsn ? [50] : []),
    40,
    40,
    ...(hasUnit ? [40] : []),
    55,
    55,
  ];

  const secItems = [
      {
        style: 'itemsTable',
        table: {
          headerRows: 1,
          widths: tableWidths,
          body: [
            tableHeaderRow,
            ...items.map((item, idx) => [
              { text: String(idx + 1), style: 'cellText', alignment: 'center' },
              { text: item.description, style: 'cellText' },
              ...(hasHsn ? [{ text: item.hsn_code || '-', style: 'cellText', alignment: 'center' }] : []),
              { text: formatNum(item.quantity), style: 'cellText', alignment: 'right' },
              { text: formatNum(item.rate), style: 'cellText', alignment: 'right' },
              ...(hasUnit ? [{ text: item.unit || 'Nos', style: 'cellText', alignment: 'center' }] : []),
              { text: formatNum(item.taxable_value), style: 'cellText', alignment: 'right' },
              { text: formatNum(item.total), style: 'cellText', alignment: 'right' },
            ]),
          ],
        },
        margin: [0, 0, 0, 6],
      },
  ];

  const secTotals = [
      {
        columns: [
          { width: '*', text: '' },
          {
            width: '45%',
            stack: [
              { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 230, y2: 0, lineWidth: 0.5, lineColor: '#aaaaaa' }] },
              { columns: [{ width: '*', text: 'Total Quantity:', style: 'totalLabel' }, { width: 'auto', text: `${formatNum(totalQty)}`, style: 'totalValue' }] },
              { columns: [{ width: '*', text: 'Total Amount:', style: 'totalLabel' }, { width: 'auto', text: `${formatNum(invoice.sub_total)}`, style: 'totalValue' }] },
              ...(theme.showDiscount !== false && invoice.discount_total > 0 ? [
                { columns: [{ width: '*', text: 'Discount:', style: 'totalLabel' }, { width: 'auto', text: `(${formatNum(invoice.discount_total)})`, style: 'totalValue', color: tc.warn }] },
              ] : []),
              { columns: [{ width: '*', text: 'Taxable Value:', style: 'totalLabel' }, { width: 'auto', text: formatNum(invoice.sub_total - invoice.discount_total), style: 'totalValue' }] },
              ...(invoice.cgst_total > 0 ? [
                { columns: [{ width: '*', text: 'CGST:', style: 'totalLabel' }, { width: 'auto', text: formatNum(invoice.cgst_total), style: 'totalValue' }] },
                { columns: [{ width: '*', text: 'SGST:', style: 'totalLabel' }, { width: 'auto', text: formatNum(invoice.sgst_total), style: 'totalValue' }] },
              ] : []),
              ...(invoice.igst_total > 0 ? [
                { columns: [{ width: '*', text: 'IGST:', style: 'totalLabel' }, { width: 'auto', text: formatNum(invoice.igst_total), style: 'totalValue' }] },
              ] : []),
              ...(invoice.cess_total > 0 ? [
                { columns: [{ width: '*', text: 'Cess:', style: 'totalLabel' }, { width: 'auto', text: formatNum(invoice.cess_total), style: 'totalValue' }] },
              ] : []),
              { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 230, y2: 0, lineWidth: 1.5, lineColor: tc.grandRule }] },
              { columns: [{ width: '*', text: 'Grand Total:', style: 'grandTotalLabel' }, { width: 'auto', text: `Rs. ${formatNum(invoice.grand_total)}`, style: 'grandTotalValue' }] },
            ],
          },
        ],
      },

  ];

  const secWords = [
      { text: `Amount Chargeable (in words): ${invoice.amount_in_words || ''}`, style: 'amountWords', margin: [0, 8, 0, 6] },
  ];

  const isInterState = Number(invoice.igst_total) > 0;
  const secTax = [
      ...(Number(invoice.cgst_total) > 0 || Number(invoice.igst_total) > 0 ? [
        { text: '', margin: [0, 2] },
        {
          table: {
            widths: isInterState ? ['*', 60, 50, 70, 70] : ['*', 55, 45, 55, 55, 60],
            body: isInterState ? [
              [
                { text: 'Tax Details', style: 'tableHeaderText', alignment: 'left' },
                { text: 'HSN/SAC', style: 'tableHeaderText', alignment: 'center' },
                { text: 'Rate', style: 'tableHeaderText', alignment: 'center' },
                { text: 'IGST Amount', style: 'tableHeaderText', alignment: 'right' },
                { text: 'Total Tax', style: 'tableHeaderText', alignment: 'right' },
              ],
              ...items.map((item) => [
                { text: item.description, style: 'cellText' },
                { text: item.hsn_code || '-', style: 'cellText', alignment: 'center' },
                { text: `${item.gst_rate}%`, style: 'cellText', alignment: 'center' },
                { text: formatNum(item.igst), style: 'cellText', alignment: 'right' },
                { text: formatNum(item.igst), style: 'cellText', alignment: 'right' },
              ]),
            ] : [
              [
                { text: 'Tax Details', style: 'tableHeaderText', alignment: 'left' },
                { text: 'HSN/SAC', style: 'tableHeaderText', alignment: 'center' },
                { text: 'Rate', style: 'tableHeaderText', alignment: 'center' },
                { text: 'CGST Amount', style: 'tableHeaderText', alignment: 'right' },
                { text: 'SGST Amount', style: 'tableHeaderText', alignment: 'right' },
                { text: 'Total Tax', style: 'tableHeaderText', alignment: 'right' },
              ],
              ...items.map((item) => [
                { text: item.description, style: 'cellText' },
                { text: item.hsn_code || '-', style: 'cellText', alignment: 'center' },
                { text: `${item.gst_rate}%`, style: 'cellText', alignment: 'center' },
                { text: formatNum(item.cgst), style: 'cellText', alignment: 'right' },
                { text: formatNum(item.sgst), style: 'cellText', alignment: 'right' },
                { text: formatNum(item.cgst + item.sgst), style: 'cellText', alignment: 'right' },
              ]),
            ],
          },
          margin: [0, 0, 0, 8],
        },
      ] : []),
  ];

  const bankInfo = isPurchase ? {
    name: invoice.customer_bank_name || '-',
    account: invoice.customer_bank_account || '-',
    branch: invoice.customer_bank_branch || '-',
    ifsc: invoice.customer_bank_ifsc || '-',
  } : {
    name: company.bank_name || '-',
    account: company.bank_account || '-',
    branch: company.bank_branch || '-',
    ifsc: company.bank_ifsc || '-',
  };

  const secBank = [
      {
        stack: [
          { text: isPurchase ? 'Supplier Bank Details:' : 'Bank Details:', style: 'sectionTitle', margin: [0, 0, 0, 2] },
          {
            table: {
              widths: ['15%', '35%', '15%', '35%'],
              body: [
                [
                  { text: 'Bank Name', style: 'shippingLabel' },
                  { text: bankInfo.name, style: 'shippingValue' },
                  { text: 'Account No', style: 'shippingLabel' },
                  { text: bankInfo.account, style: 'shippingValue' },
                ],
                [
                  { text: 'Branch', style: 'shippingLabel' },
                  { text: bankInfo.branch, style: 'shippingValue' },
                  { text: 'IFSC Code', style: 'shippingLabel' },
                  { text: bankInfo.ifsc, style: 'shippingValue' },
                ],
              ],
            },
            layout: 'noBorders',
          },
        ],
        fillColor: tc.tint,
        margin: [0, 0, 0, 6],
      },

  ];

  const termsText = invoice.terms || theme.customTerms || '';
  const secDeclaration = [
      {
        stack: [
          { text: 'Declaration', style: 'sectionTitle', margin: [0, 0, 0, 2] },
          { text: `We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.${termsText ? ` ${termsText}` : ''}`, style: 'notesText' },
        ],
        margin: [0, 0, 0, 6],
      },
  ];

  const noteContent = invoice.notes || theme.customNotes;
  const secNotes = [
      noteContent ? [
        { text: 'Notes:', style: 'sectionTitle', margin: [0, 4, 0, 2] },
        { text: noteContent, style: 'notesText' },
      ] : [],
  ];

  const secFooter = [
      {
        columns: [
          { text: termsText, style: 'notesText', width: '*' },
          {
            width: 'auto',
            stack: [
              { text: `for ${supplier.name}`, style: 'companyDetail', alignment: 'right' },
              { text: '', margin: [0, 10] },
              { text: theme.signatureLabel || 'Authorised signatory', style: 'companyDetail', bold: true, alignment: 'right' },
            ],
            alignment: 'right',
          },
        ],
        margin: [0, 6, 0, 6],
      },
      { text: `SUBJECT TO ${company.jurisdiction_text || (supplier.address ? supplier.address.split(',').pop().trim().toUpperCase() : '')} JURISDICTION`, style: 'jurisdiction', margin: [0, 2, 0, 0] },
      { text: 'This is a Computer Generated Invoice', style: 'computerGen', margin: [0, 4, 0, 0] },
  ];

  // Theme assembly: saved section order, locked sections forced visible by
  // parseTheme. Data conditionals already applied inside each block.
  const SECTIONS = {
    header: secHeader, billTo: secBillTo, shipping: secShipping,
    items: secItems, totals: secTotals, words: secWords, tax: secTax,
    bank: secBank, declaration: secDeclaration, notes: secNotes, footer: secFooter,
  };

  const docDefinition = {
    pageSize: 'A4',
    pageMargins: [30, 30, 30, 30],
    content: theme.sections
      .filter((s) => sectionVisible(s.id) && SECTIONS[s.id])
      .flatMap((s) => SECTIONS[s.id]),
    styles: {
      companyName: { fontSize: 14, bold: true, color: '#222222', margin: [0, 0, 0, 3] },
      companyDetail: { fontSize: 8, color: '#555555', margin: [0, 1, 0, 0] },
      invoiceTitle: { fontSize: 18, bold: true, color: tc.title, margin: [0, 0, 0, 2] },
      invoiceNo: { fontSize: 10, bold: true, color: '#444444', margin: [0, 0, 0, 1] },
      invoiceDetail: { fontSize: 9, color: '#666666', margin: [0, 1, 0, 0] },
      sectionTitle: { fontSize: 9, bold: true, color: tc.label, margin: [0, 0, 0, 2] },
      valueText: { fontSize: 8, color: '#444444', margin: [0, 1, 0, 0] },
      itemsTable: { margin: [0, 4, 0, 0] },
      tableHeaderText: { fontSize: 7.5, bold: true, color: tc.bandText, fillColor: tc.band, margin: [3, 3, 3, 3] },
      cellText: { fontSize: 7.5, color: '#333333', margin: [2, 2, 2, 2] },
      shippingLabel: { fontSize: 7.5, bold: true, color: '#555555', margin: [1, 2, 1, 2] },
      shippingValue: { fontSize: 7.5, color: '#333333', margin: [1, 2, 1, 2] },
      totalLabel: { fontSize: 9, color: '#555555', margin: [0, 2, 0, 2] },
      totalValue: { fontSize: 9, color: '#333333', margin: [0, 2, 0, 2], alignment: 'right' },
      grandTotalLabel: { fontSize: 11, bold: true, color: tc.title, margin: [0, 3, 0, 3] },
      grandTotalValue: { fontSize: 11, bold: true, color: tc.title, margin: [0, 3, 0, 3], alignment: 'right' },
      amountWords: { fontSize: 8, color: '#333333', italics: true },
      notesText: { fontSize: 7.5, color: '#555555' },
      jurisdiction: { fontSize: 7, bold: true, color: '#666666', alignment: 'center' },
      computerGen: { fontSize: 7, bold: true, color: '#888888', alignment: 'center', italics: true },
      // Accent-driven styles, so themed elements share one source of truth.
      titlePill: { fontSize: 9, bold: true, color: tc.chipText, fillColor: tc.chipBg },
      accentMeta: { fontSize: 8, color: tc.label },
      accentPanel: { fontSize: 8, fillColor: tc.tint },
    },
    defaultStyle: {
      font: defaultFont,
    },
  };

  const pdfDoc = printer.createPdfKitDocument(docDefinition);
  const pdfDir = getPdfDir(company);
  const fileName = `${isPurchase ? 'Purchase' : 'Invoice'}_${invoice.invoice_no.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;
  const filePath = path.join(pdfDir, fileName);

  return new Promise((resolve, reject) => {
    const stream = fs.createWriteStream(filePath);
    pdfDoc.pipe(stream);
    pdfDoc.end();
    stream.on('finish', () => {
      resolve({ success: true, filePath, fileName });
    });
    stream.on('error', reject);
  });
}

function formatNum(num) {
  if (num === null || num === undefined) return '0.00';
  return Number(num).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Print the GENERATED invoice PDF (not a screenshot of the app).
// Re-generates first so the file on disk is current, then prints that exact
// file through a hidden window and the system print dialog.
async function printInvoice(invoiceId) {
  const gen = await generateInvoice(invoiceId);
  if (!gen || !gen.success || !gen.filePath) {
    throw new Error('Could not generate the PDF to print.');
  }
  const { BrowserWindow } = require('electron');
  const { pathToFileURL } = require('url');
  const win = new BrowserWindow({
    show: false,
    webPreferences: { plugins: true, nodeIntegration: false, contextIsolation: true },
  });
  try {
    await win.loadURL(pathToFileURL(gen.filePath).href);
    // Give the built-in PDF viewer a moment to render before printing
    await new Promise((r) => setTimeout(r, 900));
    await new Promise((resolve) => {
      try {
        win.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
          resolve({ success, failureReason });
        });
      } catch (e) {
        resolve({ success: false, failureReason: e.message });
      }
    }).then((r) => {
      if (!r.success && r.failureReason && r.failureReason !== 'cancelled') {
        throw new Error('Print failed: ' + r.failureReason);
      }
    });
    return { success: true, filePath: gen.filePath, fileName: gen.fileName };
  } finally {
    try { win.destroy(); } catch (e) {}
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
          { text: 'RUPEES  ', bold: true, fontSize: 7 },
          { text: `*** ${words} Only ***`, italics: true, fontSize: 8 }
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
    await win.loadURL(pathToFileURL(gen.filePath).href);
    await new Promise((r) => setTimeout(r, 900));
    await new Promise((resolve) => {
      try {
        win.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
          resolve({ success, failureReason });
        });
      } catch (e) {
        resolve({ success: false, failureReason: e.message });
      }
    }).then((r) => {
      if (!r.success && r.failureReason && r.failureReason !== 'cancelled') {
        throw new Error('Print failed: ' + r.failureReason);
      }
    });
    return { success: true, filePath: gen.filePath, fileName: gen.fileName };
  } finally {
    try { win.destroy(); } catch (e) {}
  }
}

module.exports = { generateInvoice, printInvoice, generateChequePdf, printCheque };

