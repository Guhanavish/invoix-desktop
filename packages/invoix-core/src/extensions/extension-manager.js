'use strict';

const clock = require('../util/clock');

/**
 * Invoix Open Extension System (§Wave 5, Item 48).
 * Enables modular developer extensions to register reports, UI hooks, and custom business rules.
 */
class ExtensionManager {
  constructor(reportEngine = null) {
    this._extensions = new Map();
    this._reportEngine = reportEngine;
  }

  /**
   * Registers a new extension.
   *
   * @param {Object} manifest - Extension manifest metadata
   * @param {string} manifest.id - Unique extension identifier
   * @param {string} manifest.name - User-facing title
   * @param {string} manifest.version - Semantic version string
   * @param {Array<Object>} [manifest.reports] - Custom reports provided by the extension
   * @param {Object} [implementation={}] - Optional hook handlers and methods
   * @returns {Object} Registration result
   */
  registerExtension(manifest, implementation = {}) {
    if (!manifest || !manifest.id || !manifest.name) {
      throw new Error('Extension manifest must provide valid id and name');
    }

    if (this._extensions.has(manifest.id)) {
      throw new Error(`Extension with ID '${manifest.id}' is already registered`);
    }

    const extRecord = {
      manifest: {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version || '1.0.0',
        description: manifest.description || '',
        author: manifest.author || 'Invoix Community',
        reports: manifest.reports || []
      },
      implementation,
      status: 'ACTIVE',
      registeredAt: clock.now()
    };

    // If extension supplies custom reports and ReportEngine is available, register them
    if (this._reportEngine && Array.isArray(manifest.reports)) {
      for (const rep of manifest.reports) {
        if (typeof rep.execute === 'function') {
          this._reportEngine.registerCustomReport(rep.id, rep);
        }
      }
    }

    this._extensions.set(manifest.id, extRecord);
    return { success: true, extensionId: manifest.id };
  }

  /**
   * Unregisters an installed extension and cleans up its reports.
   *
   * @param {string} id - Extension ID
   * @returns {boolean} True if removed
   */
  unregisterExtension(id) {
    const ext = this._extensions.get(id);
    if (!ext) return false;

    if (this._reportEngine && Array.isArray(ext.manifest.reports)) {
      for (const rep of ext.manifest.reports) {
        this._reportEngine.unregisterCustomReport?.(rep.id);
      }
    }

    return this._extensions.delete(id);
  }

  /**
   * Lists all registered extensions.
   *
   * @returns {Array<Object>} Installed extensions
   */
  listExtensions() {
    return Array.from(this._extensions.values()).map(e => ({
      ...e.manifest,
      status: e.status,
      registeredAt: e.registeredAt
    }));
  }

  /**
   * Retrieves an extension by its ID.
   *
   * @param {string} id
   * @returns {Object|null}
   */
  getExtension(id) {
    const ext = this._extensions.get(id);
    return ext ? { ...ext.manifest, status: ext.status } : null;
  }

  /**
   * Fires an extension hook event across all active extensions.
   *
   * @param {string} hookName
   * @param {Object} payload
   * @returns {Array} Results from hook handlers
   */
  triggerHook(hookName, payload = {}) {
    const results = [];
    for (const [id, ext] of this._extensions) {
      if (ext.status === 'ACTIVE' && ext.implementation && typeof ext.implementation[hookName] === 'function') {
        try {
          const res = ext.implementation[hookName](payload);
          results.push({ extensionId: id, result: res });
        } catch (err) {
          console.warn(`[extension:${id}] Hook ${hookName} threw: ${err.message}`);
        }
      }
    }
    return results;
  }
}

// Global default extension manager instance
const defaultExtensionManager = new ExtensionManager();

module.exports = {
  ExtensionManager,
  extensionManager: defaultExtensionManager
};
