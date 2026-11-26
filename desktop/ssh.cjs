const path = require('node:path');
const { isIP } = require('node:net');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const windows = process.platform === 'win32';
const sshBinary = windows ? path.join(process.env.SystemRoot, 'System32', 'OpenSSH', 'ssh.exe') : '/usr/bin/ssh';

function parseHost(input) {
  const host = String(input || '').replace(/^\[([^\]]+)\]$/, '$1');
  if (!isIP(host) && !/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$/.test(host)) {
    throw new Error('Enter a valid host name or numeric IP');
  }
  return host;
}

function port(value) {
  if (!/^\d{1,5}$/.test(String(value)) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error('Enter a port from 1 to 65535');
  }
  return String(Number(value));
}

function sshArgs(target, serverPort = 22, key) {
  const destination = /^([a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63})@(.+)$/.exec(String(target || ''));
  if (!destination) throw new Error('Use user@host as the SSH destination');
  const host = parseHost(destination[2]);
  const args = ['-F', windows ? 'NUL' : '/dev/null', '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=2', '-o', 'ExitOnForwardFailure=yes', '-o', 'ForwardAgent=no',
    '-o', 'PermitLocalCommand=no', '-o', 'ControlMaster=no', '-p', port(serverPort), '-l', destination[1]];
  if (key) {
    if (typeof key !== 'string' || !path.isAbsolute(key) || /[\u0000-\u001f]/.test(key)) {
      throw new Error('Use an absolute path for the private key');
    }
    args.push('-o', 'IdentitiesOnly=yes', '-i', key);
  }
  return { args, host, target: destination[1] + '@' + host };
}

function tunnelCommand(request) {
  const { id, kind, target, serverPort, localPort, remoteHost, remotePort, key } = request;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,23}$/.test(id || '')) throw new Error('Invalid tunnel name');
  const { args, host, target: display } = sshArgs(target, serverPort, key);
  const bind = '127.0.0.1:' + port(localPort);
  if (kind === 'socks') args.push('-D', bind);
  else if (kind === 'forward') {
    const remote = parseHost(remoteHost);
    args.push('-L', bind + ':' + (isIP(remote) === 6 ? '[' + remote + ']' : remote) + ':' + port(remotePort));
  } else throw new Error('Unknown SSH tunnel type');
  args.push('-N', '-T', '-v', '--', host);
  return { args, id, bind, target: display, kind };
}

function sshManager(binary = sshBinary) {
  const sessions = new Map();
  function list() { return [...sessions.values()].map(({ child, ...entry }) => entry); }
  function stop(id) {
    const session = sessions.get(id);
    if (!session) throw new Error('Unknown tunnel');
    sessions.delete(id);
    if (session.child.exitCode === null && session.child.signalCode === null) session.child.kill();
    return list();
  }
  return {
    list,
    stop,
    stopAll() { for (const id of sessions.keys()) stop(id); return list(); },
    start(request) {
      const { args, id, ...labels } = tunnelCommand(request);
      if (sessions.has(id)) throw new Error('Use a new name or stop the previous tunnel first');
      if (sessions.size >= 8) throw new Error('Stop a tunnel before starting another');
      const child = spawn(binary, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      const session = { id, ...labels, state: 'Connecting', detail: '', child };
      sessions.set(id, session);
      let buffer = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => {
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop().slice(-1000);
        for (const line of lines) {
          if (line.includes('Local forwarding listening on 127.0.0.1 port')) {
            session.state = 'Listening';
          } else if (!line.startsWith('debug') && line.trim()) {
            session.detail = line.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(-200);
          }
        }
      });
      child.once('error', error => {
        session.state = 'Failed';
        session.detail = error.code === 'ENOENT' ? 'OpenSSH client is unavailable' : 'Could not start OpenSSH';
      });
      child.once('exit', code => {
        session.state = code === 0 ? 'Closed' : 'Failed';
        if (!session.detail && code !== 0) session.detail = `OpenSSH exited with code ${code}`;
      });
      return list();
    },
  };
}

async function guestOperation(target, serverPort, action, key) {
  if (!['up', 'down', 'status', 'probe'].includes(action)) throw new Error('Unknown guest operation');
  const { args, host } = sshArgs(target, serverPort, key);
  const { stdout } = await exec(sshBinary, [...args, '-T', '--', host,
    'sudo -n /usr/local/sbin/cletch-guest ' + action], { timeout: 25000, maxBuffer: 32768, windowsHide: true });
  return stdout.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim();
}

module.exports = { sshManager, tunnelCommand, sshArgs, guestOperation };
