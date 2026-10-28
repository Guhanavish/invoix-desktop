'use strict';

/**
 * In-memory Command Palette registry and fuzzy finder.
 */
class CommandRegistry {
  constructor() {
    this._commands = new Map();
  }

  /**
   * Registers a command. Rejects duplicates.
   */
  registerCommand({ id, label, group = 'General', keywords = [], shortcut = '', run = null } = {}) {
    if (!id || typeof id !== 'string') {
      throw new Error('Command must have a valid string id');
    }
    if (!label || typeof label !== 'string') {
      throw new Error('Command must have a valid string label');
    }
    if (this._commands.has(id)) {
      throw new Error(`Command with id '${id}' is already registered`);
    }

    const cmd = {
      id,
      label,
      group,
      keywords: Array.isArray(keywords) ? keywords : [String(keywords)],
      shortcut,
      run: typeof run === 'function' ? run : () => id,
    };
    this._commands.set(id, cmd);
    return cmd;
  }

  /**
   * Unregisters a command by id.
   */
  unregisterCommand(id) {
    return this._commands.delete(id);
  }

  /**
   * Clears all registered commands.
   */
  clear() {
    this._commands.clear();
  }

  /**
   * Retrieves all registered commands.
   */
  getCommands() {
    return Array.from(this._commands.values());
  }

  /**
   * Resolves a command by id and executes it.
   */
  resolveAndRun(id, ...args) {
    const cmd = this._commands.get(id);
    if (!cmd) {
      throw new Error(`Command '${id}' not found`);
    }
    return cmd.run(...args);
  }

  /**
   * Filters commands by query string (matching label, group, keywords, or id).
   */
  search(query = '') {
    const q = String(query || '').trim().toLowerCase();
    const list = this.getCommands();
    if (!q) return list;

    return list.filter((c) => {
      if (c.label.toLowerCase().includes(q)) return true;
      if (c.group.toLowerCase().includes(q)) return true;
      if (c.id.toLowerCase().includes(q)) return true;
      if (c.keywords.some((k) => k.toLowerCase().includes(q))) return true;
      return false;
    });
  }
}

/**
 * 25 Catalogue report commands definition
 */
const REPORT_COMMANDS = [
  { id: 'report:trial-balance', label: 'Report: Trial Balance', group: 'Reports', keywords: ['tb', 'accounts', 'ledger'] },
  { id: 'report:balance-sheet', label: 'Report: Balance Sheet', group: 'Reports', keywords: ['bs', 'assets', 'liabilities'] },
  { id: 'report:profit-and-loss', label: 'Report: Profit & Loss (P&L)', group: 'Reports', keywords: ['pnl', 'income', 'expense'] },
  { id: 'report:cash-and-bank', label: 'Report: Cash & Bank Summary', group: 'Reports', keywords: ['cash', 'bank', 'liquidity'] },
  { id: 'report:cash-flow', label: 'Report: Cash Flow Statement', group: 'Reports', keywords: ['cash flow', 'inflow', 'outflow'] },
  { id: 'report:day-book', label: 'Report: Day Book', group: 'Reports', keywords: ['daily', 'transactions', 'vouchers'] },
  { id: 'report:sales-register', label: 'Report: Sales Register', group: 'Reports', keywords: ['sales', 'outward', 'invoices'] },
  { id: 'report:purchase-register', label: 'Report: Purchase Register', group: 'Reports', keywords: ['purchase', 'inward', 'bills'] },
  { id: 'report:outstanding', label: 'Report: Outstanding & Ageing', group: 'Reports', keywords: ['receivables', 'payables', 'due'] },
  { id: 'report:stock-summary', label: 'Report: Stock Summary', group: 'Reports', keywords: ['inventory', 'stock', 'items'] },
  { id: 'report:stock-ageing', label: 'Report: Stock Ageing', group: 'Reports', keywords: ['slow moving', 'inventory ageing'] },
  { id: 'report:stock-valuation', label: 'Report: Stock Valuation', group: 'Reports', keywords: ['fifo', 'cost', 'inventory value'] },
  { id: 'report:reorder', label: 'Report: Reorder Status', group: 'Reports', keywords: ['reorder level', 'minimum stock'] },
  { id: 'report:batch-expiry', label: 'Report: Batch Expiry', group: 'Reports', keywords: ['expiry', 'expired goods', 'batches'] },
  { id: 'report:bank-reconciliation', label: 'Report: Bank Reconciliation (BRS)', group: 'Reports', keywords: ['recon', 'brs', 'bank'] },
  { id: 'report:pdc', label: 'Report: Post-Dated Cheques (PDC)', group: 'Reports', keywords: ['cheques', 'pdc', 'cleared'] },
  { id: 'report:tds-summary', label: 'Report: TDS Summary', group: 'Reports', keywords: ['tax deducted', 'tds', 'withholding'] },
  { id: 'report:tcs-summary', label: 'Report: TCS Summary', group: 'Reports', keywords: ['tax collected', 'tcs'] },
  { id: 'report:gstr1', label: 'Report: GSTR-1 Return', group: 'Reports', keywords: ['gst', 'gstr1', 'outward supplies'] },
  { id: 'report:gstr3b', label: 'Report: GSTR-3B Return', group: 'Reports', keywords: ['gst', 'gstr3b', 'monthly return'] },
  { id: 'report:gstr2a-reconciliation', label: 'Report: GSTR-2A/2B Reconciliation', group: 'Reports', keywords: ['itc', '2a', '2b'] },
  { id: 'report:excise-register', label: 'Report: Excise Register', group: 'Reports', keywords: ['excise'] },
  { id: 'report:payroll-register', label: 'Report: Payroll Register', group: 'Reports', keywords: ['salary', 'wages', 'employees'] },
  { id: 'report:godown-summary', label: 'Report: Godown Summary', group: 'Reports', keywords: ['warehouse', 'locations'] },
  { id: 'report:ledger-statement', label: 'Report: Ledger Statement', group: 'Reports', keywords: ['statement of account', 'party ledger'] },
];

/**
 * Standard seed commands
 */
const SEED_COMMANDS = [
  // Navigation
  { id: 'nav:dashboard', label: 'Go to Dashboard', group: 'Navigation', shortcut: 'Ctrl+1', keywords: ['home', 'overview'] },
  { id: 'nav:invoices', label: 'Go to Invoices', group: 'Navigation', shortcut: 'Ctrl+2', keywords: ['bills', 'sales'] },
  { id: 'nav:ledger', label: 'Go to Ledger', group: 'Navigation', shortcut: 'Ctrl+3', keywords: ['parties', 'accounts'] },
  { id: 'nav:accounting', label: 'Go to Accounting', group: 'Navigation', shortcut: 'Ctrl+4', keywords: ['vouchers', 'double entry', 'chart'] },
  { id: 'nav:reports', label: 'Go to GST & Reports', group: 'Navigation', shortcut: 'Ctrl+5', keywords: ['compliance', 'returns'] },
  { id: 'nav:customers', label: 'Go to Customers', group: 'Navigation', shortcut: 'Ctrl+6', keywords: ['clients', 'debtors'] },
  { id: 'nav:products', label: 'Go to Products', group: 'Navigation', shortcut: 'Ctrl+7', keywords: ['items', 'inventory'] },
  { id: 'nav:tax-units', label: 'Go to Tax Units & GSTINs', group: 'Navigation', shortcut: 'Ctrl+8', keywords: ['gstin', 'branches', 'multi-gstin'] },
  { id: 'nav:settings', label: 'Go to Settings', group: 'Navigation', shortcut: 'Ctrl+9', keywords: ['config', 'sync', 'backup'] },

  // New Vouchers
  { id: 'voucher:new:sales', label: 'New Sales Voucher', group: 'Vouchers', keywords: ['sale', 'tax invoice'] },
  { id: 'voucher:new:purchase', label: 'New Purchase Voucher', group: 'Vouchers', keywords: ['purchase', 'vendor bill'] },
  { id: 'voucher:new:receipt', label: 'New Receipt Voucher', group: 'Vouchers', keywords: ['receipt', 'incoming cash', 'bank receipt'] },
  { id: 'voucher:new:payment', label: 'New Payment Voucher', group: 'Vouchers', keywords: ['payment', 'vendor payment', 'expense'] },
  { id: 'voucher:new:contra', label: 'New Contra Voucher', group: 'Vouchers', keywords: ['contra', 'bank transfer', 'cash deposit'] },
  { id: 'voucher:new:journal', label: 'New Journal Voucher', group: 'Vouchers', keywords: ['journal', 'jv', 'adjustment'] },

  // Actions
  { id: 'action:backup-now', label: 'Backup Database Now', group: 'Actions', keywords: ['backup', 'save', 'snapshot'] },
  { id: 'action:sync-now', label: 'Sync with Cloud Now', group: 'Actions', keywords: ['sync', 'cloud', 'push'] },
  { id: 'action:export-diagnostics', label: 'Export Diagnostics Package', group: 'Actions', keywords: ['support', 'zip', 'diagnostics'] },
  { id: 'action:global-search', label: 'Global Search', group: 'Actions', shortcut: 'Ctrl+Shift+F', keywords: ['find', 'lookup'] },

  // All 25 catalogue reports
  ...REPORT_COMMANDS
];

/**
 * Factory to create a pre-seeded registry
 */
function createDefaultRegistry() {
  const reg = new CommandRegistry();
  for (const cmd of SEED_COMMANDS) {
    reg.registerCommand(cmd);
  }
  return reg;
}

module.exports = {
  CommandRegistry,
  REPORT_COMMANDS,
  SEED_COMMANDS,
  createDefaultRegistry,
  defaultRegistry: createDefaultRegistry(),
};
