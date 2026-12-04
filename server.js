'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const express = require('express');
const { Drive, HttpError, authUrl, exchangeCode } = require('./lib/drive');

const PORT = Number(process.env.PORT) || 3000;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const FOLDER_NAME = process.env.DRIVE_FOLDER_NAME || 'İK Çalışan Kayıtları';
const REDIRECT_URI = `${BASE_URL}/auth/callback`;
const SECURE = BASE_URL.startsWith('https://');
const DEFAULT_GROUP = 'Genel';

let secret = process.env.SESSION_SECRET;
if (!secret) {
  secret = crypto.randomBytes(32).toString('hex');
  console.warn('UYARI: SESSION_SECRET tanımlı değil. Sunucu yeniden başlayınca herkesin tekrar giriş yapması gerekir.');
}
if (!CLIENT_ID || !CLIENT_SECRET) {
  console.warn('UYARI: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET tanımlı değil. Kurulum için README.md dosyasına bakın.');
}
const KEY = crypto.createHash('sha256').update(secret).digest();

// ---------- Oturum: Google refresh token'ı şifreli bir çerezde tutulur (sunucuda veri saklanmaz) ----------
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
}
function unseal(str) {
  try {
    const b = Buffer.from(str, 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch {
    return null;
  }
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setCookie(res, name, value, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (SECURE) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Frame-Options', 'DENY');
  next();
});
app.use(express.json({ limit: '8mb' }));

// ---------- Google ile giriş ----------
app.get('/auth/login', (req, res) => {
  if (!CLIENT_ID || !CLIENT_SECRET) return res.status(500).send('Google OAuth ayarları eksik. README.md dosyasına bakın.');
  const state = crypto.randomBytes(16).toString('hex');
  setCookie(res, 'ik_state', state, 600);
  res.redirect(authUrl({ clientId: CLIENT_ID, redirectUri: REDIRECT_URI, state }));
});

app.get('/auth/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const expected = cookies(req).ik_state;
  setCookie(res, 'ik_state', '', 0);
  if (error || !code || !state || state !== expected) return res.redirect('/?giris=hata');
  try {
    const tok = await exchangeCode({ code: String(code), clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, redirectUri: REDIRECT_URI });
    if (!tok.refresh_token) return res.redirect('/?giris=hata');
    setCookie(res, 'ik_s', seal({ rt: tok.refresh_token }), 60 * 60 * 24 * 365);
    res.redirect('/');
  } catch (e) {
    console.error('Giriş hatası:', e.message);
    res.redirect('/?giris=hata');
  }
});

// ---------- API ----------
const api = express.Router();

api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // CSRF: değişiklik yapan istekler uygulamanın kendi fetch çağrısından gelmeli
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'ik') throw new HttpError(403, 'Geçersiz istek');
  const s = unseal(cookies(req).ik_s || '');
  if (!s?.rt) throw new HttpError(401, 'Giriş gerekli');
  req.drive = new Drive({ refreshToken: s.rt, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  next();
});

const ID_RE = /^[\w-]{5,100}$/;
function checkId(id) {
  if (!ID_RE.test(String(id))) throw new HttpError(400, 'Geçersiz kimlik');
  return String(id);
}
const str = (v, max = 200) => (v == null ? '' : String(v)).trim().slice(0, max);
const strList = (v, max = 30) => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean).slice(0, max) : []);

// Drive appProperties: anahtar+değer en fazla 124 bayt (UTF-8)
function prop(key, value) {
  let v = String(value || '');
  while (Buffer.byteLength(key + v) > 120) v = v.slice(0, -1);
  return v || null;
}

function cleanEmployee(b = {}) {
  const k = b.kayitliTelefonlar || {};
  const d = {
    adSoyad: str(b.adSoyad, 120),
    tc: str(b.tc, 11),
    telefon: str(b.telefon, 30),
    meslek: str(b.meslek, 100),
    dogumTarihi: /^\d{4}-\d{2}-\d{2}$/.test(b.dogumTarihi || '') ? b.dogumTarihi : '',
    babaAdi: str(b.babaAdi, 80),
    anneAdi: str(b.anneAdi, 80),
    oncekiIsler: strList(b.oncekiIsler, 50),
    adres: str(b.adres, 1000),
    kayitliTelefonlar: { kendisi: strList(k.kendisi), anne: strList(k.anne), baba: strList(k.baba) },
  };
  if (!d.adSoyad) throw new HttpError(400, 'İsim soyisim zorunludur');
  if (d.tc && !/^\d{11}$/.test(d.tc)) throw new HttpError(400, 'TC kimlik numarası 11 haneli olmalıdır');
  return d;
}

function parsePhoto(photo) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(photo || '');
  if (!m) throw new HttpError(400, 'Geçersiz fotoğraf');
  return Buffer.from(m[1], 'base64');
}

const groupOut = (f) => ({ id: f.id, name: f.name });
const employeeOut = (f) => {
  const p = f.appProperties || {};
  return {
    id: f.id,
    adSoyad: f.name,
    groupId: f.parents?.[0] || null,
    telefon: p.tel || '',
    meslek: p.meslek || '',
    tc: p.tc || '',
    photoId: p.photoId || null,
    pv: p.pv || '',
  };
};
const summaryProps = (d) => ({ tel: prop('tel', d.telefon), meslek: prop('meslek', d.meslek), tc: prop('tc', d.tc) });

async function listGroups(drive) {
  const root = await drive.root(FOLDER_NAME);
  return drive.list(`appProperties has { key='ik' and value='group' } and '${root}' in parents and trashed=false`);
}
async function getKind(drive, id, kind) {
  const f = await drive.get(checkId(id));
  if (f.trashed || f.appProperties?.ik !== kind) throw new HttpError(404, 'Kayıt bulunamadı');
  return f;
}
async function resolveGroup(drive, groupId) {
  if (groupId) return (await getKind(drive, groupId, 'group')).id;
  const groups = await listGroups(drive);
  const g = groups.find((x) => x.name === DEFAULT_GROUP) || groups[0];
  return g ? g.id : (await drive.createFolder(DEFAULT_GROUP, await drive.root(FOLDER_NAME), { ik: 'group' })).id;
}

api.get('/me', async (req, res) => {
  const a = await req.drive.about();
  res.json({ email: a.user?.emailAddress || '', name: a.user?.displayName || '' });
});

api.post('/logout', (req, res) => {
  setCookie(res, 'ik_s', '', 0);
  res.json({ ok: true });
});

// Tüm gruplar + çalışan özetleri (tek seferde)
api.get('/data', async (req, res) => {
  const drive = req.drive;
  const rootId = await drive.root(FOLDER_NAME);
  let [groups, employees] = await Promise.all([
    listGroups(drive),
    drive.list(`appProperties has { key='ik' and value='employee' } and trashed=false`),
  ]);
  if (!groups.length) groups = [await drive.createFolder(DEFAULT_GROUP, rootId, { ik: 'group' })];
  res.json({ rootId, groups: groups.map(groupOut), employees: employees.map(employeeOut) });
});

// ----- Gruplar -----
async function uniqueGroupName(drive, name, exceptId) {
  name = str(name, 60);
  if (!name) throw new HttpError(400, 'Grup adı boş olamaz');
  const groups = await listGroups(drive);
  if (groups.some((g) => g.id !== exceptId && g.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) {
    throw new HttpError(409, 'Bu isimde bir grup zaten var');
  }
  return name;
}

api.post('/groups', async (req, res) => {
  const name = await uniqueGroupName(req.drive, req.body?.name);
  const f = await req.drive.createFolder(name, await req.drive.root(FOLDER_NAME), { ik: 'group' });
  res.json(groupOut(f));
});

api.patch('/groups/:id', async (req, res) => {
  const g = await getKind(req.drive, req.params.id, 'group');
  const name = await uniqueGroupName(req.drive, req.body?.name, g.id);
  res.json(groupOut(await req.drive.patch(g.id, { name })));
});

api.delete('/groups/:id', async (req, res) => {
  const g = await getKind(req.drive, req.params.id, 'group');
  const inside = await req.drive.list(`'${g.id}' in parents and trashed=false`, 'id', 1);
  if (inside.length) throw new HttpError(409, 'Grup boş değil. Önce çalışanları başka gruba taşıyın.');
  await req.drive.trash(g.id);
  res.json({ ok: true });
});

// ----- Çalışanlar -----
api.get('/employees/:id', async (req, res) => {
  const f = await getKind(req.drive, req.params.id, 'employee');
  let data = {};
  if (f.appProperties.infoId) data = await (await req.drive.download(f.appProperties.infoId)).json();
  res.json({ ...data, ...employeeOut(f) });
});

api.post('/employees', async (req, res) => {
  const drive = req.drive;
  const d = cleanEmployee(req.body);
  const photo = req.body.photo ? parsePhoto(req.body.photo) : null;
  const groupId = await resolveGroup(drive, req.body.groupId);
  const now = new Date().toISOString();
  const data = { ...d, olusturma: now, guncelleme: now };

  const folder = await drive.createFolder(d.adSoyad, groupId, { ik: 'employee' });
  try {
    const [info, foto] = await Promise.all([
      drive.upload('bilgi.json', folder.id, 'application/json', Buffer.from(JSON.stringify(data, null, 2))),
      photo ? drive.upload('foto.jpg', folder.id, 'image/jpeg', photo) : null,
    ]);
    const f = await drive.patch(folder.id, {
      appProperties: { ...summaryProps(d), infoId: info.id, photoId: foto?.id || null, pv: foto ? String(Date.now()) : null },
    });
    res.json({ ...data, ...employeeOut(f) });
  } catch (e) {
    await drive.trash(folder.id).catch(() => {}); // yarım kalan kaydı temizle
    throw e;
  }
});

api.put('/employees/:id', async (req, res) => {
  const drive = req.drive;
  const f = await getKind(drive, req.params.id, 'employee');
  const p = f.appProperties;
  const d = cleanEmployee(req.body);
  // photo: dataURL -> değiştir, null -> sil, tanımsız -> dokunma
  const photo = req.body.photo ? parsePhoto(req.body.photo) : null;
  const removePhoto = req.body.photo === null;
  const newGroup = req.body.groupId && req.body.groupId !== f.parents?.[0] ? (await getKind(drive, req.body.groupId, 'group')).id : null;

  let old = {};
  if (p.infoId) old = await (await drive.download(p.infoId)).json().catch(() => ({}));
  const data = { ...d, olusturma: old.olusturma || new Date().toISOString(), guncelleme: new Date().toISOString() };
  const json = Buffer.from(JSON.stringify(data, null, 2));

  const props = { ...summaryProps(d) };
  const jobs = [
    p.infoId
      ? drive.updateContent(p.infoId, 'application/json', json)
      : drive.upload('bilgi.json', f.id, 'application/json', json).then((r) => (props.infoId = r.id)),
  ];
  if (photo) {
    props.pv = String(Date.now());
    jobs.push(
      p.photoId
        ? drive.updateContent(p.photoId, 'image/jpeg', photo)
        : drive.upload('foto.jpg', f.id, 'image/jpeg', photo).then((r) => (props.photoId = r.id))
    );
  } else if (removePhoto && p.photoId) {
    props.photoId = null;
    props.pv = null;
    jobs.push(drive.trash(p.photoId));
  }
  await Promise.all(jobs);

  const query = newGroup ? { addParents: newGroup, removeParents: (f.parents || []).join(',') } : {};
  const updated = await drive.patch(f.id, { name: d.adSoyad, appProperties: props }, query);
  res.json({ ...data, ...employeeOut(updated) });
});

api.delete('/employees/:id', async (req, res) => {
  const f = await getKind(req.drive, req.params.id, 'employee');
  await req.drive.trash(f.id); // Drive çöp kutusuna gider, 30 gün içinde geri alınabilir
  res.json({ ok: true });
});

api.get('/photo/:id', async (req, res) => {
  const r = await req.drive.download(checkId(req.params.id));
  res.set('Content-Type', 'image/jpeg');
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.send(Buffer.from(await r.arrayBuffer()));
});

api.use((req, res) => res.status(404).json({ error: 'Bulunamadı' }));

app.use('/api', api);

app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
  })
);

app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
  if (status >= 500) console.error(err);
  if (status === 401) setCookie(res, 'ik_s', '', 0);
  const message = status === 413 ? 'Dosya çok büyük' : status === 500 ? 'Sunucu hatası' : err.message;
  res.status(status).json({ error: message });
});

app.listen(PORT, () => console.log(`Çalışan kayıtları uygulaması hazır: ${BASE_URL}`));
