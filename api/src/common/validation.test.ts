import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveSeedDates } from '../seed.service';
import { shiftDate, todayIst, validateEdit } from './validation';

const patient = (p: object) => validateEdit('book_appointment', { patient_details: p });

test('mobile: normalised to 10 digits; 9/11/100 digits rejected', async () => {
  assert.equal((await patient({ mobile_number: '+91 98765-43210' })).value?.patient_details?.mobile_number, '9876543210');
  assert.equal((await patient({ mobile_number: '09876543210' })).value?.patient_details?.mobile_number, '9876543210');
  for (const bad of ['987654321', '98765432101', '9'.repeat(100), '5876543210', 'abcdefghij']) {
    assert.ok((await patient({ mobile_number: bad })).errors?.['patient_details.mobile_number'], bad);
  }
});

test('dob: future, impossible and >120 years rejected', async () => {
  assert.ok((await patient({ date_of_birth: '1990-02-28' })).value);
  for (const bad of [shiftDate(todayIst(), 1), '1990-02-30', '1890-01-01', '28/02/1990']) {
    assert.ok((await patient({ date_of_birth: bad })).errors?.['patient_details.date_of_birth'], bad);
  }
});

test('name length/charset, relationship rule, unknown keys', async () => {
  assert.ok((await patient({ full_name: 'राम कुमार' })).value);
  assert.ok((await patient({ full_name: 'x'.repeat(5000) })).errors?.['patient_details.full_name']);
  assert.ok((await patient({ full_name: 'R2D2' })).errors?.['patient_details.full_name']);
  assert.ok((await patient({ is_self: false })).errors?.['patient_details.relationship']);
  assert.equal((await patient({ is_self: true, relationship: 'mother' })).value?.patient_details?.relationship, null);
  assert.ok((await patient({ hacker: 1 })).errors?.['patient_details.hacker']);
  assert.ok((await validateEdit('book_appointment', { evil: 1 })).errors?.evil);
});

test('category fields: state list, OPD hours, date windows, unknown keys', async () => {
  const cat = (c: object) => validateEdit('book_appointment', { category_details: c });
  assert.ok((await cat({ branch_state: 'Karnataka', preferred_time: '10:30', preferred_date: shiftDate(todayIst(), 2) })).value);
  assert.ok((await cat({ branch_state: 'Atlantis' })).errors?.['category_details.branch_state']);
  assert.ok((await cat({ preferred_time: '22:00' })).errors?.['category_details.preferred_time']);
  assert.ok((await cat({ preferred_date: shiftDate(todayIst(), -1) })).errors?.['category_details.preferred_date']);
  assert.ok((await cat({ tests_asked: ['CBC'] })).errors?.['category_details.tests_asked']);
  assert.ok((await validateEdit('test_prices', { category_details: { tests_asked: [] } })).errors?.['category_details.tests_asked']);
  assert.equal((await cat({ symptoms: '  ' })).value?.category_details?.symptoms, null);
});

test('every demo seed enquiry passes the rules', async () => {
  const calls = resolveSeedDates(JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'seed', 'demo_calls.json'), 'utf8')));
  for (const c of calls) {
    for (const e of c.enquiries) {
      const r = await validateEdit(e.category, { patient_details: c.ai_patient_details, ...e.ai_payload });
      assert.deepEqual(r.errors, undefined, `${c.room_name}/${e.category}`);
    }
  }
});

test('completeness: incomplete or invalid enquiries are Disconnected, complete ones Inbox', async () => {
  const { completenessErrors } = await import('./validation');
  const patient = { full_name: 'Neha Sharma', mobile_number: '9811122233' };
  assert.deepEqual(await completenessErrors('test_prices', patient, { category_details: { tests_asked: ['HbA1c'], answer_given: null } }), {});
  const missing = await completenessErrors('book_appointment', patient, { category_details: { symptoms: 'Chest pain' } });
  for (const k of ['patient_details.date_of_birth', 'category_details.preferred_date', 'category_details.branch_state']) assert.ok(missing[k], k);
  assert.ok((await completenessErrors('jobs', { ...patient, mobile_number: '98111' }, { category_details: { role_interested: 'Nurse' } }))['patient_details.mobile_number']);
  // Transferred: missing details don't count, bad values still do.
  assert.deepEqual(await completenessErrors('general_enquiry', {}, { category_details: {} }, true), {});
  assert.ok((await completenessErrors('jobs', { mobile_number: '98111' }, { category_details: {} }, true))['patient_details.mobile_number']);
});
