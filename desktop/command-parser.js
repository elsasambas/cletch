(function (root) {
  'use strict';
  function splitCommand(source) {
    const words = [];
    let word = '', quote = '', started = false;
    for (const char of source.trim()) {
      if (quote) {
        if (char === quote) quote = '';
        else word += char;
      } else if (char === '"' || char === "'") {
        quote = char;
        started = true;
      } else if (/\s/.test(char)) {
        if (started) { words.push(word); word = ''; started = false; }
      } else {
        word += char;
        started = true;
      }
    }
    if (quote) throw new Error('Close the quotation mark');
    if (started) words.push(word);
    return words;
  }
  if (typeof module === 'object') module.exports = { splitCommand };
  else root.splitCommand = splitCommand;
})(globalThis);
