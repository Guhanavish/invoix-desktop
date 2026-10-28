'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CommandRegistry, SEED_COMMANDS, createDefaultRegistry } = require('../src/util/commands');

test('Command Palette Registry Suite (§Wave 1 Item 20)', async (t) => {
  await t.test('the registry rejects duplicate ids', () => {
    const registry = new CommandRegistry();
    registry.registerCommand({ id: 'cmd:test1', label: 'Test Command 1' });

    assert.throws(
      () => {
        registry.registerCommand({ id: 'cmd:test1', label: 'Duplicate Command' });
      },
      (err) => {
        assert.ok(err.message.includes("is already registered"));
        return true;
      }
    );
  });

  await t.test('a command resolves its target', () => {
    const registry = new CommandRegistry();
    let executed = false;
    registry.registerCommand({
      id: 'cmd:run-calc',
      label: 'Run Calculator',
      run: (val) => {
        executed = true;
        return val * 2;
      },
    });

    const result = registry.resolveAndRun('cmd:run-calc', 21);
    assert.equal(executed, true);
    assert.equal(result, 42);

    assert.throws(() => {
      registry.resolveAndRun('cmd:nonexistent');
    }, /not found/);
  });

  await t.test('search filters commands accurately', () => {
    const registry = createDefaultRegistry();

    // 1. Search for 'trial balance'
    const tbResults = registry.search('trial balance');
    assert.ok(tbResults.length >= 1);
    assert.equal(tbResults[0].id, 'report:trial-balance');

    // 2. Search for 'gstr1'
    const gstrResults = registry.search('gstr1');
    assert.ok(gstrResults.length >= 1);
    assert.ok(gstrResults.some((c) => c.id === 'report:gstr1'));

    // 3. Search for 'backup'
    const backupResults = registry.search('backup');
    assert.ok(backupResults.length >= 1);
    assert.ok(backupResults.some((c) => c.id === 'action:backup-now'));

    // 4. Verify all 25 catalogue reports are present in registry
    const all = registry.getCommands();
    const reports = all.filter((c) => c.group === 'Reports');
    assert.equal(reports.length, 25, 'All 25 reports must be registered');
  });
});
