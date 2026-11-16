'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { getDraft, saveDraft, clearDraft, getDraftPath } = require('../src/main/services/draft-service');

test('Feature A & Auto-Resume: Draft recovery stores encrypted file and restores full state', () => {
  const companyId = 998;
  clearDraft(companyId);

  const sampleData = {
    customer: { id: 10, name: 'Acme Corp', gstin: '27AABCU9603R1ZM' },
    invoice: { invoice_date: '2026-11-05', type: 'Sales', place_of_supply: '27', notes: 'Urgent delivery' },
    shipping: { delivery_note_ref: 'DN-101' },
    items: [
      {
        id: 'line_alpha_1',
        description: 'Industrial Widget A',
        hsn_code: '8471',
        quantity: 5,
        rate: 1200,
        gst_rate: 18,
        rate_source: 'master',
        manual_override: false,
      },
      {
        id: 'line_beta_2',
        description: 'Custom Service Work',
        hsn_code: '9983',
        quantity: 1,
        rate: 5000,
        gst_rate: 12,
        rate_source: 'manual',
        manual_override: true,
      },
    ],
    active_sections: { show_shipping: true, last_focused_field: 'line_beta_2_rate' },
    active_modal: {
      type: 'product',
      lineId: 'line_alpha_1',
      formData: { name: 'New Widget Partial', price: 99 },
      isExpanded: true,
    },
  };

  // 1. Save initial draft
  const saveRes = saveDraft(companyId, sampleData);
  assert.equal(saveRes.success, true);
  assert.ok(saveRes.saved_at);
  assert.ok(saveRes.draft_id);
  assert.ok(saveRes.submission_id);
  assert.equal(saveRes.revision, 1);

  const filePath = getDraftPath(companyId);
  assert.ok(fs.existsSync(filePath), 'Draft file should exist on disk');

  // 2. Encryption verification: File must NOT be raw plaintext JSON
  const rawBytes = fs.readFileSync(filePath);
  assert.throws(() => {
    JSON.parse(rawBytes.toString('utf8'));
  }, 'Encrypted file cannot be parsed as raw JSON');
  assert.ok(rawBytes.subarray(0, 9).toString('ascii').startsWith('INVOIXDB1'), 'Encrypted file must have INVOIXDB1 magic');

  // 3. Retrieval verification
  const restored = getDraft(companyId);
  assert.ok(restored, 'Restored draft must be present');
  assert.equal(restored.schema_version, 2);
  assert.equal(restored.company_id, companyId);
  assert.equal(restored.revision, 1);
  assert.equal(restored.draft_id, saveRes.draft_id);
  assert.equal(restored.submission_id, saveRes.submission_id);
  assert.equal(restored.customer.name, 'Acme Corp');
  assert.equal(restored.invoice.notes, 'Urgent delivery');
  assert.equal(restored.shipping.delivery_note_ref, 'DN-101');
  assert.equal(restored.items.length, 2);
  assert.equal(restored.items[0].id, 'line_alpha_1');
  assert.equal(restored.items[0].gst_rate, 18);
  assert.equal(restored.items[0].rate_source, 'master');
  assert.equal(restored.items[1].id, 'line_beta_2');
  assert.equal(restored.items[1].manual_override, true);
  assert.equal(restored.active_sections.show_shipping, true);
  assert.equal(restored.active_modal.formData.name, 'New Widget Partial');

  // 4. Ordered revisions: Increment revision on second save
  const updatedData = {
    ...sampleData,
    revision: 2,
    draft_id: restored.draft_id,
    submission_id: restored.submission_id,
    invoice: { ...sampleData.invoice, notes: 'Updated notes revision 2' },
  };
  const saveRes2 = saveDraft(companyId, updatedData);
  assert.equal(saveRes2.success, true);
  assert.equal(saveRes2.revision, 2);

  // 5. Stale save rejection: An older or equal revision must be rejected
  const staleData = {
    ...sampleData,
    revision: 1, // Stale! Current is 2
    draft_id: restored.draft_id,
    submission_id: restored.submission_id,
    invoice: { ...sampleData.invoice, notes: 'Stale attempt' },
  };
  const staleRes = saveDraft(companyId, staleData);
  assert.equal(staleRes.success, false);
  assert.equal(staleRes.error, 'STALE_REVISION');

  // Verify disk still has revision 2
  const checkCurrent = getDraft(companyId);
  assert.equal(checkCurrent.revision, 2);
  assert.equal(checkCurrent.invoice.notes, 'Updated notes revision 2');

  // 6. Company isolation verification
  const otherCompanyDraft = getDraft(999);
  assert.equal(otherCompanyDraft, null, 'Draft must not leak across companies');

  // 7. Clear draft
  const clearRes = clearDraft(companyId);
  assert.equal(clearRes.success, true);
  assert.equal(fs.existsSync(filePath), false, 'Draft file must be deleted upon clearing');
  assert.equal(getDraft(companyId), null);
});

test('Feature A & Auto-Resume: Corrupted draft file returns error state without being silently deleted', () => {
  const companyId = 997;
  clearDraft(companyId);

  const filePath = getDraftPath(companyId);
  // Write deliberately invalid bytes
  fs.writeFileSync(filePath, Buffer.from('INVOIXDB1_CORRUPTED_BYTES_HERE_1234567890'));

  const result = getDraft(companyId);
  assert.ok(result, 'Must return result object');
  assert.equal(result.is_corrupt, true, 'Corrupt draft must be flagged with is_corrupt: true');
  assert.ok(result.error, 'Must include descriptive error');

  // File must still be intact on disk (not destroyed)
  assert.ok(fs.existsSync(filePath), 'Corrupted file must be preserved on disk for recovery');

  // Unforced save must be rejected to prevent overwriting corrupted file
  const trySave = saveDraft(companyId, { customer: { name: 'Attempt' } });
  assert.equal(trySave.success, false);
  assert.equal(trySave.error, 'EXISTING_DRAFT_CORRUPTED');

  // Cleanup
  clearDraft(companyId);
  assert.equal(fs.existsSync(filePath), false);
});

test('Section 3 Isolation (Desktop): Two synthetic accounts on the same company have strictly private drafts', () => {
  const companyId = 505;
  const userA = 'desk_synth_alpha';
  const userB = 'desk_synth_beta';

  clearDraft(companyId, { userId: userA });
  clearDraft(companyId, { userId: userB });

  // 1. User A saves a draft with distinct text
  const payloadA = {
    customer: { name: 'Desktop Alpha Industries' },
    invoice: { notes: 'Desktop Private Notes for Alpha' },
    items: [{ description: 'Alpha Hardware', quantity: 2, rate: 1000 }],
  };
  const saveA = saveDraft(companyId, payloadA, { userId: userA });
  assert.equal(saveA.success, true);

  // 2. User B checks draft - must NOT see User A's draft
  const draftBInitial = getDraft(companyId, { userId: userB });
  assert.equal(draftBInitial, null, 'User B must not see User A draft');

  // 3. User B saves their own draft with distinct text
  const payloadB = {
    customer: { name: 'Desktop Beta Corp' },
    invoice: { notes: 'Desktop Unique Proposal for Beta' },
    items: [{ description: 'Beta Consulting', quantity: 1, rate: 3000 }],
  };
  const saveB = saveDraft(companyId, payloadB, { userId: userB });
  assert.equal(saveB.success, true);

  // 4. Switch back to User A: User A must see their own draft untouched
  const draftA = getDraft(companyId, { userId: userA });
  assert.ok(draftA);
  assert.equal(draftA.customer.name, 'Desktop Alpha Industries');
  assert.equal(draftA.invoice.notes, 'Desktop Private Notes for Alpha');

  // 5. User B discards their draft
  const clearB = clearDraft(companyId, { userId: userB });
  assert.equal(clearB.success, true);
  assert.equal(getDraft(companyId, { userId: userB }), null);

  // 6. User A's draft must STILL be intact after User B discarded theirs
  const draftACheck = getDraft(companyId, { userId: userA });
  assert.ok(draftACheck, 'User A draft must remain intact when User B discards');
  assert.equal(draftACheck.customer.name, 'Desktop Alpha Industries');

  // Cleanup
  clearDraft(companyId, { userId: userA });
});

test('Section 4 & 5 Agreement (Desktop): Single-field edits and quick-add modal state persist accurately', () => {
  const companyId = 606;
  const userId = 'desk_single_fields';
  clearDraft(companyId, { userId });

  // 1. Quantity-only draft
  const qtyDraft = {
    items: [{ quantity: 9, description: '', rate: 0 }],
  };
  saveDraft(companyId, qtyDraft, { userId });
  const restoredQty = getDraft(companyId, { userId });
  assert.ok(restoredQty);
  assert.equal(restoredQty.items[0].quantity, 9);

  // 2. Terms-only draft
  const termsDraft = {
    invoice: { terms: 'Strictly 7 days credit' },
  };
  saveDraft(companyId, termsDraft, { userId });
  const restoredTerms = getDraft(companyId, { userId });
  assert.ok(restoredTerms);
  assert.equal(restoredTerms.invoice.terms, 'Strictly 7 days credit');

  // 3. Quick-Add Modal in-progress state with all fields captured
  const modalDraft = {
    active_modal: {
      type: 'customer',
      formData: {
        name: 'Desk Prospect Ltd',
        phone: '9123456780',
        gstin: '33AABCU9603R1ZM',
        address: '77 Anna Salai',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600002',
      },
      isExpanded: true,
    },
  };
  saveDraft(companyId, modalDraft, { userId });
  const restoredModal = getDraft(companyId, { userId });
  assert.ok(restoredModal);
  assert.ok(restoredModal.active_modal);
  assert.equal(restoredModal.active_modal.type, 'customer');
  assert.equal(restoredModal.active_modal.formData.name, 'Desk Prospect Ltd');
  assert.equal(restoredModal.active_modal.formData.phone, '9123456780');
  assert.equal(restoredModal.active_modal.formData.gstin, '33AABCU9603R1ZM');
  assert.equal(restoredModal.active_modal.formData.address, '77 Anna Salai');
  assert.equal(restoredModal.active_modal.formData.city, 'Chennai');
  assert.equal(restoredModal.active_modal.formData.state, 'Tamil Nadu');
  assert.equal(restoredModal.active_modal.formData.pincode, '600002');
  assert.equal(restoredModal.active_modal.isExpanded, true);

  // Discarding clears everything
  clearDraft(companyId, { userId });
  assert.equal(getDraft(companyId, { userId }), null);
});
