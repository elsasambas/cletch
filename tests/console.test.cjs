const { test } = require('node:test');
const assert = require('node:assert/strict');
const { splitCommand } = require('../desktop/command-parser.js');
const { tunnelCommand } = require('../desktop/ssh.cjs');
const { parseMacCounters, parseMacPeers, routeFields, normalizedLookup } = require('../desktop/net-monitor.cjs');
const path = require('node:path');

test('console quotes stay literal and enforce closed strings', () => {
  assert.deepEqual(splitCommand(' ssh socks work user@host 22 1080 "/Users/test/my key" '),
    ['ssh', 'socks', 'work', 'user@host', '22', '1080', '/Users/test/my key']);
  assert.deepEqual(splitCommand('allow add 192.0.2.1 tcp 443 "C:\\Program Files\\Test\\app.exe"'),
    ['allow', 'add', '192.0.2.1', 'tcp', '443', 'C:\\Program Files\\Test\\app.exe']);
  assert.throws(() => splitCommand('ssh "missing'));
  assert.deepEqual(splitCommand('x $(echo y);'), ['x', '$(echo', 'y);']);
});

test('SSH pins strict host verification and uses loopback-only binds and structured arguments', () => {
  const forward = { kind: 'forward', id: 'demo', target: 'user@[2001:db8::1]', serverPort: '22', localPort: 8080,
    remoteHost: '::1', remotePort: '80', key: path.resolve('private-key') };
  const result = tunnelCommand(forward);
  assert.equal(result.bind, '127.0.0.1:8080');
  assert.ok(result.args.includes('StrictHostKeyChecking=yes'));
  assert.ok(result.args.includes('ExitOnForwardFailure=yes'));
  assert.ok(result.args.includes('127.0.0.1:8080:[::1]:80'));
  assert.deepEqual(result.args.slice(-2), ['--', '2001:db8::1']);
  assert.throws(() => tunnelCommand({ ...forward, target: 'u@-oProxyCommand=foo' }));
  assert.throws(() => tunnelCommand({ ...forward, localPort: '0.0.0.0:8080' }));
  assert.throws(() => tunnelCommand({ ...forward, remoteHost: 'test;whoami' }));
  assert.throws(() => tunnelCommand({ ...forward, key: '-oProxyCommand=x' }));
});

test('Mac monitor counts interface link rows once and reports established remote peers only', () => {
  const simulated = 'Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll\n' +
    'en0 1500 <Link#8> 00:00:00:00:00:00 10 0 3450 4 0 1234 0\n' +
    'en0 1500 192.0.2.0 192.0.2.2 10 - 3450 4 - 1234 -\n' +
    'utun4 1500 <Link#24> 31 0 2991 26 0 1205 0\n';
  assert.deepEqual(parseMacCounters(simulated), [
    { name: 'en0', rx: 3450, tx: 1234 },
    { name: 'utun4', rx: 2991, tx: 1205 },
  ]);
  const sockets = 'tcp4 0 0 192.0.2.2.34567 198.51.100.7.443 ESTABLISHED\n' +
    'tcp4 0 0 127.0.0.1.34567 127.0.0.1.8080 ESTABLISHED\n' +
    'tcp6 0 0 2001:db8::1.1212 2001:db8::f.443 ESTABLISHED\n' +
    'tcp4 0 0 *.* 192.0.2.4.443 LISTEN\n';
  assert.deepEqual(parseMacPeers(sockets), [{ remote: '198.51.100.7:443', count: 1 }, { remote: '[2001:db8::f]:443', count: 1 }]);
  assert.deepEqual(routeFields(' gateway: 192.0.2.1\ninterface: en0\n'), { interface: 'en0', gateway: '192.0.2.1' });
});

test('public report validates addresses and strips non-display bytes', () => {
  assert.throws(() => normalizedLookup({ success: true, ip: '<script>' }));
  assert.equal(normalizedLookup({ success: true, ip: '192.0.2.1', city: 'Test\nCity', connection: { asn: 64500 } }).city, 'TestCity');
});
