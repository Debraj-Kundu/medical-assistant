import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanNote } from './consultation';

test('consultation note: keeps the expected shape, drops a prescription with no medicine', () => {
  const n = cleanNote({
    summary: ' Back pain for 3 weeks. ',
    complaints: ['lower back pain, 3 weeks', '', 5],
    findings: '',
    prescriptions: [
      { medicine: 'Paracetamol 650 mg', dose: '1 tablet', frequency: 'twice a day', duration: '5 days', instructions: 'after food' },
      { medicine: '', dose: '1 tablet' },
    ],
    advice: ['avoid lifting heavy weights'],
    tests: null,
    extra: 'ignored',
  });
  assert.deepEqual(n, {
    summary: 'Back pain for 3 weeks.',
    complaints: ['lower back pain, 3 weeks'],
    findings: null,
    prescriptions: [{ medicine: 'Paracetamol 650 mg', dose: '1 tablet', frequency: 'twice a day', duration: '5 days', instructions: 'after food' }],
    advice: ['avoid lifting heavy weights'],
    tests: [],
    follow_up: null,
  });
});
