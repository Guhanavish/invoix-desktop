'use strict';

/**
 * Voucher Numbering System.
 * Supports AUTO, MANUAL, MANUAL_OVERRIDE, and NONE.
 */

const NumberingStyle = {
  AUTO: 'AUTO',
  MANUAL: 'MANUAL',
  MANUAL_OVERRIDE: 'MANUAL_OVERRIDE',
  NONE: 'NONE',
};

/**
 * Formats a voucher number given numbering parameters.
 *
 * @param {Object} config - { numbering_style, numbering_prefix, numbering_suffix, next_number, padLength }
 * @returns {{ voucherNo: string, nextNumber: number }}
 */
function generateVoucherNumber(config = {}) {
  const style = (config.numbering_style || NumberingStyle.AUTO).toUpperCase();
  const nextNumber = (parseInt(config.next_number, 10) || 0) + 1;
  const padLength = config.padLength || 4;
  const prefix = config.numbering_prefix ?? 'INV-';
  const suffix = config.numbering_suffix ?? '';

  if (style === NumberingStyle.NONE || style === NumberingStyle.MANUAL) {
    return {
      voucherNo: config.userProvidedNo || '',
      nextNumber: config.next_number || 0,
      requiresManualInput: true,
    };
  }

  const paddedNum = String(nextNumber).padStart(padLength, '0');
  const voucherNo = `${prefix}${paddedNum}${suffix}`;

  return {
    voucherNo,
    nextNumber,
    requiresManualInput: false,
  };
}

module.exports = {
  NumberingStyle,
  generateVoucherNumber,
};
