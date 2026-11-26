'use strict';

const $ = id => document.getElementById(id);
const mac = desk.platform === 'darwin';
const recovery = mac
  ? 'sudo /bin/sh /Library/PrivilegedHelperTools/PrivacyDesk/recover.sh rollback'
  : 'powershell -NoProfile -ExecutionPolicy Bypass -File "$env:ProgramFiles\\Privacy Desk\\recover.ps1" -Action rollback';
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const statusCopy = {
  Protected: ['good', 'Normal egress is restricted to the selected VPN'],
  Exposed: ['warn', 'The cletch filter is off'],
  'VPN down': ['warn', 'Direct egress is blocked. VPN route unavailable.'],
  'Emergency lock': ['bad', 'External egress is blocked, including VPN traffic'],
  'Rules error': ['bad', 'Filter state could not be verified'],
};
const help = [
  ['Service', 'service install | service uninstall | status | events | recover [copy|force]'],
  ['Filter', 'vpn list | vpn select <interface|wireguard> | vpn trial | vpn on | vpn off | vpn lock | vpn test'],
  ['Rules', 'allow show | allow endpoint <ip> <tcp|udp> <port> | allow endpoint clear | allow lan <on|off> | allow add <ip/cidr> <tcp|udp> <port> ["absolute EXE path"] | allow remove <number>'],
  ['Profiles', 'profile show | profile import | profile export | profile ipv6 <on|off> | profile interval <seconds>'],
  ['Connection', 'net paths | net flows <on|off> | ip watch <on|off> | ip now | browser open | browser show | browser stop | dns | check <dns|webrtc>'],
  ['SSH', 'ssh socks <name> <user@host> <ssh-port> <local-port> ["absolute key path"] | ssh forward <name> <user@host> <ssh-port> <local-port> <remote-host> <remote-port> ["absolute key path"] | ssh list | ssh stop <name> | ssh stop-all'],
  ['VPN layers', 'layers status | layers guest <status|up|down|probe> <user@host> <ssh-port> ["absolute key path"]'],
  ['Help', 'manual | guide | guide done <item> | guide undo <item> | clear'],
];
const completions = help.flatMap(([, commands]) => commands.split(' | ').map(command => command.split(' <')[0].split(' [')[0]));
const guide = {
  disk: mac ? 'Enable FileVault and store its recovery key separately' : 'Enable BitLocker and store its recovery key separately',
  dns: 'Configure the VPN resolver. Compare the system DNS routes with a browser lookup.',
  webrtc: 'Check for WebRTC addresses in the browser you actually use',
  firewall: mac ? 'Review process-level rules in LuLu or Little Snitch' : 'Review Windows Firewall outbound profiles and rules',
  signal: 'Verify safety numbers for sensitive Signal conversations',
};

let state, data, lastSample, lastPolicy = '', lastTest, loading = false, working = false;
const history = [];
const stream = [];
let index = 0;
const output = $('output');
const input = $('command');
$('platform').textContent = mac ? 'macOS / PF' : 'Windows / WFP';

function time(at = Date.now()) { return clock.format(new Date(at)); }
function line(text, type = '') {
  if (text === undefined || text === '') return;
  const follow = output.scrollTop + output.clientHeight + 50 >= output.scrollHeight;
  const entry = document.createElement('div');
  entry.className = type;
  entry.textContent = String(text);
  output.append(entry);
  while (output.childElementCount > 160) output.firstElementChild.remove();
  if (follow || type === 'input') output.scrollTop = output.scrollHeight;
}

function emit(text, at) {
  stream.push(time(at) + '  ' + text);
  if (stream.length > 10) stream.shift();
  $('stream').textContent = stream.join('\n');
  $('stream').scrollTop = $('stream').scrollHeight;
}

function show(id, value, empty = '—') { $(id).textContent = value || empty; }
function route(family) {
  const observation = state?.observation;
  const items = observation?.routes?.[family]?.filter(Boolean) || [];
  return [...new Set(items)].map(id => observation.interfaces?.find(item => item.id === id)?.name || observation.routeNames?.[id] || id);
}
function byteRate(value) {
  if (value < 1024) return Math.round(value) + ' B/s';
  if (value < 1024 ** 2) return (value / 1024).toFixed(1) + ' KiB/s';
  return (value / (1024 ** 2)).toFixed(1) + ' MiB/s';
}

function observedVPN() {
  const paths = [...route(4), ...route(6)];
  return state?.observation?.interfaces?.find(item => paths.includes(item.name) || paths.includes(item.id));
}
function formatRoutes() {
  return [4, 6].map(version => route(version).join(', ') || 'unknown').join(' / ');
}
function present() {
  const status = state?.status || 'Checking';
  const stale = state?.updated && Date.now() / 1000 - state.updated > (state.profile?.interval || 3) + 33;
  const [tone, note] = statusCopy[stale ? 'Rules error' : status] || ['neutral', 'Reading local routes and filter state'];
  show('status', stale ? 'Rules error' : status);
  $('status').dataset.tone = tone;
  const trial = state?.trial && Math.max(0, Math.ceil(state.trial.endsAt - Date.now() / 1000));
  show('posture-note', state?.trial ? (trial ? `Auto-recovery in ${trial}s` : 'Removing trial rules…') : note);
  const installed = state?.installed && state.available !== false;
  $('service-indicator').dataset.ready = String(Boolean(installed));
  $('service-indicator').lastElementChild.textContent = installed ? 'Service online' :
    state?.installed ? 'Service unavailable' : state ? 'Service not installed' : 'Reading service';
  const vpn = observedVPN();
  const lookup = data?.lookup;
  const peerUnderlay = data?.peerRoute?.interface;
  const uplink = peerUnderlay || data?.route?.interface;
  show('uplink-label', peerUnderlay ? 'VPN peer path' : 'Default route');
  const addresses = data?.addresses || [];
  show('uplink', uplink, 'Unknown');
  show('tunnel-path', vpn?.name, 'None detected');
  const exit = [lookup?.exits?.IPv4?.ip, lookup?.exits?.IPv6?.ip].filter(Boolean).join(' / ');
  show('exit-ip', exit || lookup?.ip, data?.publicWatch ? 'Awaiting lookup' : 'Lookup off');
  show('local-ip', (addresses.find(item => item.name === uplink && item.family === 'IPv4') ||
    addresses.find(item => item.family === 'IPv4') || addresses[0])?.address);
  show('gateway', (peerUnderlay ? data?.peerRoute?.gateway : data?.route?.gateway));
  show('route-families', formatRoutes());
  show('provider', [lookup?.isp || lookup?.org, lookup?.asn && 'AS' + lookup.asn].filter(Boolean).join(' / '));
  show('location', [lookup?.city, lookup?.region, lookup?.country].filter(Boolean).join(', '));
  show('dns', state?.observation?.dns?.slice(0, 3).map(row => row.ip).join(', '));
  show('lookup-state', data?.publicWatch ? lookup?.error || (lookup?.observedAt ? time(lookup.observedAt) : 'checking') : 'lookup off');
  const report = data?.browser?.report;
  const agent = report?.fields?.['User agent'] || '';
  const browserName = [/Edg\//, /Firefox\//, /Chrome\//, /Safari\//]
    .findIndex(test => test.test(agent));
  show('browser', report ? (((['Edge', 'Firefox', 'Chrome', 'Safari'][browserName] || 'Local') +
    (Date.now() - report.observedAt > 90000 ? ' · stale' : ' · ' + time(report.observedAt)))) :
    data?.browser?.running ? 'Waiting for browser' : 'Type browser open');
  show('ssh', (data?.tunnels?.filter(tunnel => tunnel.state === 'Listening').length || 0) + ' active');

  if (state && lastPolicy !== status) {
    lastPolicy = status;
    emit(`filter ${status.toLowerCase()} · ${vpn?.name || 'no VPN route'}`);
  }
  if (data?.at && data.at !== lastSample?.at) {
    const names = [...new Set([uplink, vpn?.name].filter(Boolean))];
    const counters = names.length ? data.counters.filter(row => names.includes(row.name)) : data.counters.filter(row => !row.name.startsWith('lo')).slice(0, 2);
    const seconds = lastSample ? (data.at - lastSample.at) / 1000 : 0;
    const info = counters.flatMap(row => {
      const prior = lastSample?.counters?.find(item => item.name === row.name);
      if (!prior || seconds <= 0 || row.rx < prior.rx || row.tx < prior.tx) return [];
      return [`${row.name} RX ${byteRate((row.rx - prior.rx) / seconds)} / TX ${byteRate((row.tx - prior.tx) / seconds)}`];
    });
    if (info.length) info.forEach(value => emit(value, data.at));
    else if (data.counters.length) emit('Reading interface counters', data.at);
    else emit(`Routes sampled · ${formatRoutes()} · counters unavailable`, data.at);
    if (data.flows && data.peers.length) emit(`TCP → ${data.peers.slice(0, 2).map(peer => peer.remote).join(', ')}`, data.at);
    lastSample = data;
  }
  $('sample-state').parentElement.dataset.ready = String(Boolean(lastSample));
  show('sample-state', lastSample ? time(lastSample.at) : 'waiting');
  if (state?.testResult && JSON.stringify(state.testResult) !== lastTest) {
    lastTest = JSON.stringify(state.testResult);
    const result = state.testResult;
    line(result.error ? result.error : [4, 6].map(version => result.during?.[version] ? `IPv${version}: reached target during block` :
      !result.before?.[version] ? `IPv${version}: baseline unreachable` :
      result.after?.[version] ? `IPv${version}: blocked and restored` : `IPv${version}: blocked; recovery unconfirmed`).join('\n'), result.error ? 'error' : '');
  }
}

async function tick() {
  if (loading || document.hidden) return;
  loading = true;
  try {
    const current = state;
    await Promise.allSettled([
      desk.status().then(next => { if (state === current) state = next; present(); }),
      desk.telemetry().then(next => { data = next; present(); }),
    ]);
  } finally { loading = false; }
}

const map = object => Object.entries(object || {}).map(([key, value]) => key.padEnd(18) + String(value)).join('\n');
const dump = object => JSON.stringify(object, null, 2);
const enabled = input => {
  if (input !== 'on' && input !== 'off') throw new Error('Use on or off');
  return input === 'on';
};
const count = (words, min, max = min) => {
  if (words.length < min || words.length > max) throw new Error('Wrong number of arguments. Type help for command syntax.');
};

async function service(name, value) {
  const result = await desk.action(name, value, state?.revision);
  if (!result) return '';
  state = result;
  present();
  if (result.error) throw new Error(result.error);
  return result;
}

function profile() {
  if (!state?.profile || state.available === false) throw new Error('Install or restart the service first');
  return structuredClone(state.profile);
}

async function run(words) {
  const [group, sub, ...args] = words;
  if (group === 'help') return help.map(([label, text]) => label + '\n  ' + text.replaceAll(' | ', '\n  ')).join('\n\n');
  if (group === 'clear') { output.replaceChildren(); return ''; }
  if (group === 'manual') {
    const error = await desk.utility('manual');
    if (error) throw new Error(error);
    return 'Opened README.md';
  }
  if (group === 'status') return map({ Policy: state?.status || 'Checking', Mode: state?.mode || 'off',
    Service: state?.available !== false && state?.installed ? 'Online' : 'Offline', Routes: formatRoutes(),
    Tunnel: observedVPN()?.name || 'None detected', 'Trial ends': state?.trial ? time(state.trial.endsAt * 1000) : '—',
    Detail: state?.error || state?.observation?.warning || '—' });
  if (group === 'events') return state?.events?.map(event => time(event.time) + '  ' + event.message).join('\n') || 'No service events';
  if (group === 'recover') {
    if (sub === 'copy') { await desk.copyRecovery(); return recovery; }
    if (sub === 'force') { await service('force-recover'); return 'Scoped recovery completed'; }
    count(words, 1);
    await service('recover');
    return 'cletch filter rules removed';
  }
  if (group === 'service') {
    count(args, 0);
    if (sub === 'install') { await service('install'); return 'Service ready. Filter is off.'; }
    if (sub === 'uninstall') { await service('uninstall'); return 'Service and its filter rules removed'; }
  }
  if (group === 'vpn') {
    if (sub === 'list') return state?.observation?.interfaces?.map(item =>
      `${item.id}  ${item.name}${item.wireguard ? '  [WireGuard]' : ''}`).join('\n') || 'No active VPN candidates';
    if (sub === 'select') {
      count(args, 1);
      const next = profile();
      const iface = state.observation?.interfaces?.find(item => item.id === args[0] || item.name === args[0]);
      if (!iface && args[0] !== 'wireguard') throw new Error('Choose an available interface from vpn list');
      next.tunnel = args[0] === 'wireguard' ? '@wireguard' : iface.id;
      await service('profile', next);
      return 'Selected ' + next.tunnel;
    }
    count(args, 0);
    if (sub === 'off') { await service('recover'); return 'cletch filter rules removed'; }
    if (sub === 'test') { lastTest = undefined; await service('test'); return 'Disconnect test armed'; }
    if (['trial', 'on', 'lock'].includes(sub)) {
      const kind = sub === 'trial' || (sub === 'lock' && state?.mode === 'off' && !state.trial) ? 'trial' : 'mode';
      const next = await service(kind, sub === 'lock' ? 'lock' : 'on');
      return next?.trial ? '60-second recovery timer active' : next?.status;
    }
  }
  if (group === 'profile') {
    if (sub === 'show') return dump(profile());
    if (sub === 'import') {
      const imported = await desk.file('import');
      if (!imported) return '';
      await service('profile', imported);
      return 'Profile saved';
    }
    if (sub === 'export') return await desk.file('export', profile()) ? 'Profile exported' : '';
    const next = profile();
    if (sub === 'ipv6') { count(args, 1); next.ipv6 = enabled(args[0]); }
    else if (sub === 'interval') { count(args, 1); next.interval = Number(args[0]); }
    else throw new Error('Unknown profile command');
    await service('profile', next);
    return 'Profile saved';
  }
  if (group === 'allow') {
    const next = profile();
    if (sub === 'show') return dump({ endpoint: next.endpoint, lan: next.lan,
      exceptions: next.exceptions.map((rule, index) => ({ number: index + 1, ...rule })) });
    if (sub === 'lan') { count(args, 1); next.lan = enabled(args[0]); }
    else if (sub === 'endpoint' && args[0] === 'clear') { count(args, 1); next.endpoint = null; }
    else if (sub === 'endpoint' || sub === 'add') {
      count(args, 3, sub === 'add' ? 4 : 3);
      const [network, protocol, port, app = ''] = args;
      const rule = { network, protocol, port: Number(port), app };
      if (sub === 'endpoint') next.endpoint = rule;
      else next.exceptions.push(rule);
    } else if (sub === 'remove') {
      count(args, 1);
      const number = Number(args[0]);
      if (!Number.isInteger(number) || number < 1 || number > next.exceptions.length) throw new Error('Unknown rule number');
      next.exceptions.splice(number - 1, 1);
    } else throw new Error('Unknown exception command');
    await service('profile', next);
    return 'Exceptions saved. Allowed exceptions can use a route outside the VPN.';
  }
  if (group === 'net') {
    if (sub === 'paths') return map({ 'Default interface': data?.route?.interface, 'Default gateway': data?.route?.gateway,
      'VPN peer path': data?.peerRoute?.interface, IPv4: route(4).join(', '), IPv6: route(6).join(', '),
      'Local addresses': data?.addresses?.map(item => item.name + ' ' + item.address).join('; ') });
    if (sub === 'flows') {
      count(args, 1);
      const on = enabled(args[0]);
      await desk.utility('flows', on);
      return on ? 'Established TCP endpoints will appear in the live stream. Payloads are never captured.' : 'TCP endpoints hidden';
    }
  }
  if (group === 'ip') {
    if (sub === 'watch') {
      count(args, 1);
      const on = enabled(args[0]);
      await desk.utility('ip-watch', on);
      return on ? 'IP watch enabled. ipwho.is sees each reachable exit IP about every two minutes.' : 'IP watch disabled';
    }
    if (sub === 'now') {
      const value = await desk.utility('ip-now');
      return value ? dump(value) : 'Use ip watch on first. Manual requests are rate-limited.';
    }
  }
  if (group === 'browser') {
    if (sub === 'open') { await desk.utility('browser-open'); return 'Opened the loopback browser check'; }
    if (sub === 'stop') { await desk.utility('browser-stop'); return 'Browser check stopped'; }
    if (sub === 'show') return data?.browser?.report ? map(data.browser.report.fields) : 'No browser report. Type browser open.';
  }
  if (group === 'dns') return state?.observation?.dns?.map(row => row.ip + ' via ' + (row.interface || 'unknown')).join('\n') || 'No OS DNS routes reported';
  if (group === 'check' && ['dns', 'webrtc'].includes(sub)) {
    await desk.link(sub === 'dns' ? 'dns' : 'checks');
    return 'Opened the external browser check';
  }
  if (group === 'ssh') {
    if (sub === 'list' || sub === 'stop-all') {
      const result = await desk.utility(sub === 'list' ? 'ssh-list' : 'ssh-stop-all');
      return result.length ? result.map(item => `${item.id}  ${item.state}  ${item.bind} → ${item.target}${item.detail ? '\n  ' + item.detail : ''}`).join('\n') : 'No SSH forwards';
    }
    if (sub === 'stop') { count(args, 1); await desk.utility('ssh-stop', args[0]); return 'SSH forward stopped'; }
    if (['socks', 'forward'].includes(sub)) {
      count(args, sub === 'socks' ? 4 : 6, sub === 'socks' ? 5 : 7);
      const [id, target, serverPort, localPort] = args;
      await desk.utility('ssh-start', { kind: sub, id, target, serverPort, localPort,
        remoteHost: sub === 'forward' ? args[4] : undefined, remotePort: sub === 'forward' ? args[5] : undefined,
        key: args[sub === 'forward' ? 6 : 4] });
      return 'Connecting. Use ssh list for state and errors.';
    }
  }
  if (group === 'layers') {
    if (sub === 'status') return [
      'Router VPN       Verify on the router; its tunnel is outside the host route table.',
      'Host egress      ' + (state?.status || 'Checking') + ' · ' + (observedVPN()?.name || 'no VPN route detected'),
      'VPN peer route   ' + (data?.peerRoute?.interface || 'unknown'),
      'Host public IP   ' + (data?.lookup?.ip || 'IP lookup off or unavailable'),
      'VM double hop    Use layers guest status <user@host> <ssh-port> to inspect the Linux guest.',
    ].join('\n');
    if (sub === 'guest') {
      count(args, 3, 4);
      const [action, target, port, key] = args;
      return await desk.utility('guest', { action, target, port, key }) || 'Guest command finished';
    }
  }
  if (group === 'guide') {
    let saved;
    try { saved = JSON.parse(localStorage.getItem('guideChecks') || '{}'); }
    catch { saved = {}; }
    if (sub === 'done' || sub === 'undo') {
      count(args, 1);
      if (!Object.hasOwn(guide, args[0])) throw new Error('Unknown checklist item');
      saved[args[0]] = sub === 'done';
      localStorage.setItem('guideChecks', JSON.stringify(saved));
    }
    return Object.entries(guide).map(([name, text]) => `[${saved[name] ? 'x' : ' '}] ${name.padEnd(10)} ${text}`).join('\n');
  }
  throw new Error('Unknown command. Type help.');
}

function errorText(error) { return error.message.replace(/^Error invoking remote method '[^']+': Error: /, '').slice(0, 1200); }
$('command-form').addEventListener('submit', async event => {
  event.preventDefault();
  const value = input.value.trim();
  if (!value) return;
  const urgent = /^(?:recover(?: force)?|vpn off)$/.test(value);
  if (working && !urgent) { line('A command is running. recover remains available.', 'error'); return; }
  input.value = '';
  if (history.at(-1) !== value) history.push(value);
  if (history.length > 80) history.shift();
  index = history.length;
  line('cletch $ ' + value, 'input');
  if (!urgent) working = true;
  show('console-state', 'running');
  try { line(await run(splitCommand(value))); }
  catch (error) { line(errorText(error), 'error'); }
  finally {
    if (!urgent) working = false;
    show('console-state', working ? 'running' : 'ready');
    void tick();
  }
});

input.addEventListener('keydown', event => {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault();
    index = Math.max(0, Math.min(history.length, index + (event.key === 'ArrowUp' ? -1 : 1)));
    input.value = history[index] || '';
    return;
  }
  if (event.key === 'Tab' && !event.shiftKey && input.value) {
    const options = [...new Set(completions)].filter(cmd => cmd.startsWith(input.value) && cmd !== input.value);
    if (options.length) {
      event.preventDefault();
      if (options.length === 1) input.value = options[0] + ' ';
      else line(options.join('   '));
    }
  }
});

line('Local session. Use help for commands or manual for the full setup.\nStart with status and vpn list. Probes and network changes are command-driven.');
emit('Local sampling initialized');
void tick();
setInterval(tick, mac ? 3000 : 5000);
setInterval(() => { if (state?.trial) present(); }, 1000);
