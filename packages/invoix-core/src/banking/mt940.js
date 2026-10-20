'use strict';

const { round2 } = require('../util/money');

/**
 * Parses a SWIFT MT940 bank statement text into structured statement objects.
 * Format specification per Section 15.3:
 * :20:Reference
 * :25:Account
 * :28C:StatementNumber/Date
 * :60F:CurrencyOpeningBalance (e.g. C260101INR100000,00)
 * :61:DateValueDebitCreditAmount (e.g. 2601050105D5000,00NTRFNONREF//12345)
 * :86:Narrative / description
 * :62F:CurrencyClosingBalance
 */
function parseMT940(content) {
  if (!content || typeof content !== 'string') {
    return { statement: null, lines: [], errors: ['Empty MT940 content'] };
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let currentTag = '';
  let currentBlock = '';
  const tags = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith(':') && /^:\d{2}[A-Z]?:/.test(line)) {
      if (currentTag) {
        tags.push({ tag: currentTag, value: currentBlock });
      }
      const match = line.match(/^:(\d{2}[A-Z]?):(.*)$/);
      currentTag = match[1];
      currentBlock = match[2];
    } else if (currentTag) {
      currentBlock += (currentBlock ? ' ' : '') + line;
    }
  }
  if (currentTag) {
    tags.push({ tag: currentTag, value: currentBlock });
  }

  const statement = {
    reference: '',
    accountNumber: '',
    statementNumber: '',
    currency: 'INR',
    openingBalance: 0,
    openingDate: '',
    openingType: 'C',
    closingBalance: 0,
    closingDate: '',
    closingType: 'C'
  };

  const statementLines = [];
  let pendingLine = null;

  for (const item of tags) {
    const { tag, value } = item;

    if (tag === '20') {
      statement.reference = value;
    } else if (tag === '25') {
      statement.accountNumber = value;
    } else if (tag === '28C') {
      statement.statementNumber = value;
    } else if (tag === '60F' || tag === '60M') {
      // e.g. C260101INR100000,00
      const dc = value.slice(0, 1);
      const datePart = value.slice(1, 7);
      const cur = value.slice(7, 10);
      const amtStr = value.slice(10).replace(',', '.');
      statement.openingType = dc;
      statement.openingDate = `20${datePart.slice(0, 2)}-${datePart.slice(2, 4)}-${datePart.slice(4, 6)}`;
      statement.currency = cur;
      statement.openingBalance = round2(parseFloat(amtStr) || 0) * (dc === 'D' ? -1 : 1);
    } else if (tag === '61') {
      if (pendingLine) {
        statementLines.push(pendingLine);
        pendingLine = null;
      }

      // :61:YYMMDD[MMDD] [D/C/RC/RD] [Amount] [TxType] [Ref]
      // e.g. 2606010601D15000,00NTRFREF123//CHQ001
      const dateVal = value.slice(0, 6);
      const year = '20' + dateVal.slice(0, 2);
      const month = dateVal.slice(2, 4);
      const day = dateVal.slice(4, 6);
      const statementDate = `${year}-${month}-${day}`;

      let rest = value.slice(6);
      // Optional 4 digit entry date
      if (/^\d{4}/.test(rest)) {
        rest = rest.slice(4);
      }

      // Debit / Credit indicator
      let isCredit = false;
      if (rest.startsWith('CR') || rest.startsWith('RC')) {
        isCredit = true;
        rest = rest.slice(2);
      } else if (rest.startsWith('DR') || rest.startsWith('RD')) {
        isCredit = false;
        rest = rest.slice(2);
      } else if (rest.startsWith('C')) {
        isCredit = true;
        rest = rest.slice(1);
      } else if (rest.startsWith('D')) {
        isCredit = false;
        rest = rest.slice(1);
      }

      // Parse amount (ends at first letter)
      const amtMatch = rest.match(/^([0-9]+[.,][0-9]{0,2})/);
      let amount = 0;
      let reference = '';
      if (amtMatch) {
        amount = round2(parseFloat(amtMatch[1].replace(',', '.')) || 0);
        rest = rest.slice(amtMatch[1].length);
        // rest starts with 4-letter transaction type e.g. 'NTRF'
        if (rest.length >= 4) {
          rest = rest.slice(4);
        }
        reference = rest.trim();
      }

      pendingLine = {
        statementDate,
        debit: isCredit ? 0 : amount,
        credit: isCredit ? amount : 0,
        amount,
        isCredit,
        reference,
        description: '',
        source: 'MT940'
      };
    } else if (tag === '86') {
      if (pendingLine) {
        pendingLine.description = value.trim();
        statementLines.push(pendingLine);
        pendingLine = null;
      }
    } else if (tag === '62F' || tag === '62M') {
      if (pendingLine) {
        statementLines.push(pendingLine);
        pendingLine = null;
      }
      const dc = value.slice(0, 1);
      const datePart = value.slice(1, 7);
      const amtStr = value.slice(10).replace(',', '.');
      statement.closingType = dc;
      statement.closingDate = `20${datePart.slice(0, 2)}-${datePart.slice(2, 4)}-${datePart.slice(4, 6)}`;
      statement.closingBalance = round2(parseFloat(amtStr) || 0) * (dc === 'D' ? -1 : 1);
    }
  }

  if (pendingLine) {
    statementLines.push(pendingLine);
  }

  return {
    statement,
    lines: statementLines
  };
}

/**
 * Parses generic CSV bank statement text.
 */
function parseBankCsv(csvContent) {
  if (!csvContent || typeof csvContent !== 'string') {
    return { lines: [], errors: ['Empty CSV content'] };
  }

  const rows = csvContent.replace(/\r\n/g, '\n').split('\n').filter(r => r.trim());
  if (rows.length < 2) {
    return { lines: [], errors: ['CSV has no data rows'] };
  }

  // Parse header
  const header = rows[0].split(',').map(h => h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  const dateIdx = header.findIndex(h => h.includes('date') && !h.includes('value'));
  const valDateIdx = header.findIndex(h => h.includes('value') || h.includes('valdate'));
  const descIdx = header.findIndex(h => h.includes('desc') || h.includes('particular') || h.includes('narration'));
  const refIdx = header.findIndex(h => h.includes('ref') || h.includes('chq') || h.includes('cheque'));
  const debitIdx = header.findIndex(h => h.includes('debit') || h.includes('dr') || h.includes('withdrawal'));
  const creditIdx = header.findIndex(h => h.includes('credit') || h.includes('cr') || h.includes('deposit'));
  const balIdx = header.findIndex(h => h.includes('balance') || h.includes('bal'));

  const parsedLines = [];

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i].split(',').map(c => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 3) continue;

    const dateStr = cols[dateIdx >= 0 ? dateIdx : 0] || '';
    const desc = descIdx >= 0 ? cols[descIdx] : '';
    const ref = refIdx >= 0 ? cols[refIdx] : '';
    const debit = debitIdx >= 0 ? round2(parseFloat(cols[debitIdx]) || 0) : 0;
    const credit = creditIdx >= 0 ? round2(parseFloat(cols[creditIdx]) || 0) : 0;
    const balance = balIdx >= 0 ? round2(parseFloat(cols[balIdx]) || 0) : 0;

    if (debit > 0 || credit > 0) {
      parsedLines.push({
        statementDate: dateStr,
        description: desc,
        reference: ref,
        debit,
        credit,
        balance,
        source: 'CSV'
      });
    }
  }

  return { lines: parsedLines };
}

module.exports = {
  parseMT940,
  parseBankCsv
};
