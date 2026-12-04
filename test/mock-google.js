'use strict';
// Test için sahte Google OAuth + Drive API (yalnızca uygulamanın kullandığı uçlar).
const http = require('http');

function start(port) {
  const files = new Map();
  let seq = 0;
  const meta = (f) => ({ id: f.id, name: f.name, parents: f.parents, appProperties: f.appProperties, mimeType: f.mimeType, trashed: f.trashed });
  const isTrashed = (f) => f.trashed || (f.parents || []).some((p) => files.get(p) && isTrashed(files.get(p)));
  const create = (m, content) => {
    const f = { id: 'file_' + String(++seq).padStart(4, '0'), name: m.name, parents: m.parents || ['root'], appProperties: m.appProperties || {}, mimeType: m.mimeType, trashed: false, content };
    files.set(f.id, f);
    return f;
  };
  const applyProps = (f, props) => {
    for (const [k, v] of Object.entries(props || {})) v === null ? delete f.appProperties[k] : (f.appProperties[k] = v);
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      const p = url.pathname;
      if (p === '/auth') {
        res.writeHead(302, { Location: `${url.searchParams.get('redirect_uri')}?code=testcode&state=${url.searchParams.get('state')}` });
        return res.end();
      }
      if (p === '/token') return send(200, { access_token: 'at', expires_in: 3600, refresh_token: 'rt-test' });
      if (req.headers.authorization !== 'Bearer at') return send(401, { error: { message: 'unauthorized' } });
      if (p === '/drive/v3/about') return send(200, { user: { emailAddress: 'test@example.com', displayName: 'Test' } });

      if (p === '/drive/v3/files' && req.method === 'GET') {
        const q = url.searchParams.get('q');
        const kind = /value='(\w+)'/.exec(q)?.[1];
        const parent = /'([\w-]+)' in parents/.exec(q)?.[1];
        const out = [...files.values()].filter((f) => !isTrashed(f) && (!kind || f.appProperties.ik === kind) && (!parent || f.parents.includes(parent)));
        return send(200, { files: out.map(meta) });
      }
      if (p === '/drive/v3/files' && req.method === 'POST') return send(200, meta(create(JSON.parse(body))));
      if (p === '/upload/drive/v3/files' && req.method === 'POST') {
        const boundary = /boundary=(.+)$/.exec(req.headers['content-type'])[1];
        const raw = body.toString('latin1');
        const parts = raw.split('--' + boundary).slice(1, -1).map((s) => s.slice(s.indexOf('\r\n\r\n') + 4, -2));
        const m = JSON.parse(Buffer.from(parts[0], 'latin1').toString('utf8'));
        return send(200, meta(create(m, Buffer.from(parts[1], 'latin1'))));
      }
      const id = /\/files\/([\w-]+)$/.exec(p)?.[1];
      const f = files.get(id);
      if (!f) return send(404, { error: { message: 'File not found' } });
      if (p.startsWith('/upload/') && req.method === 'PATCH') {
        f.content = body;
        return send(200, meta(f));
      }
      if (req.method === 'PATCH') {
        const m = JSON.parse(body);
        if (m.name) f.name = m.name;
        if (m.trashed) f.trashed = true;
        applyProps(f, m.appProperties);
        const rm = (url.searchParams.get('removeParents') || '').split(',');
        if (url.searchParams.get('addParents')) f.parents = f.parents.filter((x) => !rm.includes(x)).concat(url.searchParams.get('addParents'));
        return send(200, meta(f));
      }
      if (url.searchParams.get('alt') === 'media') {
        res.writeHead(200, { 'Content-Type': f.mimeType });
        return res.end(f.content);
      }
      send(200, meta(f));
    });
  });
  return new Promise((ok) => server.listen(port, () => ok({ server, files })));
}

module.exports = { start };
