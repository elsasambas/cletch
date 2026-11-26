const https = require('node:https');
const { networkInterfaces } = require('node:os');
const { isIP } = require('node:net');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

const exec = promisify(execFile);
const mac = process.platform === 'darwin';
const win = process.platform === 'win32';
const powerShell = win && path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const publicEndpoint = 'https://ipwho.is/?fields=success,message,ip,type,country,region,city,connection,timezone';
const publicPeriod = 120000;

async function command(binary, args) {
  const { stdout } = await exec(binary, args, { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 });
  return stdout;
}

function parseMacCounters(text) {
  const rows = [];
  for (const row of text.split('\n')) {
    const fields = row.trim().split(/\s+/);
    if (!fields[2]?.startsWith('<Link#') || fields.length < 10) continue;
    // Point-to-point interfaces have an empty link address. Byte columns are stable from the right.
    const rx = Number(fields.at(-5)), tx = Number(fields.at(-2));
    if (Number.isSafeInteger(rx) && Number.isSafeInteger(tx)) rows.push({ name: fields[0].replace(/\*$/, ''), rx, tx });
  }
  return rows;
}

function parseMacPeers(text) {
  const peers = new Map();
  for (const row of text.split('\n')) {
    const fields = row.trim().split(/\s+/);
    if (fields.length < 6 || !/^tcp[46]$/.test(fields[0]) || !fields.includes('ESTABLISHED')) continue;
    const [address, port] = [fields[4].slice(0, fields[4].lastIndexOf('.')), fields[4].split('.').at(-1)];
    if (!isIP(address) || !/^\d+$/.test(port) || address === '::1' || address.startsWith('127.')) continue;
    const remote = isIP(address) === 6 ? `[${address}]:${port}` : `${address}:${port}`;
    peers.set(remote, (peers.get(remote) || 0) + 1);
  }
  return Array.from(peers, ([remote, count]) => ({ remote, count })).slice(0, 12);
}

function routeFields(text) {
  return {
    interface: text.match(/^\s*interface:\s*(\S+)/m)?.[1] || '',
    gateway: text.match(/^\s*gateway:\s*(\S+)/m)?.[1] || '',
  };
}

async function macSample(flows, endpoint) {
  const peer = endpoint?.split('/')[0];
  const jobs = await Promise.allSettled([
    command('/usr/sbin/netstat', ['-ibn']),
    command('/sbin/route', ['-n', 'get', 'default']),
    peer && isIP(peer) ? command('/sbin/route', ['-n', 'get', isIP(peer) === 6 ? '-inet6' : '-inet', peer]) : '',
    flows ? command('/usr/sbin/netstat', ['-an', '-p', 'tcp']) : '',
  ]);
  const [stats, route, peerRoute, sockets] = jobs.map(job => job.status === 'fulfilled' ? job.value : '');
  return { counters: parseMacCounters(stats), peers: parseMacPeers(sockets), route: routeFields(route),
    peerRoute: routeFields(peerRoute), flowsUnavailable: flows && !sockets };
}

async function localSample(flows, endpoint) {
  const addresses = Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    addresses.filter(address => !address.internal).map(({ address, family }) => ({ name, address, family })));
  let sampled = { counters: [], peers: [], route: {}, peerRoute: {}, flowsUnavailable: flows };
  try {
    if (mac) sampled = await macSample(flows, endpoint);
    if (win) sampled = JSON.parse(await command(powerShell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(__dirname, '..', 'service', 'stats.ps1'), flows ? 'true' : 'false', endpoint?.split('/')[0] || 'none']));
  } catch { /* preserve interface addresses if OS counters cannot be read */ }
  return { at: Date.now(), addresses, ...sampled };
}

function normalizedLookup(data) {
  if (!data || data.success !== true || !isIP(data.ip)) throw new Error('The provider returned no usable IP');
  const value = item => typeof item === 'string' ? item.slice(0, 180).replace(/[\u0000-\u001f\u007f-\u009f]/g, '') : '';
  return { ip: data.ip, family: isIP(data.ip), country: value(data.country), region: value(data.region),
    city: value(data.city), isp: value(data.connection?.isp), org: value(data.connection?.org),
    asn: Number.isSafeInteger(data.connection?.asn) ? data.connection.asn : null,
    timezone: value(data.timezone?.id), observedAt: Date.now() };
}

function queryPublic(family, signal) {
  return new Promise((resolve, reject) => {
    const request = https.get(publicEndpoint, { family, signal, timeout: 5000,
      headers: { Accept: 'application/json', 'User-Agent': 'cletch-ip-lookup/2.08' },
    }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error('Provider HTTP ' + response.statusCode));
        return;
      }
      let data = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        data += chunk;
        if (data.length > 16000) request.destroy(new Error('Provider response is too large'));
      });
      response.once('error', reject);
      response.once('end', () => {
        try { resolve(normalizedLookup(JSON.parse(data))); }
        catch (error) { reject(error); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('Lookup timeout')));
    request.on('error', reject);
  });
}

function monitor() {
  let flows = false, publicWatch = false, lookup = null, lastPublic = 0, lastDevice = 0, generation = 0;
  let sample, sampleTask, publicTask, abort, publicPath;
  let pendingUpdate = false;
  async function checkPublic(force = false) {
    if (!publicWatch || publicTask || Date.now() - lastPublic < (force ? 20000 : publicPeriod)) return lookup;
    lastPublic = Date.now();
    const epoch = generation;
    abort = new AbortController();
    publicTask = (async () => {
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(6500)]);
        const exits = await Promise.allSettled([queryPublic(4, signal), queryPublic(6, signal)]);
        const [v4, v6] = exits.map(exit => exit.status === 'fulfilled' ? exit.value : null);
        const data = v4 || v6;
        if (!data) throw new Error('Lookup unavailable on IPv4 and IPv6');
        if (publicWatch && epoch === generation) {
          lookup = { ...data, exits: { IPv4: v4, IPv6: v6 } };
          pendingUpdate = false;
        }
      } catch {
        if (publicWatch && epoch === generation) {
          pendingUpdate = false;
          lookup = { error: 'Lookup unavailable', observedAt: Date.now() };
        }
      } finally { publicTask = null; abort = null; }
    })();
    await publicTask;
    return lookup;
  }
  async function snapshot(endpoint) {
    const now = Date.now();
    if (!sampleTask && (!sample || now - lastDevice >= (mac ? 2700 : 8000))) {
      lastDevice = now;
      sampleTask = localSample(flows, endpoint).then(next => { sample = next; }).finally(() => { sampleTask = null; });
    }
    if (sampleTask) await sampleTask;
    void checkPublic(pendingUpdate);
    return { ...sample, peers: flows ? sample?.peers || [] : [], flows, publicWatch, lookup };
  }
  return {
    snapshot,
    setFlows(value) { flows = value; lastDevice = 0; },
    notePath(signature) {
      if (publicPath !== undefined && publicPath !== signature && publicWatch) {
        generation += 1;
        lookup = null;
        pendingUpdate = true;
        abort?.abort();
      }
      publicPath = signature;
    },
    setPublic(value) {
      publicWatch = value;
      if (!value) { generation += 1; lookup = null; abort?.abort(); }
      else void checkPublic(true);
    },
    checkPublic,
    stop() { this.setPublic(false); this.setFlows(false); },
  };
}

module.exports = { monitor, parseMacCounters, parseMacPeers, routeFields, normalizedLookup };
