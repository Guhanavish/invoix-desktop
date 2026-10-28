'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { ExtensionManager } = require('../src');

test('Open Extension API Suite (§Wave 5, Item 48 / S5)', async (t) => {
  await t.test('1. registers extension and lists in active extensions', () => {
    const mgr = new ExtensionManager();

    const manifest = {
      id: 'ext-custom-manufacturing',
      name: 'Manufacturing & Job Work Pack',
      version: '1.2.0',
      author: 'Invoix Partner Labs'
    };

    const res = mgr.registerExtension(manifest);
    assert.strictEqual(res.success, true);

    const list = mgr.listExtensions();
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].id, 'ext-custom-manufacturing');
    assert.strictEqual(list[0].status, 'ACTIVE');
  });

  await t.test('2. custom reports register dynamically and appear in catalogue', () => {
    const mockReportEngine = {
      registered: {},
      registerCustomReport(id, def) {
        this.registered[id] = def;
      },
      unregisterCustomReport(id) {
        delete this.registered[id];
      }
    };

    const mgr = new ExtensionManager(mockReportEngine);

    mgr.registerExtension({
      id: 'ext-textile-suite',
      name: 'Textile Industry Reports',
      reports: [
        {
          id: 'textile-loom-efficiency',
          name: 'Loom Production & Shrinkage Report',
          execute: () => ({ rows: [] })
        }
      ]
    });

    assert.ok(mockReportEngine.registered['textile-loom-efficiency'], 'Report must be registered in engine');

    // Unregister
    mgr.unregisterExtension('ext-textile-suite');
    assert.strictEqual(mockReportEngine.registered['textile-loom-efficiency'], undefined);
  });
});
