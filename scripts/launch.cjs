#!/usr/bin/env node
const { spawn } = require('node:child_process');
const path = require('node:path');

let executable;
try { executable = process.env.PRIVACY_DESK_ELECTRON || require('electron'); }
catch {
  console.error('Run npm install first, or set PRIVACY_DESK_ELECTRON to an Electron executable.');
  process.exit(1);
}
const child = spawn(executable, [path.join(__dirname, '..')], { stdio: 'inherit' });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
