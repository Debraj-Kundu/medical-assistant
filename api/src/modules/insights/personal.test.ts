import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPersonal } from './insights.module';

test('Teach Veda keeps general hospital questions', () => {
  for (const q of ['What are the OPD timings on Sunday?', 'How much does an MRI cost?', 'Is there parking for my car?',
    'Do you accept Star Health insurance?', 'Is the pharmacy open 24 hours?', 'Do you have a cardiologist?']) {
    assert.equal(isPersonal(q), false, q);
  }
});

test('Teach Veda drops personal questions', () => {
  for (const q of ['Is my blood test report ready?', 'What is the status of my appointment?', 'Can you call me on 98450 12345?',
    'Mera report kab aayega?', "What is Dr. Mehta's personal mobile number?", 'Has my refund been approved?',
    'Send it to priya@gmail.com', 'My date of birth is 14/06/1988, is that right?']) {
    assert.equal(isPersonal(q), true, q);
  }
  assert.equal(isPersonal('When will Rahul Verma be discharged?', ['rahul verma']), true);
});
