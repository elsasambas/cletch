(function (root) {
  'use strict';
  const sequence = [...'198+304=+600/4='];
  const operatorKeys = new Set(['+', '-', '*', '/']);
  const symbols = { '*': '×', '/': '÷', '-': '−' };
  const allowed = new Set([...sequence, ...'2579.*-%', 'AC', 'C', 'del', 'sign', 'inv', 'square', 'sqrt', 'MC', 'MR', 'M+', 'M-', 'MS']);
  const format = number => String(Number(number.toPrecision(13)));
  const printable = tokens => tokens.map(token => symbols[token] ?? token).join(' ');
  const operate = (a, op, b) => {
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return a / b;
      default: return b;
    }
  };

  function evaluate(tokens) {
    const groups = [Number(tokens[0])];
    for (let index = 1; index < tokens.length; index += 2) {
      const op = tokens[index];
      const number = Number(tokens[index + 1]);
      if (op === '*' || op === '/') groups.push(operate(groups.pop(), op, number));
      else groups.push(op === '-' ? -number : number);
    }
    return groups.reduce((a, b) => a + b, 0);
  }

  class Calculator {
    constructor(immediate = false) {
      this.immediate = immediate;
      this.history = [];
      this.memory = null;
      this.reset();
    }
    reset() {
      this.value = '0';
      this.tokens = [];
      this.expression = '';
      this.entering = false;
      this.done = false;
      this.gateIndex = 0;
      this.lastOperation = null;
    }
    get state() {
      const expression = this.tokens.length ?
        printable(this.immediate ? this.tokens : [...this.tokens, ...(this.entering ? [this.value] : [])]) : this.expression;
      return { value: this.value, expression, history: this.history, memory: this.memory };
    }
    store(value) {
      this.value = Number.isFinite(value) ? format(value) : 'Error';
      this.entering = true;
    }
    press(key) {
      if (!allowed.has(key) && !operatorKeys.has(key) && !/^\d$/.test(key)) return false;
      const unlock = sequence[this.gateIndex] === key && this.gateIndex + 1 === sequence.length;
      const mayStart = !this.tokens.length && (this.done || (!this.entering && this.value === '0'));
      if (unlock) this.gateIndex = 0;
      else if (this.gateIndex && sequence[this.gateIndex] === key) this.gateIndex += 1;
      else this.gateIndex = mayStart && key === '1' ? 1 : 0;
      if (key === 'AC') this.reset();
      else if (key === 'C') {
        this.value = '0';
        this.entering = false;
      } else if (key === 'del') {
        if (this.entering) this.value = this.value.slice(0, -1).replace(/^-$|^$/, '0');
        else if (this.tokens.length) {
          this.tokens.pop();
          this.value = String(this.tokens.pop());
          this.entering = true;
        }
      } else if (key === 'MC') this.memory = null;
      else if (key === 'MR' && this.memory !== null) {
        if (this.done) this.begin();
        this.store(this.memory);
      } else if (['MS', 'M+', 'M-'].includes(key)) {
        const value = Number(this.value);
        if (Number.isFinite(value)) {
          this.memory = key === 'MS' ? value : (this.memory ?? 0) + (key === 'M-' ? -value : value);
        }
      } else if (key === 'sign') this.value = this.value === 'Error' ? this.value :
        this.value.startsWith('-') ? this.value.slice(1) : '-' + this.value;
      else if (key === '%') {
        const prior = this.tokens.at(-2);
        const percent = Number(this.value) / 100;
        const relative = ['+', '-'].includes(this.tokens.at(-1)) ? Number(prior) * percent : percent;
        this.store(relative);
      } else if (key === 'inv') this.store(1 / Number(this.value));
      else if (key === 'square') this.store(Number(this.value) ** 2);
      else if (key === 'sqrt') this.store(Math.sqrt(Number(this.value)));
      else if (operatorKeys.has(key)) this.operator(key);
      else if (key === '=') this.equals();
      else if (/^[0-9.]$/.test(key)) this.digit(key);
      return unlock;
    }
    begin() {
      this.value = '0';
      this.tokens = [];
      this.expression = '';
      this.entering = false;
      this.done = false;
      this.lastOperation = null;
    }
    digit(key) {
      if (this.done || this.value === 'Error') this.begin();
      if (!this.entering) this.value = '0';
      this.entering = true;
      if (key === '.' && this.value.includes('.')) return;
      if (this.value.length < 15) this.value = this.value === '0' && key !== '.' ? key : this.value + key;
    }
    operator(key) {
      if (this.value === 'Error') return;
      if (this.done) {
        this.expression = '';
        this.tokens = [];
      }
      if (this.tokens.length && !this.entering && !this.done) this.tokens[this.tokens.length - 1] = key;
      else if (this.immediate && this.tokens.length) {
        this.store(operate(Number(this.tokens[0]), this.tokens[1], Number(this.value)));
        this.tokens = [this.value, key];
      } else this.tokens.push(this.value, key);
      this.done = false;
      this.entering = false;
    }
    equals() {
      let terms = this.tokens.length ? [...this.tokens, this.value] : [];
      if (!terms.length && this.lastOperation && this.done) terms = [this.value, ...this.lastOperation];
      if (!terms.length) {
        this.done = true;
        return;
      }
      this.store(evaluate(terms));
      this.expression = printable(terms);
      this.history = [{ expression: this.expression, value: this.value }, ...this.history].slice(0, 30);
      this.lastOperation = terms.slice(-2);
      this.tokens = [];
      this.done = true;
      this.entering = false;
    }
  }

  if (typeof module === 'object') module.exports = { Calculator };
  else root.Calculator = Calculator;
})(globalThis);
