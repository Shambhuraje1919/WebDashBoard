import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onboardTurn, checkValue, nextStep, STEPS } from '../src/domain/onboard';

test('values are cleaned and checked', () => {
  assert.deepEqual(checkValue('phone', '+91 98220 12345'), { value: '9822012345' });
  assert.ok('error' in checkValue('phone', '12345'));
  assert.deepEqual(checkValue('pincode', '422 005'), { value: '422005' });
  assert.ok('error' in checkValue('pincode', '41005'));
  assert.deepEqual(checkValue('gstin', '27 abcde1234f1z5'), { value: '27ABCDE1234F1Z5' });
  assert.deepEqual(checkValue('upi', 'Suresh Kale at the rate ybl'), { value: 'sureshkale@ybl' });
  assert.ok('error' in checkValue('upi', 'sureshkale'));
});

test('one answer moves to the next question; phone also fills WhatsApp', () => {
  let r = onboardTurn({ owner_name: 'Suresh Kale' }, []);
  assert.equal(r.say, `Namaste Suresh ji! ${STEPS[1].q}`);
  r = onboardTurn({ shop_name: 'Kale Wines', city: 'Nashik', phone: '9822012345' }, r.done);
  assert.equal(r.patch.whatsapp, '9822012345');
  assert.equal(r.step, 'address');
});

test('a bad value is asked again; skip moves on; all done finishes', () => {
  let r = onboardTurn({ pincode: '41005' }, ['owner_name', 'shop_name', 'city', 'phone', 'address']);
  assert.match(r.say, /6 ank/); assert.equal(r.step, 'pincode');
  r = onboardTurn({ skip: true }, r.done);
  assert.equal(r.step, 'license_type');
  r = onboardTurn({ license_type: 'FL-2', gstin: '27ABCDE1234F1Z5', upi: 'kale@ybl' }, r.done);
  assert.equal(r.finished, true); assert.match(r.say, /Sab ho gaya/);
  assert.equal(nextStep(r.done), null);
});

test('finish stops setup at once without saving anything', () => {
  const r = onboardTurn({ finish: true }, []);
  assert.equal(r.finished, true); assert.deepEqual(r.patch, {});
});
