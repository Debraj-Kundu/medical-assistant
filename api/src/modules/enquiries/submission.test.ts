import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSubmission } from './submission';

test('submission payload: generic shape, defaults, edit flag', () => {
  const { submission_payload: p } = buildSubmission({
    enquiry: { enquiry_ref: 'ENQ-000007', call_id: 'c1', enquiry_type: 'medical', category: 'book_appointment', is_edited: false },
    call: { is_urgent: true, red_flag_reason: 'chest pain', language: null, recording_url: null, created_at: new Date('2026-11-27T10:00:00Z') },
    patient: { full_name: 'Asha', mobile_number: '9876543210', extra: 'dropped' },
    payload: { category_details: { symptoms: 'fever' }, additional_questions: [{ question: 'Parking?', answer: null }] },
    patientEdited: true,
    hospitalName: 'Veda Medical Hospital',
  });
  assert.equal(p.consultation_tool, 'default');
  assert.equal(p.enquiry_id, 'ENQ-000007');
  assert.equal(p.is_edited, true);
  assert.equal(p.language, 'en');
  assert.deepEqual(p.patient_details, { full_name: 'Asha', date_of_birth: null, gender: null, height_cm: null, weight_kg: null, mobile_number: '9876543210', is_self: true, relationship: null });
  assert.deepEqual(p.additional_questions, [{ question: 'Parking?', answer: '' }]);
  assert.deepEqual(p.unanswered_questions, []);
  assert.equal(p.created_at, '2026-11-27T10:00:00.000Z');
});
