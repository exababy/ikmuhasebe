'use strict';
// Uçtan uca test: sahte Google ile gerçek sunucu + tarayıcı. Çalıştırma: npm test
const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');
const { chromium, devices } = require('playwright');
const mock = require('./mock-google');

const SHOTS = process.env.SHOTS_DIR;
const APP = 'http://localhost:3911';
const G = 'http://localhost:3912';

(async () => {
  const { server: gsrv, files } = await mock.start(3912);
  const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: '3911', BASE_URL: APP, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'sec', SESSION_SECRET: 'test-secret',
      GOOGLE_API_BASE: G, GOOGLE_TOKEN_URL: G + '/token', GOOGLE_AUTH_URL: G + '/auth' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((ok) => srv.stdout.once('data', ok));
  const browser = await chromium.launch();
  let failed = false;
  try {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'tr-TR' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { throw e; });
    const shot = (n) => SHOTS && page.screenshot({ path: path.join(SHOTS, n + '.png') });

    // API giriş olmadan kapalı
    assert.strictEqual((await ctx.request.get(APP + '/api/data')).status(), 401);

    await page.goto(APP);
    await page.getByText('Google ile giriş yap').click();
    await page.getByText('Henüz çalışan yok').waitFor();
    await shot('1-bos');

    // CSRF başlığı olmayan değişiklik reddedilir
    assert.strictEqual((await ctx.request.post(APP + '/api/groups', { data: { name: 'x' } })).status(), 403);

    // Grup ekle
    page.once('dialog', (d) => d.accept('Mutfak'));
    await page.locator('#addg').click();
    await page.locator('.chip.on', { hasText: 'Mutfak' }).waitFor();

    // Yeni çalışan
    await page.locator('#new').click();
    await page.locator('#file').setInputFiles(path.join(__dirname, '..', 'public', 'icons', 'icon-512.png'));
    await page.locator('#ph img').waitFor();
    await page.fill('[name=adSoyad]', 'Ayşe Yılmaz');
    await page.fill('[name=tc]', '12345678901');
    await page.fill('[name=telefon]', '0532 111 22 33');
    await page.fill('[name=meslek]', 'Aşçı');
    await page.fill('[name=dogumTarihi]', '1990-05-17');
    await page.fill('[name=babaAdi]', 'Mehmet');
    await page.fill('[name=anneAdi]', 'Fatma');
    await page.fill('[name=adres]', 'Çiçek Sk. No:5\nKadıköy / İstanbul');
    for (const t of ['Lezzet Lokantası - 2 yıl', 'Öz Kebap - 3 yıl']) {
      await page.locator('[data-add=oncekiIsler]').click();
      await page.locator('[data-rows=oncekiIsler] input').last().fill(t);
    }
    await page.locator('[data-add=kendisi]').click();
    await page.locator('[data-rows=kendisi] input').last().fill('0532 111 22 33');
    await page.locator('[data-add=anne]').click();
    await page.locator('[data-rows=anne] input').last().fill('0533 444 55 66');
    await shot('2-form');
    await page.locator('#save').click();
    await page.getByText('TC kimlik numarası geçersiz').waitFor(); // sağlama basamağı hatalı
    await page.fill('[name=tc]', '10000000146');
    await page.locator('#save').click();

    await page.locator('.hero h2', { hasText: 'Ayşe Yılmaz' }).waitFor();
    await page.getByText('Öz Kebap - 3 yıl').waitFor();
    await page.getByText('0533 444 55 66').waitFor();
    await page.waitForFunction(() => document.querySelector('.hero img')?.naturalWidth > 0);
    await shot('3-detay');

    // Drive yapısı: ana klasör / grup / çalışan / bilgi.json + foto.jpg
    const all = [...files.values()];
    const emp = all.find((f) => f.appProperties.ik === 'employee');
    const grp = all.find((f) => f.name === 'Mutfak');
    const root = all.find((f) => f.appProperties.ik === 'root');
    assert.deepStrictEqual(emp.parents, [grp.id]);
    assert.deepStrictEqual(grp.parents, [root.id]);
    assert.strictEqual(emp.name, 'Ayşe Yılmaz');
    const inside = all.filter((f) => f.parents[0] === emp.id).map((f) => f.name).sort();
    assert.deepStrictEqual(inside, ['bilgi.json', 'foto.jpg']);
    const info = JSON.parse(files.get(emp.appProperties.infoId).content.toString('utf8'));
    assert.strictEqual(info.adres, 'Çiçek Sk. No:5\nKadıköy / İstanbul');
    assert.deepStrictEqual(info.kayitliTelefonlar, { kendisi: ['0532 111 22 33'], anne: ['0533 444 55 66'], baba: [] });
    const jpg = files.get(emp.appProperties.photoId).content;
    assert.ok(jpg[0] === 0xff && jpg[1] === 0xd8 && jpg.length > 1000, 'foto JPEG olmalı');

    // Düzenle: grubu değiştir, fotoğrafı kaldır, satır sil
    await page.locator('#edit').click();
    await page.locator('[name=adSoyad]').waitFor();
    assert.strictEqual(await page.inputValue('[name=babaAdi]'), 'Mehmet');
    await page.selectOption('[name=groupId]', { label: 'Genel' });
    await page.locator('#rmph').click();
    await page.locator('[data-rows=oncekiIsler] [data-rm]').first().click();
    await page.fill('[name=meslek]', 'Şef');
    await page.locator('#save').click();
    await page.locator('.badge', { hasText: 'Genel' }).waitFor();
    const genel = [...files.values()].find((f) => f.name === 'Genel');
    assert.deepStrictEqual(emp.parents, [genel.id]);
    assert.strictEqual(emp.appProperties.photoId, undefined);
    assert.strictEqual(JSON.parse(files.get(emp.appProperties.infoId).content).oncekiIsler.length, 1);

    // Liste + arama, sayfa yenilenince oturum sürer
    await page.goto(APP);
    await page.locator('.person', { hasText: 'Ayşe Yılmaz' }).waitFor();
    await page.fill('#q', 'şef');
    assert.strictEqual(await page.locator('.person').count(), 1);
    await shot('4-liste');
    await page.fill('#q', 'yok böyle biri');
    await page.getByText('Sonuç bulunamadı').waitFor();
    await page.fill('#q', '');

    // Gruplar: dolu grup silinemez, boş grup silinir
    await page.goto(APP + '/#/gruplar');
    await page.locator('.group-row', { hasText: 'Genel' }).locator('[data-a=del]').click();
    await page.getByText('Grup boş değil').waitFor();
    assert.strictEqual((await ctx.request.delete(APP + '/api/groups/' + genel.id, { headers: { 'X-Requested-With': 'ik' } })).status(), 409);
    page.once('dialog', (d) => d.accept());
    await page.locator('.group-row', { hasText: 'Mutfak' }).locator('[data-a=del]').click();
    await page.locator('.group-row', { hasText: 'Mutfak' }).waitFor({ state: 'detached' });
    await shot('5-gruplar');

    // Çalışan sil
    await page.goto(APP + '/#/c/' + emp.id);
    page.once('dialog', (d) => d.accept());
    await page.locator('#del').click();
    await page.getByText('Henüz çalışan yok').waitFor();
    assert.strictEqual(emp.trashed, true);

    // Çıkış
    await page.locator('#menu').click();
    await page.getByText('Çıkış yap').click();
    await page.getByText('Google ile giriş yap').waitFor();
    assert.strictEqual((await ctx.request.get(APP + '/api/data')).status(), 401);

    console.log('TÜM TESTLER GEÇTİ');
  } catch (e) {
    failed = true;
    console.error(e);
  } finally {
    await browser.close();
    srv.kill();
    gsrv.close();
    process.exit(failed ? 1 : 0);
  }
})();
