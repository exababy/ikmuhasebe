# Çalışan Kayıtları (İK)

İşe giren çalışanların bilgilerini ve fotoğraflarını telefondan kaydetmek için basit bir **mobil PWA** (Node.js).
**Bütün veriler sizin Google Drive hesabınızda saklanır**; sunucuda veritabanı yoktur.

## Özellikler

- Fotoğraf (kameradan çek ya da galeriden seç; telefonda otomatik küçültülür)
- İsim soyisim, TC kimlik no (doğrulamalı), telefon, meslek, doğum tarihi, baba adı, anne adı, adres
- Daha önce çalıştığı yerler: istediğiniz kadar satır
- Kendisi / anne / baba üzerine kayıtlı telefon numaraları: istediğiniz kadar satır
- Gruplar: çalışanları gruplara ayırma, grup ekleme / ad değiştirme / silme, gruba göre süzme
- İsim, meslek, telefon veya TC ile arama; tek dokunuşla arama ve WhatsApp
- Ana ekrana eklenebilir (PWA), açık/koyu tema

## Drive'daki klasör yapısı

```
İK Çalışan Kayıtları/          ← ana klasör (ilk girişte otomatik oluşur)
├── Genel/                     ← grup
│   └── Ayşe Yılmaz/           ← çalışan
│       ├── bilgi.json         ← tüm bilgiler
│       └── foto.jpg
└── Mutfak/
    └── ...
```

Silinen kayıtlar Drive çöp kutusuna gider (30 gün içinde geri alınabilir).

> Uygulama Drive'da yalnızca **kendi oluşturduğu** dosyalara erişebilir (`drive.file` izni).
> Diğer dosyalarınızı göremez. Bu yüzden Drive'da elle oluşturduğunuz klasörler uygulamada görünmez;
> grup ve çalışanları uygulamadan ekleyin.

## Kurulum

### 1) Google tarafı (bir kere yapılır)

1. <https://console.cloud.google.com> → yeni bir proje oluşturun.
2. **APIs & Services → Library** → **Google Drive API** → *Enable*.
3. **APIs & Services → OAuth consent screen** → *External* seçip uygulama adını ve e‑postanızı girin.
   Ardından **Publish app** ile "In production" durumuna alın
   (*Testing* durumunda kalırsa Google oturumu 7 günde bir düşürür).
4. **APIs & Services → Credentials → Create credentials → OAuth client ID** → tür: **Web application**.
   *Authorized redirect URIs* alanına şunu ekleyin: `ADRESİNİZ/auth/callback`
   (örn. `http://localhost:3000/auth/callback` veya `https://ik.ornek.com/auth/callback`).
5. Verilen **Client ID** ve **Client secret** değerlerini not alın.

### 2) Uygulama

```bash
npm install
cp .env.example .env     # içini doldurun
npm start
```

`.env` ayarları:

| Ayar | Açıklama |
| --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Yukarıda aldığınız değerler |
| `BASE_URL` | Uygulamanın adresi (sonunda `/` olmadan) |
| `SESSION_SECRET` | Uzun rastgele bir metin (oturum çerezini şifreler) |
| `PORT` | Varsayılan 3000 |
| `DRIVE_FOLDER_NAME` | Drive'daki ana klasörün adı |

### 3) Telefona kurma

Telefonda PWA olarak kurulabilmesi için uygulamanın **HTTPS** bir adreste yayınlanması gerekir
(Render, Railway, Fly.io, kendi sunucunuz + Caddy/Nginx vb.). Adresi tarayıcıda açın,
Google ile giriş yapın, sonra tarayıcı menüsünden **"Ana ekrana ekle"** deyin.

## Güvenlik notları

- Giriş Google hesabıyla yapılır; herkes yalnızca kendi Drive'ındaki kayıtları görür.
- Google yetki anahtarı, `SESSION_SECRET` ile şifrelenmiş (AES‑256‑GCM) bir `HttpOnly` çerezde durur; sunucuda saklanmaz.
- Kayıtlar kişisel veri (TC, adres vb.) içerir; Drive klasörünü kimlerle paylaştığınıza dikkat edin.

## Test

`npm test` sahte bir Google sunucusuna karşı uçtan uca tarayıcı testi çalıştırır (Playwright kurulu olmalıdır).
