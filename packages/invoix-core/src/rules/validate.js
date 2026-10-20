'use strict';

const fs = require('fs');
const path = require('path');

const VALID_NATURES = new Set(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']);

const REQUIRED_VOUCHER_TYPES = [
  'SALES', 'PURCHASE', 'RECEIPT', 'PAYMENT', 'CONTRA', 'JOURNAL',
  'DEBIT_NOTE', 'CREDIT_NOTE', 'SALES_ORDER', 'PURCHASE_ORDER',
  'DELIVERY_NOTE', 'RECEIPT_NOTE', 'JOB_MATERIAL_IN', 'JOB_MATERIAL_OUT',
  'PHYSICAL_STOCK', 'STOCK_JOURNAL', 'PAYROLL', 'POS',
  'REVERSING_JOURNAL', 'MEMORANDUM'
];

/**
 * Validates a single parsed rule definition.
 * Throws an Error with descriptive message if validation fails.
 *
 * @param {string} filenameOrKey
 * @param {object} ruleDef
 */
function validateRuleDef(filenameOrKey, ruleDef) {
  if (!ruleDef || typeof ruleDef !== 'object') {
    throw new Error(`[${filenameOrKey}] Rule definition must be a non-null object`);
  }

  if (typeof ruleDef.$schema !== 'string' || !ruleDef.$schema.trim()) {
    throw new Error(`[${filenameOrKey}] Missing or invalid '$schema' string`);
  }

  if (typeof ruleDef.version !== 'string' || !ruleDef.version.trim()) {
    throw new Error(`[${filenameOrKey}] Missing or invalid 'version' string`);
  }

  const base = path.basename(filenameOrKey, '.json');

  switch (base) {
    case 'tax.gst':
    case 'tax-gst': {
      if (ruleDef.regime !== 'INDIA' && ruleDef.regime !== 'GST') {
        throw new Error(`[${base}] regime must be 'INDIA' or 'GST'`);
      }
      if (!Array.isArray(ruleDef.slabs) || ruleDef.slabs.length === 0) {
        throw new Error(`[${base}] slabs must be a non-empty array`);
      }
      for (const slab of ruleDef.slabs) {
        if (typeof slab.rate !== 'number' || slab.rate < 0) {
          throw new Error(`[${base}] slab rate must be non-negative number`);
        }
        if (typeof slab.name !== 'string') {
          throw new Error(`[${base}] slab name must be string`);
        }
      }
      if (typeof ruleDef.interstate_rule !== 'string') {
        throw new Error(`[${base}] missing interstate_rule`);
      }
      break;
    }

    case 'tax.vat-gcc':
    case 'tax-vat-gcc': {
      if (ruleDef.regime !== 'GCC' && ruleDef.regime !== 'GCC_VAT') {
        throw new Error(`[${base}] regime must be 'GCC' or 'GCC_VAT'`);
      }
      if (typeof ruleDef.standard_rate !== 'number') {
        throw new Error(`[${base}] standard_rate must be a number`);
      }
      if (!Array.isArray(ruleDef.slabs) || ruleDef.slabs.length === 0) {
        throw new Error(`[${base}] slabs must be a non-empty array`);
      }
      break;
    }

    case 'tax.tds':
    case 'tax-tds': {
      if (!Array.isArray(ruleDef.sections) || ruleDef.sections.length === 0) {
        throw new Error(`[${base}] sections must be a non-empty array`);
      }
      for (const sec of ruleDef.sections) {
        if (typeof sec.section !== 'string') {
          throw new Error(`[${base}] section entry must have section string`);
        }
        const hasRate = typeof sec.rate === 'number' || typeof sec.rate_individual_huf === 'number' || typeof sec.rate_professional === 'number';
        if (!hasRate) {
          throw new Error(`[${base}] section entry must have a rate number`);
        }
      }
      break;
    }

    case 'tax.tcs':
    case 'tax-tcs': {
      if (!Array.isArray(ruleDef.sections) || ruleDef.sections.length === 0) {
        throw new Error(`[${base}] sections must be a non-empty array`);
      }
      for (const sec of ruleDef.sections) {
        if (typeof sec.section !== 'string' || typeof sec.rate !== 'number') {
          throw new Error(`[${base}] section entry must have section string and rate number`);
        }
      }
      break;
    }

    case 'tax.rcm':
    case 'tax-rcm': {
      if (!Array.isArray(ruleDef.categories) || ruleDef.categories.length === 0) {
        throw new Error(`[${base}] categories must be a non-empty array`);
      }
      break;
    }

    case 'tax.excise':
    case 'tax-excise': {
      if (!Array.isArray(ruleDef.duties) || ruleDef.duties.length === 0) {
        throw new Error(`[${base}] duties must be a non-empty array`);
      }
      break;
    }

    case 'ledger-groups': {
      if (!Array.isArray(ruleDef.groups) || ruleDef.groups.length === 0) {
        throw new Error(`[${base}] groups must be a non-empty array`);
      }
      for (const grp of ruleDef.groups) {
        if (!grp.code || !grp.name) {
          throw new Error(`[${base}] invalid group entry: ${JSON.stringify(grp)}`);
        }
      }
      break;
    }

    case 'voucher-types': {
      if (!Array.isArray(ruleDef.voucher_types) || ruleDef.voucher_types.length === 0) {
        throw new Error(`[${base}] voucher_types must be a non-empty array`);
      }
      const existingKeys = new Set(ruleDef.voucher_types.map(vt => vt.internal_key));
      for (const reqKey of REQUIRED_VOUCHER_TYPES) {
        if (!existingKeys.has(reqKey)) {
          throw new Error(`[${base}] missing required voucher type '${reqKey}'`);
        }
      }
      break;
    }

    case 'numbering': {
      if (!ruleDef.defaults || typeof ruleDef.defaults !== 'object') {
        throw new Error(`[${base}] defaults must be an object`);
      }
      if (!ruleDef.voucher_rules || typeof ruleDef.voucher_rules !== 'object') {
        throw new Error(`[${base}] voucher_rules must be an object`);
      }
      break;
    }

    case 'bank-reconciliation': {
      if (!ruleDef.scoring || typeof ruleDef.scoring !== 'object') {
        throw new Error(`[${base}] scoring must be an object`);
      }
      if (!ruleDef.tolerances || typeof ruleDef.tolerances !== 'object') {
        throw new Error(`[${base}] tolerances must be an object`);
      }
      break;
    }

    case 'gst.gstr1':
    case 'gst-gstr1':
    case 'gst.gstr3b':
    case 'gst-gstr3b': {
      if (!ruleDef.tables || typeof ruleDef.tables !== 'object' || Object.keys(ruleDef.tables).length === 0) {
        throw new Error(`[${base}] tables must be a non-empty object`);
      }
      break;
    }

    case 'gst.gstr2a-reconciliation':
    case 'gst-gstr2a-reconciliation': {
      if (!ruleDef.matching_criteria || typeof ruleDef.matching_criteria !== 'object' || !Array.isArray(ruleDef.matching_criteria.keys)) {
        throw new Error(`[${base}] matching_criteria must be an object with keys array`);
      }
      if (!Array.isArray(ruleDef.statuses) || ruleDef.statuses.length === 0) {
        throw new Error(`[${base}] statuses must be a non-empty array`);
      }
      break;
    }

    case 'gst.hsn-summary':
    case 'gst-hsn-summary': {
      if (!ruleDef.table || !Array.isArray(ruleDef.group_by) || !Array.isArray(ruleDef.metrics)) {
        throw new Error(`[${base}] missing table, group_by, or metrics`);
      }
      break;
    }

    case 'reports': {
      if (!Array.isArray(ruleDef.reports) || ruleDef.reports.length === 0) {
        throw new Error(`[${base}] reports must be a non-empty array`);
      }
      for (const rep of ruleDef.reports) {
        if (!rep.id || !rep.name || !rep.category) {
          throw new Error(`[${base}] report missing required fields: ${JSON.stringify(rep)}`);
        }
      }
      break;
    }

    default:
      break;
  }

  return true;
}

function validateAllRules(rulesDir) {
  const expectedPath = path.join(rulesDir, 'expected-files.json');
  if (!fs.existsSync(expectedPath)) {
    throw new Error(`expected-files.json not found in ${rulesDir}`);
  }

  const expectedFiles = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
  let passed = 0;

  for (const filename of expectedFiles) {
    const filePath = path.join(rulesDir, filename);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing expected rule file: ${filename}`);
    }

    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      throw new Error(`Failed to read ${filename}: ${err.message}`);
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON in ${filename}: ${err.message}`);
    }

    validateRuleDef(filename, parsed);
    passed++;
  }

  return { passed, total: expectedFiles.length };
}

module.exports = {
  validateRuleDef,
  validateAllRules,
  REQUIRED_VOUCHER_TYPES,
  VALID_NATURES,
};
