'use strict';
const app = document.getElementById('app');
const state = { me: null, rootId: null, groups: [], employees: [], filter: 'all', search: '' };

// ---------- Yardımcılar ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tr = (s) => String(s || '').toLocaleLowerCase('tr');
const telHref = (t) => 'tel:' + String(t).replace(/[^\d+]/g, '');
const groupName = (id) => state.groups.find((g) => g.id === id)?.name || '';
const sortTr = (a, b) => a.localeCompare(b, 'tr');

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}

async function api(method, url, body) {
  let r;
  try {
    r = await fetch('/api' + url, {
      method,
      headers: { 'X-Requested-With': 'ik', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Bağlantı yok. İnternetinizi kontrol edin.');
  }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) {
    state.me = null;
    renderLogin();
    throw new Error('Oturum kapandı, tekrar giriş yapın.');
  }
  if (!r.ok) throw new Error(j.error || 'Bir hata oluştu');
  return j;
}

function initials(name) {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toLocaleUpperCase('tr') || '?';
}
function avatar(e, src) {
  const url = src || (e.photoId ? `/api/photo/${e.photoId}?v=${encodeURIComponent(e.pv)}` : '');
  return `<div class="avatar">${url ? `<img src="${esc(url)}" alt="" loading="lazy">` : esc(initials(e.adSoyad))}</div>`;
}

function tcGecerli(tc) {
  if (!/^[1-9]\d{10}$/.test(tc)) return false;
  const d = [...tc].map(Number);
  const tek = d[0] + d[2] + d[4] + d[6] + d[8];
  const cift = d[1] + d[3] + d[5] + d[7];
  if ((((tek * 7 - cift) % 10) + 10) % 10 !== d[9]) return false;
  return d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}

function tarih(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const now = new Date();
  let yas = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) yas--;
  return `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y} (${yas} yaş)`;
}

// Fotoğrafı telefonda küçült (en fazla 1000px, JPEG) -> hızlı yükleme, az yer
async function resizePhoto(file) {
  let src;
  try {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    src = await new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => fail(new Error('Fotoğraf okunamadı'));
      img.src = URL.createObjectURL(file);
    });
  }
  const scale = Math.min(1, 1000 / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * scale);
  c.height = Math.round(src.height * scale);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

// ---------- Giriş ----------
function renderLogin() {
  const hata = new URLSearchParams(location.search).get('giris') === 'hata';
  app.innerHTML = `
    <div class="center login"><div>
      <img src="/icons/icon-192.png" alt="">
      <h1>Çalışan Kayıtları</h1>
      <p>Tüm veriler kendi Google Drive hesabınızda saklanır.</p>
      ${hata ? '<p class="err">Giriş tamamlanamadı. Tekrar deneyin.</p>' : ''}
      <a class="btn" href="/auth/login">Google ile giriş yap</a>
    </div></div>`;
}

// ---------- Liste ----------
function renderList() {
  const counts = {};
  for (const e of state.employees) counts[e.groupId] = (counts[e.groupId] || 0) + 1;
  if (state.filter !== 'all' && !state.groups.some((g) => g.id === state.filter)) state.filter = 'all';

  app.innerHTML = `
    <div class="bar"><h1>Çalışanlar</h1><button id="menu" aria-label="Menü"><span class="icon">☰</span></button></div>
    <div class="search"><input id="q" type="search" placeholder="İsim, meslek, telefon veya TC ara" value="${esc(state.search)}" autocomplete="off"></div>
    <div class="chips">
      <button class="chip ${state.filter === 'all' ? 'on' : ''}" data-g="all">Tümü <small>${state.employees.length}</small></button>
      ${state.groups.map((g) => `<button class="chip ${state.filter === g.id ? 'on' : ''}" data-g="${esc(g.id)}">${esc(g.name)} <small>${counts[g.id] || 0}</small></button>`).join('')}
      <button class="chip add" id="addg">+ Grup</button>
    </div>
    <div id="people"></div>
    <button class="fab" id="new">+ Yeni çalışan</button>`;

  const people = document.getElementById('people');
  const draw = () => {
    const q = tr(state.search.trim());
    const rows = state.employees
      .filter((e) => state.filter === 'all' || e.groupId === state.filter)
      .filter((e) => !q || tr(`${e.adSoyad} ${e.meslek} ${e.telefon} ${e.tc}`).includes(q))
      .sort((a, b) => sortTr(a.adSoyad, b.adSoyad));
    people.innerHTML = rows.length
      ? `<div class="list">${rows
          .map((e) => {
            const sub = [e.meslek, state.filter === 'all' ? groupName(e.groupId) : ''].filter(Boolean).join(' · ');
            return `<a class="person" href="#/c/${esc(e.id)}">${avatar(e)}
              <div class="info"><div class="name">${esc(e.adSoyad)}</div><div class="sub">${esc(sub || e.telefon)}</div></div>
              ${e.telefon ? `<span class="call" data-tel="${esc(telHref(e.telefon))}" role="button" aria-label="Ara">📞</span>` : ''}
            </a>`;
          })
          .join('')}</div>`
      : `<div class="empty">${state.employees.length ? 'Sonuç bulunamadı.' : 'Henüz çalışan yok.<br>“+ Yeni çalışan” ile ilk kaydı ekleyin.'}</div>`;
  };
  draw();

  document.getElementById('q').oninput = (ev) => {
    state.search = ev.target.value;
    draw();
  };
  people.onclick = (ev) => {
    const c = ev.target.closest('.call');
    if (c) {
      ev.preventDefault();
      location.href = c.dataset.tel;
    }
  };
  app.querySelector('.chips').onclick = (ev) => {
    const chip = ev.target.closest('.chip[data-g]');
    if (!chip) return;
    state.filter = chip.dataset.g;
    renderList();
  };
  document.getElementById('addg').onclick = async () => {
    const g = await createGroup();
    if (g) {
      state.filter = g.id;
      renderList();
    }
  };
  document.getElementById('new').onclick = () => (location.hash = '#/yeni');
  document.getElementById('menu').onclick = openMenu;
}

async function createGroup() {
  const name = (prompt('Yeni grup adı:') || '').trim();
  if (!name) return null;
  try {
    const g = await api('POST', '/groups', { name });
    state.groups.push(g);
    state.groups.sort((a, b) => sortTr(a.name, b.name));
    return g;
  } catch (e) {
    toast(e.message);
    return null;
  }
}

function openMenu() {
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet">
      <div class="who">${esc(state.me.email || state.me.name)}</div>
      <button class="btn ghost" data-a="groups">Grupları yönet</button>
      <a class="btn ghost" target="_blank" rel="noopener" href="https://drive.google.com/drive/folders/${esc(state.rootId)}">Drive klasörünü aç</a>
      <button class="btn ghost" data-a="refresh">Yenile</button>
      <button class="btn danger" data-a="logout">Çıkış yap</button>
    </div>`;
  bg.onclick = async (ev) => {
    const a = ev.target.closest('[data-a]')?.dataset.a;
    if (ev.target !== bg && !a && !ev.target.closest('a')) return;
    bg.remove();
    if (a === 'groups') location.hash = '#/gruplar';
    if (a === 'refresh') {
      await loadData().catch((e) => toast(e.message));
      route();
    }
    if (a === 'logout') {
      await api('POST', '/logout').catch(() => {});
      if (window.caches) await caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => {});
      location.href = '/';
    }
  };
  document.body.appendChild(bg);
}

// ---------- Detay ----------
async function renderDetail(id) {
  const sum = state.employees.find((e) => e.id === id);
  app.innerHTML = `<div class="bar"><button data-back aria-label="Geri"><span class="icon">‹</span></button><h1>${esc(sum?.adSoyad || 'Çalışan')}</h1></div><div class="spinner"></div>`;
  app.querySelector('[data-back]').onclick = () => (location.hash = '#/');
  let e;
  try {
    e = await api('GET', '/employees/' + id);
  } catch (err) {
    toast(err.message);
    return;
  }
  if (location.hash !== '#/c/' + id) return;

  const kv = (k, v, raw) => (v ? `<div class="kv"><span>${k}</span><span>${raw ? v : esc(v)}</span></div>` : '');
  const tels = (arr) => (arr || []).map((t) => `<div class="line"><a href="${esc(telHref(t))}">${esc(t)}</a></div>`).join('');
  const kt = e.kayitliTelefonlar || {};
  const telGroup = (title, arr) => (arr?.length ? `<h3>${title}</h3>${tels(arr)}` : '');
  const kimlik = kv('TC Kimlik No', e.tc) + kv('Doğum Tarihi', tarih(e.dogumTarihi)) + kv('Baba Adı', e.babaAdi) + kv('Anne Adı', e.anneAdi);
  const iletisim = kv('Telefon', e.telefon ? `<a href="${esc(telHref(e.telefon))}">${esc(e.telefon)}</a>` : '', true) + (e.adres ? `<div class="line">${esc(e.adres)}</div>` : '');
  const kayitli = telGroup('Kendisi üzerine kayıtlı', kt.kendisi) + telGroup('Anne üzerine kayıtlı', kt.anne) + telGroup('Baba üzerine kayıtlı', kt.baba);
  const wa = String(e.telefon || '').replace(/\D/g, '').replace(/^0/, '90');

  app.innerHTML = `
    <div class="bar"><button data-back aria-label="Geri"><span class="icon">‹</span></button><h1>${esc(e.adSoyad)}</h1><button id="edit">Düzenle</button></div>
    <div class="hero">${avatar(e)}<h2>${esc(e.adSoyad)}</h2>
      ${e.meslek ? `<div class="sub">${esc(e.meslek)}</div>` : ''}
      ${groupName(e.groupId) ? `<span class="badge">${esc(groupName(e.groupId))}</span>` : ''}
    </div>
    ${e.telefon ? `<div class="actions"><a class="btn small" href="${esc(telHref(e.telefon))}">📞 Ara</a><a class="btn small ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(wa)}">WhatsApp</a></div>` : ''}
    <div class="card"><h3>Kimlik Bilgileri</h3>${kimlik || '<div class="line none">Bilgi girilmemiş</div>'}</div>
    <div class="card"><h3>İletişim ve Adres</h3>${iletisim || '<div class="line none">Bilgi girilmemiş</div>'}</div>
    <div class="card"><h3>Daha Önce Çalıştığı Yerler</h3>${(e.oncekiIsler || []).map((x) => `<div class="line">${esc(x)}</div>`).join('') || '<div class="line none">Kayıt yok</div>'}</div>
    <div class="card">${kayitli || '<h3>Kayıtlı Telefon Numaraları</h3><div class="line none">Kayıt yok</div>'}</div>
    <div class="actions" style="margin-top:20px"><button class="btn danger" id="del">Çalışanı sil</button></div>`;

  app.querySelector('[data-back]').onclick = () => (location.hash = '#/');
  document.getElementById('edit').onclick = () => (location.hash = `#/c/${id}/duzenle`);
  const img = app.querySelector('.hero .avatar img');
  if (img) {
    img.onclick = () => {
      const v = document.createElement('div');
      v.className = 'viewer';
      v.innerHTML = `<img src="${esc(img.src)}" alt="">`;
      v.onclick = () => v.remove();
      document.body.appendChild(v);
    };
  }
  document.getElementById('del').onclick = async (ev) => {
    if (!confirm(`${e.adSoyad} silinsin mi?\n(Drive çöp kutusundan 30 gün içinde geri alınabilir.)`)) return;
    ev.target.disabled = true;
    try {
      await api('DELETE', '/employees/' + id);
      state.employees = state.employees.filter((x) => x.id !== id);
      toast('Silindi');
      location.hash = '#/';
    } catch (err) {
      ev.target.disabled = false;
      toast(err.message);
    }
  };
}

// ---------- Form (yeni / düzenle) ----------
async function renderForm(id) {
  let e = { groupId: state.filter !== 'all' ? state.filter : state.groups[0]?.id, oncekiIsler: [], kayitliTelefonlar: {} };
  const back = () => (location.hash = id ? '#/c/' + id : '#/');
  if (id) {
    app.innerHTML = `<div class="bar"><h1>Düzenle</h1></div><div class="spinner"></div>`;
    try {
      e = await api('GET', '/employees/' + id);
    } catch (err) {
      toast(err.message);
      return back();
    }
  }
  let photo; // undefined: değişmedi, null: silindi, string: yeni fotoğraf
  const kt = e.kayitliTelefonlar || {};
  const rowHtml = (v, tel) =>
    `<div class="row"><input ${tel ? 'type="tel" inputmode="tel" placeholder="05xx xxx xx xx"' : 'type="text" placeholder="İşyeri adı, görevi, süresi"'} value="${esc(v)}"><button type="button" data-rm aria-label="Satırı sil">×</button></div>`;
  const rows = (name, arr, tel) =>
    `<div data-rows="${name}" data-tel="${tel ? 1 : ''}">${(arr || []).map((v) => rowHtml(v, tel)).join('')}</div>
     <button type="button" class="linkbtn" data-add="${name}">+ Satır ekle</button>`;
  const field = (label, name, attrs = '') => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(e[name])}" ${attrs}></label>`;

  app.innerHTML = `
    <div class="bar"><button data-back aria-label="Vazgeç"><span class="icon">‹</span></button><h1>${id ? 'Düzenle' : 'Yeni Çalışan'}</h1></div>
    <form id="f" novalidate>
      <div class="photo-pick">
        <div id="ph">${avatar({ ...e, adSoyad: e.adSoyad || '📷' })}</div>
        <div class="links">
          <button type="button" class="linkbtn" id="pick">Fotoğraf seç / çek</button>
          <button type="button" class="linkbtn danger" id="rmph" ${e.photoId ? '' : 'hidden'}>Kaldır</button>
        </div>
        <input type="file" id="file" accept="image/*" hidden>
      </div>
      ${field('İsim Soyisim *', 'adSoyad', 'required autocomplete="off" autocapitalize="words"')}
      <label class="field"><span>Grup</span><select name="groupId">
        ${state.groups.map((g) => `<option value="${esc(g.id)}" ${g.id === e.groupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
        <option value="__new">+ Yeni grup…</option></select></label>
      ${field('TC Kimlik Numarası', 'tc', 'inputmode="numeric" maxlength="11" autocomplete="off"')}
      ${field('Telefon Numarası', 'telefon', 'type="tel" inputmode="tel" placeholder="05xx xxx xx xx" autocomplete="off"')}
      ${field('Meslek', 'meslek', 'autocomplete="off"')}
      ${field('Doğum Tarihi', 'dogumTarihi', 'type="date"')}
      ${field('Baba Adı', 'babaAdi', 'autocomplete="off" autocapitalize="words"')}
      ${field('Anne Adı', 'anneAdi', 'autocomplete="off" autocapitalize="words"')}
      <label class="field"><span>Adres Bilgisi</span><textarea name="adres">${esc(e.adres)}</textarea></label>
      <fieldset><legend>Daha Önce Çalıştığı Yerler</legend>${rows('oncekiIsler', e.oncekiIsler)}</fieldset>
      <fieldset><legend>Üzerine Kayıtlı Telefon Numaraları</legend>
        <h4>Kendisi</h4>${rows('kendisi', kt.kendisi, true)}
        <h4>Anne</h4>${rows('anne', kt.anne, true)}
        <h4>Baba</h4>${rows('baba', kt.baba, true)}
      </fieldset>
      <div class="savebar"><button class="btn block" id="save">Kaydet</button></div>
    </form>`;

  const f = document.getElementById('f');
  const ph = document.getElementById('ph');
  const rmph = document.getElementById('rmph');
  const file = document.getElementById('file');
  app.querySelector('[data-back]').onclick = back;

  document.getElementById('pick').onclick = () => file.click();
  ph.onclick = () => file.click();
  file.onchange = async () => {
    if (!file.files[0]) return;
    try {
      photo = await resizePhoto(file.files[0]);
      ph.innerHTML = avatar({}, photo);
      rmph.hidden = false;
    } catch (err) {
      toast(err.message || 'Fotoğraf okunamadı');
    }
    file.value = '';
  };
  rmph.onclick = () => {
    photo = e.photoId ? null : undefined;
    ph.innerHTML = avatar({ adSoyad: '📷' });
    rmph.hidden = true;
  };

  f.onclick = (ev) => {
    const add = ev.target.closest('[data-add]');
    if (add) {
      const box = f.querySelector(`[data-rows="${add.dataset.add}"]`);
      box.insertAdjacentHTML('beforeend', rowHtml('', !!box.dataset.tel));
      box.lastElementChild.querySelector('input').focus();
    }
    const rm = ev.target.closest('[data-rm]');
    if (rm) rm.parentElement.remove();
  };

  f.groupId.onchange = async () => {
    if (f.groupId.value !== '__new') return;
    const g = await createGroup();
    if (g) {
      f.groupId.lastElementChild.insertAdjacentHTML('beforebegin', `<option value="${esc(g.id)}">${esc(g.name)}</option>`);
      f.groupId.value = g.id;
    } else {
      f.groupId.value = e.groupId || state.groups[0]?.id;
    }
  };

  const collect = (name) => [...f.querySelectorAll(`[data-rows="${name}"] input`)].map((i) => i.value.trim()).filter(Boolean);

  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const body = {
      adSoyad: f.adSoyad.value.trim(),
      groupId: f.groupId.value,
      tc: f.tc.value.trim(),
      telefon: f.telefon.value.trim(),
      meslek: f.meslek.value.trim(),
      dogumTarihi: f.dogumTarihi.value,
      babaAdi: f.babaAdi.value.trim(),
      anneAdi: f.anneAdi.value.trim(),
      adres: f.adres.value.trim(),
      oncekiIsler: collect('oncekiIsler'),
      kayitliTelefonlar: { kendisi: collect('kendisi'), anne: collect('anne'), baba: collect('baba') },
    };
    if (photo !== undefined) body.photo = photo;
    if (!body.adSoyad) {
      toast('İsim soyisim zorunludur');
      return f.adSoyad.focus();
    }
    if (body.tc && !tcGecerli(body.tc)) {
      toast('TC kimlik numarası geçersiz');
      return f.tc.focus();
    }
    const btn = document.getElementById('save');
    btn.disabled = true;
    btn.textContent = 'Kaydediliyor…';
    try {
      const saved = id ? await api('PUT', '/employees/' + id, body) : await api('POST', '/employees', body);
      const sum = { id: saved.id, adSoyad: saved.adSoyad, groupId: saved.groupId, telefon: saved.telefon, meslek: saved.meslek, tc: saved.tc, photoId: saved.photoId, pv: saved.pv };
      state.employees = state.employees.filter((x) => x.id !== saved.id).concat(sum);
      toast('Kaydedildi');
      location.hash = '#/c/' + saved.id;
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Kaydet';
      toast(err.message);
    }
  };
}

// ---------- Gruplar ----------
function renderGroups() {
  const counts = {};
  for (const e of state.employees) counts[e.groupId] = (counts[e.groupId] || 0) + 1;
  app.innerHTML = `
    <div class="bar"><button data-back aria-label="Geri"><span class="icon">‹</span></button><h1>Gruplar</h1></div>
    <form class="addgroup" id="ag"><input name="name" placeholder="Yeni grup adı" maxlength="60" autocomplete="off"><button class="btn">Ekle</button></form>
    <div class="card">${state.groups
      .map(
        (g) => `<div class="group-row" data-id="${esc(g.id)}">
          <div class="gname">${esc(g.name)}<small>${counts[g.id] || 0} çalışan</small></div>
          <button class="btn small ghost" data-a="ren">Ad değiştir</button>
          <button class="btn small danger" data-a="del">Sil</button></div>`
      )
      .join('')}</div>`;
  app.querySelector('[data-back]').onclick = () => (location.hash = '#/');

  document.getElementById('ag').onsubmit = async (ev) => {
    ev.preventDefault();
    const name = ev.target.name.value.trim();
    if (!name) return;
    try {
      state.groups.push(await api('POST', '/groups', { name }));
      state.groups.sort((a, b) => sortTr(a.name, b.name));
      renderGroups();
    } catch (e) {
      toast(e.message);
    }
  };
  app.querySelector('.card').onclick = async (ev) => {
    const a = ev.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    const g = state.groups.find((x) => x.id === ev.target.closest('.group-row').dataset.id);
    try {
      if (a === 'ren') {
        const name = (prompt('Grup adı:', g.name) || '').trim();
        if (!name || name === g.name) return;
        g.name = (await api('PATCH', '/groups/' + g.id, { name })).name;
        state.groups.sort((x, y) => sortTr(x.name, y.name));
      } else {
        if (counts[g.id]) return toast('Grup boş değil. Önce çalışanları başka gruba taşıyın.');
        if (!confirm(`“${g.name}” grubu silinsin mi?`)) return;
        await api('DELETE', '/groups/' + g.id);
        state.groups = state.groups.filter((x) => x.id !== g.id);
        if (!state.groups.length) await loadData(); // varsayılan grup yeniden oluşturulur
      }
      renderGroups();
    } catch (e) {
      toast(e.message);
    }
  };
}

// ---------- Yönlendirme ----------
async function loadData() {
  const d = await api('GET', '/data');
  state.rootId = d.rootId;
  state.groups = d.groups.sort((a, b) => sortTr(a.name, b.name));
  state.employees = d.employees;
}

function route() {
  if (!state.me) return renderLogin();
  window.scrollTo(0, 0);
  const h = location.hash;
  let m;
  if (h === '#/yeni') return renderForm();
  if (h === '#/gruplar') return renderGroups();
  if ((m = /^#\/c\/([\w-]+)\/duzenle$/.exec(h))) return renderForm(m[1]);
  if ((m = /^#\/c\/([\w-]+)$/.exec(h))) return renderDetail(m[1]);
  renderList();
}

async function start() {
  try {
    state.me = await api('GET', '/me');
    await loadData();
  } catch (e) {
    if (state.me !== null || !/Oturum/.test(e.message)) {
      app.innerHTML = `<div class="center"><div><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">Tekrar dene</button></div></div>`;
    }
    return;
  }
  if (location.search) history.replaceState(null, '', '/' + location.hash);
  route();
}

window.addEventListener('hashchange', route);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();
