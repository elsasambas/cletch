const http = require('node:http');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');

const document = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>cletch browser check</title><main><h1>Browser check</h1><p>This browser reports its signals to cletch over loopback every 30 seconds. Close this tab to stop.</p><pre id="report">Reading browser signals…</pre></main><script src="probe.js" defer></script>';

function browserProbe() {
  let server, address, report;
  return {
    async start() {
      if (address) return address;
      const token = randomBytes(24).toString('hex');
      const page = '/' + token + '/';
      const script = await fs.readFile(join(__dirname, 'browser-signals.js'));
      server = http.createServer({ requestTimeout: 5000, headersTimeout: 5000 }, (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
        if (req.headers.host !== new URL(address).host) { res.writeHead(400).end(); return; }
        if (req.method === 'GET' && req.url === page) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(document);
        } else if (req.method === 'GET' && req.url === page + 'probe.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' }).end(script);
        } else if (req.method === 'POST' && req.url === page + 'report' &&
                   req.headers.origin === new URL(address).origin && req.headers['content-type'] === 'application/json') {
          let data = '';
          req.setEncoding('utf8');
          req.on('data', chunk => { data += chunk; if (data.length > 7000) req.destroy(); });
          req.on('end', () => {
            try {
              const input = JSON.parse(data);
              if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Bad report');
              report = { observedAt: Date.now(), fields: Object.fromEntries(
                Object.entries(input).slice(0, 24).filter(([, value]) => ['string', 'boolean', 'number'].includes(typeof value))
                  .map(([name, value]) => [name.slice(0, 64), String(value).slice(0, 500)]),
              ) };
              res.writeHead(204).end();
            } catch { res.writeHead(400).end(); }
          });
        } else res.writeHead(404).end();
      });
      try {
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', resolve);
        });
      } catch (error) { server = null; throw error; }
      address = `http://127.0.0.1:${server.address().port}${page}`;
      return address;
    },
    status() { return { running: Boolean(server), report }; },
    stop() {
      if (server) { server.close(); server.closeAllConnections(); }
      server = address = report = null;
    },
  };
}

module.exports = { browserProbe };
