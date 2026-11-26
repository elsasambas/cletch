const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Calculator } = require('../desktop/calculator.js');
const keys = '198+304=+600/4=';
const feed = (calculator, tokens) => [...tokens].map(key => calculator.press(key));

test('only the last Enter of the exact sequence unlocks in each calculator mode', () => {
  for (const immediate of [true, false]) {
    const calculator = new Calculator(immediate);
    const hits = feed(calculator, keys);
    assert.deepEqual(hits, [...Array(keys.length - 1).fill(false), true]);
    assert.equal(calculator.state.value, immediate ? '275.5' : '652');
  }
});

test('missing Enter, inserted characters, and equivalent results stay locked', () => {
  for (const input of ['198+304+600/4=', '502+600/4=', '9198+304=+600/4=', '198+304=+600/04=',
    '198+304==+600/4=', '198+304=+600=/4=', '1198+304=+600/4=', '198+304=+600*4=', keys.slice(0, -1)]) {
    assert.ok(feed(new Calculator(), input).every(value => value === false), input);
  }
});

test('clearing aborts the sequence and allows a new one', () => {
  const calculator = new Calculator();
  feed(calculator, '198+304=');
  calculator.press('AC');
  assert.ok(feed(calculator, '+600/4=').every(value => value === false));
  assert.equal(feed(calculator, keys).at(-1), true);
});

test('normal arithmetic, repeated equals, errors and memory', () => {
  const calc = new Calculator();
  feed(calc, '5+3*2=');
  assert.equal(calc.state.value, '11');
  feed(calc, '8/0=');
  assert.equal(calc.state.value, 'Error');
  feed(calc, '10+6==');
  assert.equal(calc.state.value, '22');
  calc.press('MS');
  calc.press('AC');
  calc.press('MR');
  assert.equal(calc.state.value, '22');
});
