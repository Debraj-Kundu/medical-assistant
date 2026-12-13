import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalisePatch } from './dictate';

const keys = ['patient_details.height_cm', 'patient_details.weight_kg', 'category_details.preferred_date', 'summary'];

test('dictation patch: flat, nested and unprefixed keys all apply; unknown keys are dropped', () => {
  assert.deepEqual(normalisePatch({ 'patient_details.height_cm': 170 }, keys), { 'patient_details.height_cm': 170 });
  assert.deepEqual(normalisePatch({ patient_details: { height_cm: 400, weight_kg: 200 } }, keys),
    { 'patient_details.height_cm': 400, 'patient_details.weight_kg': 200 });
  assert.deepEqual(normalisePatch({ weight_kg: 65, preferred_date: '2026-12-14', summary: 's' }, keys),
    { 'patient_details.weight_kg': 65, 'category_details.preferred_date': '2026-12-14', summary: 's' });
  assert.deepEqual(normalisePatch({ blood_group: 'O+', 'patient_details.aadhaar': '1' }, keys), {});
  assert.deepEqual(normalisePatch(undefined, keys), {});
});
