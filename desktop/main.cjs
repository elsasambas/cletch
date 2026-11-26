const { app, BrowserWindow, ipcMain, nativeTheme, shell, dialog, Menu, clipboard } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { fileURLToPath } = require('node:url');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { Calculator } = require('./calculator.js');
const { monitor } = require('./net-monitor.cjs');
const { browserProbe } = require('./browser-probe.cjs');
const { sshManager, guestOperation } = require('./ssh.cjs');

const telemetry = monitor();
const browserAudit = browserProbe();
const ssh = sshManager();
let endpoint = '';


const exec = promisify(execFile);
const deriveKey = promisify(scrypt);
const root = path.resolve(__dirname, '..');
const mac = process.platform === 'darwin';
const win = process.platform === 'win32';
const base = mac ? '/Library/PrivilegedHelperTools/PrivacyDesk' :
  path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Privacy Desk');
const ps = win ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : null;
const engine = new Calculator(win);
const links = {
  checks: 'https://browserleaks.com/webrtc',
  dns: 'https://www.dnsleaktest.com/',
  lulu: 'https://objective-see.org/products/lulu.html',
  snitch: 'https://www.obdev.at/products/littlesnitch/',
  signal: 'https://signal.org/',
};
let calculator, terminal, desk;
let pending = false;
let secretBusy = false;
let failures = 0;
let nextAttempt = 0;
let administrationRunning = false;
let observedAt = 0;
let observed;
let observationTask;

function makeWindow(page, config) {
  const window = new BrowserWindow({
    ...config,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
      spellcheck: false,
    },
  });
  window.once('ready-to-show', () => window.show());
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.session.setPermissionRequestHandler((_web, _permission, result) => result(false));
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.loadFile(path.join(__dirname, page + '.html'));
  return window;
}

function samePage(event, window, page) {
  try {
    return window && !window.isDestroyed() && event.sender === window.webContents &&
      event.senderFrame === event.sender.mainFrame &&
      path.normalize(fileURLToPath(event.senderFrame.url)) === path.join(__dirname, page + '.html');
  } catch { return false; }
}

function showCalculator() {
  if (calculator) { calculator.show(); return; }
  engine.reset();
  calculator = makeWindow('calculator', {
    width: mac ? 230 : 336, height: mac ? 408 : 512, minWidth: mac ? 230 : 320,
    minHeight: mac ? 408 : 465, useContentSize: true, resizable: win,
    title: 'Calculator',
    titleBarStyle: mac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 22, y: 22 },
    ...(win ? { titleBarOverlay: {
      color: nativeTheme.shouldUseDarkColors ? '#202020' : '#f3f3f3',
      symbolColor: nativeTheme.shouldUseDarkColors ? '#fff' : '#222', height: 32,
    } } : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#21211f' : '#f5f5f4',
  });
  calculator.on('closed', () => {
    calculator = null;
    if (terminal) terminal.close();
  });
}

function showTerminal() {
  if (terminal) { terminal.show(); return; }
  pending = true;
  terminal = makeWindow('terminal', {
    width: 532, height: 276, useContentSize: true, resizable: false,
    title: 'Terminal — local', backgroundColor: '#171918',
  });
  terminal.on('closed', () => { terminal = null; pending = false; });
}

function showDesk() {
  if (desk) { desk.show(); return; }
  desk = makeWindow('desk', {
    width: 1192, height: 800, minWidth: 780, minHeight: 575,
    title: 'cletch v2.08upt.full build', backgroundColor: '#101413',
  });
  desk.on('closed', () => {
    desk = null;
    endpoint = '';
    telemetry.stop();
    browserAudit.stop();
    ssh.stopAll();
  });
}

ipcMain.on('calc:key', (event, key) => {
  if (samePage(event, calculator, 'calculator') && typeof key === 'string' && engine.press(key)) showTerminal();
});
ipcMain.on('window:action', (event, action) => {
  if (!samePage(event, terminal, 'terminal') && !samePage(event, calculator, 'calculator')) return;
  const window = BrowserWindow.fromWebContents(event.sender);
  if (action === 'close') window.close();
  else if (action === 'minimize') window.minimize();
  else if (action === 'maximize' && win) window.isMaximized() ? window.unmaximize() : window.maximize();
});

const secretPath = () => path.join(app.getPath('userData'), 'unlock.json');
async function secret() {
  try { return JSON.parse(await fs.readFile(secretPath(), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
ipcMain.handle('auth:info', async event => {
  if (!pending || !samePage(event, terminal, 'terminal')) return {};
  return { first: !(await secret()) };
});
ipcMain.handle('auth:submit', async (event, command, password) => {
  if (!pending || !samePage(event, terminal, 'terminal') || secretBusy) return { error: 'Session closed' };
  if (Date.now() < nextAttempt) return { error: 'Wait before retrying' };
  if (command !== 'cletch') return { error: 'Command not found' };
  if (typeof password !== 'string' || password.length > 512) return { error: 'Invalid password' };
  secretBusy = true;
  try {
    const saved = await secret();
    if (!saved && password.length < 10) return { error: 'Use at least 10 characters' };
    const salt = saved ? Buffer.from(saved.salt, 'hex') : randomBytes(32);
    const hash = await deriveKey(password, salt, 64);
    if (saved) {
      if (!timingSafeEqual(hash, Buffer.from(saved.hash, 'hex'))) {
        failures += 1;
        nextAttempt = Date.now() + Math.min(30000, failures * 1200);
        return { error: 'Incorrect password' };
      }
    } else {
      await fs.mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 });
      await fs.writeFile(secretPath(), JSON.stringify({ salt: salt.toString('hex'), hash: hash.toString('hex') }),
        { flag: 'wx', mode: 0o600 });
    }
    if (!pending || !samePage(event, terminal, 'terminal')) return { error: 'Session closed' };
    failures = nextAttempt = 0;
    showDesk();
    const promptWindow = terminal;
    setImmediate(() => { if (!promptWindow.isDestroyed()) promptWindow.close(); });
    return { ok: true };
  } catch {
    return { error: 'Local password storage error' };
  } finally { secretBusy = false; }
});

async function rpc(name, value, { timeout = name ? 30000 : 7000, revision } = {}) {
  const connection = JSON.parse(await fs.readFile(path.join(base, 'connection.json'), 'utf8'));
  if (!Number.isInteger(connection.port) || connection.port < 1 || connection.port > 65535 ||
      !/^[a-zA-Z0-9_-]{64}$/.test(connection.token)) throw new Error('Invalid local service address');
  const body = name ? JSON.stringify({ action: name, value, revision }) : null;
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1', port: connection.port, path: body ? '/' : '/status',
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + connection.token,
        ...(body ? { 'Content-Length': Buffer.byteLength(body), 'Content-Type': 'application/json' } : {}) },
      timeout,
    }, response => {
      let data = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        data += chunk;
        if (data.length > 262144) request.destroy(new Error('Service response exceeded its size limit'));
      });
      response.on('end', () => {
        try {
          const result = JSON.parse(data);
          if (response.statusCode !== 200) reject(new Error(result.error || 'Service error'));
          else resolve(result);
        } catch (error) { reject(error); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('The service timed out')));
    request.on('error', reject);
    request.end(body);
  });
}

async function localObservation() {
  if (Date.now() - observedAt < 7000) return observed;
  if (observationTask) return observationTask;
  observationTask = (async () => {
    try {
      const args = mac ? ['/usr/bin/python3', ['-E', '-s', path.join(root, 'service', 'desk.py'), 'observe']] :
        [ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'service', 'observe.ps1'), 'true']];
      const { stdout } = await exec(...args, { timeout: 16000, windowsHide: true });
      observed = JSON.parse(stdout);
    } catch {
      observed = { warning: 'Local route inspection is unavailable', interfaces: [], dns: [], routes: {} };
    } finally {
      observedAt = Date.now();
      observationTask = null;
    }
    return observed;
  })();
  return observationTask;
}

const shellQuote = value => "'" + value.replace(/'/g, "'\\''") + "'";
const powershellQuote = value => "'" + value.replace(/'/g, "''") + "'";

async function administer(action) {
  if (administrationRunning) throw new Error('A system operation is already running');
  administrationRunning = true;
  try {
    if (mac) {
      const script = action === 'install' ? 'mac-service.sh' : 'mac-recover.sh';
      const owner = action === 'install' ? ' ' + process.getuid() : '';
      const cmd = '/bin/sh ' + shellQuote(path.join(root, 'scripts', script)) + ' ' + action + owner;
      await exec('/usr/bin/osascript', ['-e',
        'do shell script ' + JSON.stringify(cmd) + ' with administrator privileges'], { timeout: 120000 });
    } else if (win) {
      const { stdout } = await exec(ps, ['-NoProfile', '-NonInteractive', '-Command',
        '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'], { windowsHide: true });
      const owner = stdout.trim();
      if (!/^S-1-(\d+-)*\d+$/.test(owner)) throw new Error('Could not determine the user SID');
      const script = path.join(root, 'scripts', 'windows-service.ps1');
      const inner = `$ErrorActionPreference = 'Stop'; try { & ${powershellQuote(script)} -Action ${action} -Owner ${powershellQuote(owner)} } catch { Write-Host $_; Start-Sleep -Seconds 16; exit 1 }`;
      const encoded = Buffer.from(inner, 'utf16le').toString('base64');
      const command = `$ErrorActionPreference = 'Stop'; $p = Start-Process -FilePath ${powershellQuote(ps)} -ArgumentList '-NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
      await exec(ps, ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 150000, windowsHide: true });
    } else throw new Error('Supported systems are macOS and Windows');
    if (action !== 'install') {
      return { status: 'Exposed', installed: action === 'rollback', available: false, mode: 'off',
        events: [], allowed: {}, observation: await localObservation(), recovered: action === 'rollback' };
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try { return await rpc(); }
      catch { await new Promise(resolve => setTimeout(resolve, 450)); }
    }
    throw new Error('The installed service did not respond. Check its log.');
  } finally { administrationRunning = false; }
}

ipcMain.handle('desk:status', async event => {
  if (!samePage(event, desk, 'desk')) throw new Error('Session closed');
  try {
    const status = await rpc();
    endpoint = status.profile?.endpoint?.network || '';
    telemetry.notePath(JSON.stringify([status.mode, status.observation?.routes]));
    return status;
  } catch (error) {
    endpoint = '';
    const installed = await fs.access(base).then(() => true, () => false);
    const recovered = installed && await fs.access(path.join(base, 'suspended')).then(() => true, () => false);
    const observation = await localObservation();
    telemetry.notePath(JSON.stringify(['off', observation.routes]));
    return { status: installed ? 'Rules error' : 'Exposed', installed, recovered, available: false, mode: 'off',
      events: [], allowed: {}, observation, error: installed ? error.message : '' };
  }
});
ipcMain.handle('desk:action', async (event, name, value, revision) => {
  if (!samePage(event, desk, 'desk')) throw new Error('Session closed');
  if (name === 'install' || name === 'uninstall') return administer(name);
  if (name === 'force-recover') return administer('rollback');
  if (name === 'recover') {
    try {
      const status = await rpc('mode', 'off', { timeout: 3500 });
      if (!status.error) return status;
    } catch { /* offline recovery uses the system authorization dialog */ }
    return administer('rollback');
  }
  if (!['mode', 'trial', 'profile', 'test', 'refresh'].includes(name)) throw new Error('Unknown action');
  return rpc(name, value, { revision });
});
ipcMain.handle('desk:telemetry', async event => {
  if (!samePage(event, desk, 'desk')) throw new Error('Session closed');
  return { ...await telemetry.snapshot(endpoint), browser: browserAudit.status(), tunnels: ssh.list() };
});
ipcMain.handle('desk:utility', async (event, action, value) => {
  if (!samePage(event, desk, 'desk')) throw new Error('Session closed');
  switch (action) {
    case 'flows': return telemetry.setFlows(value === true);
    case 'ip-watch': return telemetry.setPublic(value === true);
    case 'ip-now': return telemetry.checkPublic(true);
    case 'browser-open': return shell.openExternal(await browserAudit.start());
    case 'browser-stop': return browserAudit.stop();
    case 'ssh-start': return ssh.start(value);
    case 'ssh-stop': return ssh.stop(value);
    case 'ssh-stop-all': return ssh.stopAll();
    case 'ssh-list': return ssh.list();
    case 'guest': return guestOperation(value.target, value.port, value.action, value.key);
    case 'manual': return shell.openPath(path.join(root, 'README.md'));
    default: throw new Error('Unknown utility action');
  }
});
ipcMain.handle('desk:copyRecovery', event => {
  if (!samePage(event, desk, 'desk')) throw new Error('Session closed');
  clipboard.writeText(mac ? 'sudo /bin/sh /Library/PrivilegedHelperTools/PrivacyDesk/recover.sh rollback' :
    'powershell -NoProfile -ExecutionPolicy Bypass -File "$env:ProgramFiles\\Privacy Desk\\recover.ps1" -Action rollback');
});
ipcMain.handle('desk:file', async (event, name, value) => {
  if (!samePage(event, desk, 'desk')) throw new Error('Session closed');
  if (name === 'import') {
    const result = await dialog.showOpenDialog(desk, { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled) return null;
    const file = await fs.open(result.filePaths[0]);
    try {
      if ((await file.stat()).size > 32768) throw new Error('The profile exceeds 32 KB');
      return JSON.parse(await file.readFile('utf8'));
    } finally { await file.close(); }
  }
  if (name === 'export') {
    const result = await dialog.showSaveDialog(desk, { defaultPath: 'privacy-desk.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!result.canceled) {
      await fs.writeFile(result.filePath, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
      return true;
    }
  }
  return null;
});
ipcMain.handle('desk:link', (event, name) => {
  if (!samePage(event, desk, 'desk') || !Object.hasOwn(links, name)) throw new Error('Unknown link');
  return shell.openExternal(links[name]);
});

const dataDirectory = !app.isPackaged && process.env.PRIVACY_DESK_DATA;
app.setPath('userData', dataDirectory ? path.resolve(dataDirectory) : path.join(app.getPath('appData'), 'Privacy Desk'));
app.setName('Calculator');
app.commandLine.appendSwitch('lang', 'en-US');
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showCalculator);
  app.whenReady().then(() => {
    Menu.setApplicationMenu(Menu.buildFromTemplate(mac ? [
      { label: 'Calculator', submenu: [{ role: 'quit' }] },
      { role: 'editMenu' }, { role: 'windowMenu' },
    ] : []));
    showCalculator();
  });
  app.on('activate', showCalculator);
  app.on('window-all-closed', () => app.quit());
}
