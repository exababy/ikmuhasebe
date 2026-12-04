'use strict';
// Google OAuth + Drive REST API için küçük bir istemci (ek bağımlılık yok, Node fetch kullanır).
const crypto = require('crypto');

const API = process.env.GOOGLE_API_BASE || 'https://www.googleapis.com';
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
// drive.file: uygulama yalnızca kendi oluşturduğu dosya/klasörlere erişir.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER = 'application/vnd.google-apps.folder';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function authUrl({ clientId, redirectUri, state }) {
  const p = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${AUTH_URL}?${p}`;
}

async function tokenRequest(params) {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    // invalid_grant: refresh token iptal edilmiş / süresi dolmuş -> yeniden giriş gerekir
    throw new HttpError(j.error === 'invalid_grant' ? 401 : 502, j.error_description || j.error || 'Google token hatası');
  }
  return j;
}

function exchangeCode({ code, clientId, clientSecret, redirectUri }) {
  return tokenRequest({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
}

// refresh token başına: access token + ana klasör kimliği önbelleği
const cache = new Map();

class Drive {
  constructor({ refreshToken, clientId, clientSecret }) {
    this.rt = refreshToken;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    const key = crypto.createHash('sha256').update(refreshToken).digest('hex');
    if (!cache.has(key)) cache.set(key, {});
    this.c = cache.get(key);
  }

  forget() {
    for (const k of Object.keys(this.c)) delete this.c[k];
  }

  async token() {
    const c = this.c;
    if (c.at && c.exp > Date.now() + 60_000) return c.at;
    if (!c.refreshing) {
      c.refreshing = tokenRequest({
        refresh_token: this.rt,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        grant_type: 'refresh_token',
      })
        .then((j) => {
          c.at = j.access_token;
          c.exp = Date.now() + (j.expires_in || 3600) * 1000;
          return c.at;
        })
        .finally(() => {
          c.refreshing = null;
        });
    }
    return c.refreshing;
  }

  async req(method, path, { query, headers, body } = {}) {
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, v);
    const r = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${await this.token()}`, ...headers },
      body,
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) this.forget();
      const status = [401, 403, 404].includes(r.status) ? r.status : 502;
      throw new HttpError(status, j.error?.message || `Google Drive hatası (${r.status})`);
    }
    return r;
  }

  async json(method, path, opts = {}) {
    if (opts.data) {
      opts.body = JSON.stringify(opts.data);
      opts.headers = { 'Content-Type': 'application/json' };
    }
    return (await this.req(method, path, opts)).json();
  }

  about() {
    return this.json('GET', '/drive/v3/about', { query: { fields: 'user(emailAddress,displayName)' } });
  }

  async list(q, fields = 'id,name,parents,appProperties', pageSize = 1000) {
    const out = [];
    let pageToken;
    do {
      const j = await this.json('GET', '/drive/v3/files', {
        query: { q, pageSize, pageToken, spaces: 'drive', fields: `nextPageToken,files(${fields})` },
      });
      out.push(...(j.files || []));
      pageToken = pageSize === 1000 ? j.nextPageToken : null;
    } while (pageToken);
    return out;
  }

  get(id, fields = 'id,name,parents,appProperties,mimeType,trashed') {
    return this.json('GET', `/drive/v3/files/${id}`, { query: { fields } });
  }

  download(id) {
    return this.req('GET', `/drive/v3/files/${id}`, { query: { alt: 'media' } });
  }

  createFolder(name, parentId, appProperties) {
    return this.json('POST', '/drive/v3/files', {
      query: { fields: 'id,name,parents,appProperties' },
      data: { name, mimeType: FOLDER, parents: parentId ? [parentId] : undefined, appProperties },
    });
  }

  async upload(name, parentId, mime, buffer) {
    const boundary = 'ik' + crypto.randomBytes(12).toString('hex');
    const meta = JSON.stringify({ name, parents: [parentId], mimeType: mime });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
      buffer,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const r = await this.req('POST', '/upload/drive/v3/files', {
      query: { uploadType: 'multipart', fields: 'id' },
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    return r.json();
  }

  async updateContent(id, mime, buffer) {
    const r = await this.req('PATCH', `/upload/drive/v3/files/${id}`, {
      query: { uploadType: 'media', fields: 'id' },
      headers: { 'Content-Type': mime },
      body: buffer,
    });
    return r.json();
  }

  patch(id, data, query = {}) {
    return this.json('PATCH', `/drive/v3/files/${id}`, {
      query: { fields: 'id,name,parents,appProperties', ...query },
      data,
    });
  }

  trash(id) {
    return this.patch(id, { trashed: true });
  }

  // Ana klasörü bul, yoksa oluştur.
  async root(folderName) {
    const c = this.c;
    if (c.rootId) return c.rootId;
    if (!c.rooting) {
      c.rooting = (async () => {
        const found = await this.list(`appProperties has { key='ik' and value='root' } and trashed=false`, 'id', 10);
        const id = found[0]?.id || (await this.createFolder(folderName, null, { ik: 'root' })).id;
        c.rootId = id;
        return id;
      })().finally(() => {
        c.rooting = null;
      });
    }
    return c.rooting;
  }
}

module.exports = { Drive, HttpError, authUrl, exchangeCode };
