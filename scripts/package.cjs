const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const out = path.resolve(process.env.CLETCH_OUTPUT_DIR || path.join(root, 'dist'));
const { version } = require('../package.json');
const binary = process.env.PRIVACY_DESK_ELECTRON || require('electron');

fs.mkdirSync(out, { recursive: true });
function addResources(directory) {
  fs.mkdirSync(directory, { recursive: true });
  for (const name of ['desktop', 'service', 'guest', 'scripts', 'package.json', 'README.md', 'START-HERE.md']) {
    fs.cpSync(path.join(root, name), path.join(directory, name), {
      recursive: true, filter: source => !/(__pycache__|\.pyc$|\.obj$)/.test(source),
    });
  }
}

if (process.platform === 'darwin') {
  const target = path.join(out, 'Calculator.app');
  const bundle = path.resolve(path.dirname(binary), '../..');
  if (!fs.existsSync(path.join(bundle, 'Contents', 'Info.plist'))) throw Error('Pass an Electron.app executable');
  execFileSync('/usr/bin/ditto', [bundle, target]);
  const plist = path.join(target, 'Contents', 'Info.plist');
  const edit = change => execFileSync('/usr/libexec/PlistBuddy', ['-c', change, plist]);
  edit('Set :CFBundleIdentifier local.privacydesk.desktop');
  edit('Set :CFBundleName Calculator');
  edit('Set :CFBundleDisplayName Calculator');
  edit('Set :CFBundleShortVersionString ' + version);
  edit('Set :CFBundleVersion ' + version);
  edit('Set :CFBundleIconFile AppIcon.icns');
  fs.rmSync(path.join(target, 'Contents', 'Resources', 'default_app.asar'), { force: true });
  const resources = path.join(target, 'Contents', 'Resources');
  fs.copyFileSync('/System/Applications/Calculator.app/Contents/Resources/AppIcon.icns', path.join(resources, 'AppIcon.icns'));
  addResources(path.join(resources, 'app'));
  for (const license of ['LICENSE', 'LICENSES.chromium.html']) {
    const original = path.join(path.dirname(bundle), license);
    if (fs.existsSync(original)) fs.copyFileSync(original, path.join(resources, license));
  }
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', target], { stdio: 'inherit' });
  console.log(target);
} else if (process.platform === 'win32') {
  const target = path.join(out, 'Calculator');
  if (!fs.existsSync(path.join(root, 'service', 'wfp.exe'))) throw Error('Run scripts\\build-wfp.cmd first');
  fs.cpSync(path.dirname(binary), target, { recursive: true });
  fs.rmSync(path.join(target, 'resources', 'default_app.asar'), { force: true });
  addResources(path.join(target, 'resources', 'app'));
  fs.renameSync(path.join(target, 'electron.exe'), path.join(target, 'Calculator.exe'));
  console.log(target);
} else throw Error('Package on macOS or Windows');
