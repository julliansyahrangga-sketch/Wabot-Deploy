# Deploy Wabot ke VPS Ubuntu 24.04

Panduan ini menyiapkan service Node.js yang berjalan tanpa terminal interaktif. Deployment belum dilakukan oleh panduan ini.

## 1. Siapkan Ubuntu dan Node.js 24

Masuk ke VPS dengan akun non-root yang akan menjalankan bot. Pasang pembaruan sistem, FFmpeg, dan alat dasar:

```bash
sudo apt update
sudo apt upgrade -y
sudo apt install -y ca-certificates curl ffmpeg rsync
```

Pasang Node.js 24 LTS dari paket NodeSource untuk Ubuntu/Debian, lalu pastikan versinya. Ubuntu 24.04 (Noble) tercantum didukung untuk paket Node.js 24 di [matriks NodeSource](https://github.com/nodesource/distributions#debian-and-ubuntu-based-distributions):

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node --version
npm --version
ffmpeg -version
```

`node --version` harus menunjukkan major `v24`. FFmpeg diperlukan untuk fitur media bot.

## 2. Pindahkan proyek dan data dengan aman

Buat direktori tetap, misalnya `/opt/wabot`, dan jalankan service dengan direktori itu sebagai working directory. Jangan menaruh proyek di `/tmp`, direktori sesi terminal, atau direktori yang dibersihkan otomatis.

Salin proyek ke VPS melalui media lokal/offline yang tepercaya. Jangan unggah kredensial ke layanan file publik. Untuk mempertahankan akun tertaut, sertakan `session/`, `sessions/`, dan `accounts.json` secara utuh; file-file ini berisi data sensitif WhatsApp. Salin juga file data aplikasi lain yang memang dibutuhkan, tetapi jangan menyalin `node_modules/`. Atur kepemilikan agar hanya akun service yang dapat membaca data tersebut:

```bash
sudo install -d -o "$USER" -g "$USER" -m 700 /opt/wabot
# Salin isi proyek dan data ke /opt/wabot melalui media offline.
chmod 700 /opt/wabot/session /opt/wabot/sessions 2>/dev/null || true
chmod 600 /opt/wabot/accounts.json /opt/wabot/web-users.json 2>/dev/null || true
```

Jika sesi tidak dipindahkan, akun lama harus dipasangkan ulang lewat dashboard. Jangan pernah menaruh file sesi atau `keys.json` di web root atau repository.

## 3. Pasang dependensi dan konfigurasi

Dari direktori proyek:

```bash
cd /opt/wabot
npm ci --omit=dev
cp .env.example .env
nano .env
```

Ganti `ADMIN_TOKEN` dengan nilai acak panjang minimal 32 karakter. Simpan `.env` dengan izin terbatas (`chmod 600 .env`). Atur `WEB_PORT` bila port 3030 tidak sesuai.

Secara default server hanya bind ke `127.0.0.1`, cocok untuk reverse proxy HTTPS di VPS. Konfigurasikan proxy seperti Nginx/Caddy di depan port tersebut, aktifkan TLS, dan batasi akses jaringan sesuai kebutuhan. Jika tanpa reverse proxy, set `WEB_HOST=0.0.0.0`, atur firewall VPS hanya membuka port yang diperlukan, dan tetap gunakan HTTPS dari proxy eksternal sebelum dashboard dipakai publik. Jangan gunakan HTTP publik untuk token login.

Cloudflare Tunnel tidak dijalankan otomatis. Untuk memakai tunnel yang dikelola terpisah, biarkan `CLOUDFLARE_TRY_TUNNEL=0` dan arahkan tunnel ke `http://127.0.0.1:${WEB_PORT}`. Opsi Quick Tunnel internal `CLOUDFLARE_TRY_TUNNEL=1` tersedia untuk penggunaan sementara, bukan pengganti service tunnel VPS yang dikelola sendiri.

## 4. Uji jalan manual

Setelah konfigurasi selesai, uji dari direktori proyek:

```bash
npm run start:server
```

Dashboard ada di `/`, panel admin di `/panel-k7v9q2m4x8`. Panel admin meminta `ADMIN_TOKEN`. Akun yang sudah tertaut dan memiliki `autostart` aktif akan dipulihkan otomatis. Akun baru dapat dibuat dari dashboard dan QR/pairing dipantau dari sana.

Hentikan uji manual dengan `Ctrl+C` sebelum memasang service systemd.

## 5. Jalankan otomatis dengan systemd

Buat akun Linux service khusus dan gunakan direktori proyek tetap. Jika proyek sudah dimiliki akun tersebut, lewati pengaturan kepemilikan:

```bash
sudo useradd --system --create-home --home-dir /opt/wabot --shell /usr/sbin/nologin wabot
sudo chown -R wabot:wabot /opt/wabot
sudo chmod 700 /opt/wabot/.env /opt/wabot/session /opt/wabot/sessions 2>/dev/null || true
```

Simpan unit berikut sebagai `/etc/systemd/system/wabot.service`:

```ini
[Unit]
Description=Wabot WhatsApp service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=wabot
Group=wabot
WorkingDirectory=/opt/wabot
ExecStart=/usr/bin/npm run start:server
Restart=always
RestartSec=5
TimeoutStopSec=30
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Pastikan `npm` berada di `/usr/bin/npm` dengan `command -v npm`; sesuaikan `ExecStart` jika berbeda. Aktifkan service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now wabot
sudo systemctl status wabot
sudo journalctl -u wabot -f
```

`WorkingDirectory` memastikan database akun dan semua sesi lokal tetap berada di `/opt/wabot` setiap restart. Jangan menjalankan instance bot kedua dengan direktori sesi yang sama.

## 6. Keamanan dan operasi

- Dashboard pengguna tetap memakai registrasi/login token dan setiap endpoint bot tetap memeriksa token pengguna.
- Endpoint admin memakai `ADMIN_TOKEN` terpisah; tanpa token atau bila nilainya kurang dari 32 karakter, endpoint admin tidak berfungsi.
- Batasi pembuatan akun publik melalui reverse proxy/firewall bila registrasi tidak ingin dibuka untuk umum.
- Cadangkan `accounts.json`, `web-users.json`, `session/`, dan `sessions/` ke media privat terenkripsi yang Anda kendalikan. Jangan masukkan data itu ke Git atau layanan publik.
- Periksa log dengan `journalctl -u wabot`. Jangan menyalin isi file kredensial atau token ke tiket/log publik.
