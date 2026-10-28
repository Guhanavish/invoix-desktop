'use strict';

/**
 * Report Exporters (§6.4)
 * Formats:
 * - CSV: UTF-8 with BOM (\uFEFF) and RFC-4180 quoting
 * - JSON: deterministic formatted string
 * - XLSX: SheetJS workbook buffer / stream
 * - PDF: Structured pdfmake document definition
 */

function escapeCsvValue(val) {
  if (val === null || val === undefined) return '""';
  if (typeof val === 'object') {
    val = JSON.stringify(val);
  }
  const str = String(val);
  return `"${str.replace(/"/g, '""')}"`;
}

function extractReportRows(reportSlug, data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.accounts)) return data.accounts;
  if (Array.isArray(data.invoices)) return data.invoices;
  if (Array.isArray(data.bills)) return data.bills;
  if (Array.isArray(data.parties)) return data.parties;
  if (Array.isArray(data.items)) return data.items;
  if (Array.isArray(data.entries)) return data.entries;
  if (Array.isArray(data.godowns)) return data.godowns;
  if (Array.isArray(data.sections)) return data.sections;
  if (Array.isArray(data.cheques)) return data.cheques;
  if (Array.isArray(data.batches)) return data.batches;
  if (Array.isArray(data.employees)) return data.employees;
  return [data];
}

function exportToCsv(reportSlug, reportResult) {
  const rows = extractReportRows(reportSlug, reportResult.data);
  if (rows.length === 0) {
    return '\uFEFF';
  }

  // Flatten nested objects if any for CSV columns
  const first = rows[0];
  const keys = Object.keys(first).filter(k => typeof first[k] !== 'function');

  const lines = [keys.map(escapeCsvValue).join(',')];
  for (const r of rows) {
    const rowValues = keys.map(k => escapeCsvValue(r[k]));
    lines.push(rowValues.join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}

function exportToJson(reportSlug, reportResult) {
  return JSON.stringify(reportResult, null, 2);
}

function exportToXlsxBuffer(reportSlug, reportResult) {
  let XLSX;
  try {
    XLSX = require('xlsx');
  } catch {
    throw new Error('SheetJS (xlsx) is required for Excel export');
  }

  const wb = XLSX.utils.book_new();
  const rows = extractReportRows(reportSlug, reportResult.data);

  let ws;
  if (reportSlug === 'sales-register' && rows.length > 0) {
    // Build specialized Sales Register sheet with live Excel formulas (§Wave 4, Item 38)
    const headers = ['Invoice No', 'Date', 'Party Name', 'Taxable Amount', 'CGST', 'SGST', 'IGST', 'Total'];
    const aoa = [headers];

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const invNo = r.voucher_no || r.invoice_no || `INV-${idx + 1}`;
      const invDate = r.voucher_date || r.invoice_date || '';
      const party = r.party_name || r.customer_name || 'Cash Customer';
      const taxable = Number(r.taxable_value || r.taxable_amount || r.sub_total || 0);
      aoa.push([invNo, invDate, party, taxable, 0, 0, 0, 0]);
    }

    ws = XLSX.utils.aoa_to_sheet(aoa);

    // Apply live Excel formulas to each row
    for (let idx = 0; idx < rows.length; idx++) {
      const rowNum = idx + 2; // 1-indexed, header is row 1
      const r = rows[idx];
      const hasIgst = Number(r.igst_total || r.igst || 0) > 0;

      if (hasIgst) {
        ws[`E${rowNum}`] = { t: 'n', v: 0 };
        ws[`F${rowNum}`] = { t: 'n', v: 0 };
        ws[`G${rowNum}`] = { t: 'n', f: `ROUND(D${rowNum}*0.18,2)` };
      } else {
        ws[`E${rowNum}`] = { t: 'n', f: `ROUND(D${rowNum}*0.09,2)` };
        ws[`F${rowNum}`] = { t: 'n', f: `ROUND(D${rowNum}*0.09,2)` };
        ws[`G${rowNum}`] = { t: 'n', v: 0 };
      }
      ws[`H${rowNum}`] = { t: 'n', f: `SUM(D${rowNum}:G${rowNum})` };
    }

    // Add Grand Total row with SUM formulas
    const lastRow = rows.length + 1;
    const totalRow = rows.length + 2;
    XLSX.utils.sheet_add_aoa(ws, [['TOTAL', '', '', null, null, null, null, null]], { origin: `A${totalRow}` });
    ws[`D${totalRow}`] = { t: 'n', f: `SUM(D2:D${lastRow})` };
    ws[`E${totalRow}`] = { t: 'n', f: `SUM(E2:E${lastRow})` };
    ws[`F${totalRow}`] = { t: 'n', f: `SUM(F2:F${lastRow})` };
    ws[`G${totalRow}`] = { t: 'n', f: `SUM(G2:G${lastRow})` };
    ws[`H${totalRow}`] = { t: 'n', f: `SUM(H2:H${lastRow})` };
  } else {
    ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ info: 'No data' }]);
  }

  const sheetName = reportSlug.slice(0, 31).replace(/[:\\\/\?\*\[\]]/g, '_');
  XLSX.utils.book_append_sheet(wb, ws, sheetName);

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function exportToPdfDocDefinition(reportSlug, reportResult, options = {}) {
  const rows = extractReportRows(reportSlug, reportResult.data);
  const title = (reportSlug || 'Report').toUpperCase().replace(/-/g, ' ');

  if (rows.length === 0) {
    return {
      content: [
        { text: title, style: 'header' },
        { text: 'No records found for the requested period.', margin: [0, 10, 0, 0] },
      ],
      styles: { header: { fontSize: 16, bold: true, margin: [0, 0, 0, 10] } },
    };
  }

  const keys = Object.keys(rows[0]).slice(0, 7); // keep table readable
  const body = [keys.map(k => ({ text: k.toUpperCase().replace(/_/g, ' '), bold: true }))];

  for (const r of rows.slice(0, 200)) {
    body.push(keys.map(k => String(r[k] !== undefined && r[k] !== null ? r[k] : '')));
  }

  return {
    content: [
      { text: title, style: 'header' },
      {
        table: {
          headerRows: 1,
          widths: keys.map(() => '*'),
          body,
        },
      },
    ],
    styles: {
      header: { fontSize: 14, bold: true, margin: [0, 0, 0, 10] },
    },
    defaultStyle: { fontSize: 9 },
  };
}

function exportReport(reportSlug, reportResult, format = 'json', options = {}) {
  const fmt = (format || 'json').toLowerCase();
  switch (fmt) {
    case 'csv':
      return { contentType: 'text/csv; charset=utf-8', data: exportToCsv(reportSlug, reportResult) };
    case 'json':
      return { contentType: 'application/json; charset=utf-8', data: exportToJson(reportSlug, reportResult) };
    case 'xlsx':
      return { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: exportToXlsxBuffer(reportSlug, reportResult) };
    case 'pdf':
      return { contentType: 'application/json', docDefinition: exportToPdfDocDefinition(reportSlug, reportResult, options) };
    default:
      throw new Error(`Unsupported export format: '${format}'`);
  }
}

module.exports = {
  exportReport,
  exportToCsv,
  exportToJson,
  exportToXlsxBuffer,
  exportToPdfDocDefinition,
  extractReportRows,
};
