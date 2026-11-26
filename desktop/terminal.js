'use strict';
const form = document.querySelector('form');
const field = document.querySelector('input');
const prompt = document.querySelector('#prompt');
const lines = document.querySelector('#lines');
let command = '';
let confirmed = null;
let first = false;
let step = 'command';
let busy = false;

desk.authInfo().then(value => { first = value.first; }).catch(() => append('Local credentials are unavailable'));
function append(line) {
  lines.textContent += '\n' + line;
  lines.scrollTop = lines.scrollHeight;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const value = field.value;
  field.value = '';
  if (step === 'command') {
    if (value !== 'cletch') { append(value ? 'Command not found' : 'Enter a command'); return; }
    command = value;
    append('local ~ % ' + command);
    step = 'password';
    field.type = 'password';
    field.autocomplete = first ? 'new-password' : 'current-password';
    field.ariaLabel = 'cletch password';
    prompt.textContent = first ? 'Create a password:' : 'Password:';
    return;
  }
  if (first && step === 'password') {
    if (value.length < 10) { append('Use at least 10 characters'); return; }
    confirmed = value;
    prompt.textContent = 'Repeat password:';
    step = 'confirm';
    return;
  }
  if (first && confirmed !== value) {
    confirmed = null;
    append('Passwords do not match');
    prompt.textContent = 'Create a password:';
    step = 'password';
    return;
  }
  confirmed = null;
  busy = true;
  try {
    const result = await desk.auth(command, value);
    if (result.error) append(result.error);
  } catch {
    append('Could not verify the password');
  } finally {
    prompt.textContent = first ? 'Create a password:' : 'Password:';
    step = 'password';
    busy = false;
    field.focus();
  }
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') desk.window('close');
});
