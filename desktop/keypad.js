'use strict';
const windows = desk.platform === 'win32';
const model = new Calculator(windows);
const keypad = document.querySelector('#keypad');
const output = document.querySelector('#result');
const display = document.querySelector('#expression');
const drawer = document.querySelector('#drawer');
const drawerContent = document.querySelector('#drawer-content');
const decimal = '.';
document.body.className = windows ? 'win' : 'mac';

const basic = ['del', 'AC', '%', '/', '7', '8', '9', '*', '4', '5', '6', '-', '1', '2', '3', '+', 'sign', '0', '.', '='];
const standard = ['%', 'C', 'AC', 'del', 'inv', 'square', 'sqrt', '/', ...basic.slice(4)];
const labels = { del: '⌫', 'AC': windows ? 'C' : 'AC', C: 'CE', '/': '÷', '*': '×', '-': '−',
  sign: '⁺⁄₋', inv: '⅟x', square: 'x²', sqrt: '²√x', '.': decimal };
const captions = { del: 'Backspace', AC: 'All clear', C: 'Clear entry', '/': 'Divide',
  '*': 'Multiply', '-': 'Subtract', '+': 'Add', sign: 'Change sign',
  inv: 'Reciprocal', square: 'Square', sqrt: 'Square root', '.': 'Decimal separator', '=': 'Equals' };
function keyButton(key, label = labels[key] ?? key) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.key = key;
  button.textContent = label;
  button.setAttribute('aria-label', captions[key] ?? label);
  if (!/^\d$/.test(key) && key !== '.') button.classList.add('function');
  if (key === '=') button.classList.add('equals');
  button.addEventListener('click', () => press(key));
  return button;
}

keypad.append(...(windows ? standard : basic).map(key => keyButton(key)));
if (windows) {
  document.querySelector('#mode-win').hidden = false;
  const memory = document.querySelector('#memory');
  memory.hidden = false;
  memory.append(...['MC', 'MR', 'M+', 'M-', 'MS'].map(key => keyButton(key)));
  const view = document.createElement('button');
  view.textContent = 'M⌄';
  view.ariaLabel = 'Memory';
  view.addEventListener('click', () => showDrawer('Memory', model.memory === null ? [] : [{ value: String(model.memory), expression: '' }]));
  memory.append(view);
}

function render() {
  const state = model.state;
  output.value = state.value.replace('.', decimal);
  output.classList.toggle('compact', state.value.length > (windows ? 12 : 10));
  display.textContent = state.expression.replaceAll('.', decimal).replaceAll(' ', windows ? ' ' : '');
}
function press(key) {
  model.press(key);
  desk.calcKey(key);
  render();
}
function showDrawer(title, rows) {
  document.querySelector('#drawer-title').textContent = title;
  drawerContent.replaceChildren();
  for (const item of rows) {
    const row = document.createElement('div');
    const hint = document.createElement('span');
    const value = document.createElement('strong');
    hint.textContent = item.expression;
    value.textContent = item.value.replace('.', decimal);
    row.append(hint, value);
    drawerContent.append(row);
  }
  if (!rows.length) drawerContent.textContent = 'No entries';
  drawer.hidden = false;
}
for (const id of ['history', 'history-win']) {
  document.querySelector('#' + id).addEventListener('click', () => showDrawer('History', model.history));
}
document.querySelector('#mode').addEventListener('click', () => showDrawer('Standard', []));
document.querySelector('#drawer-close').addEventListener('click', () => { drawer.hidden = true; });
window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (!drawer.hidden && event.key === 'Escape') { drawer.hidden = true; return; }
  const map = { Enter: '=', Backspace: 'del', Delete: 'AC', Escape: 'AC', ',': '.' };
  const key = map[event.key] ?? event.key;
  if (/^[0-9.+*/=%-]$/.test(key) || Object.values(map).includes(key)) {
    event.preventDefault();
    if (!event.repeat) press(key);
  }
});
