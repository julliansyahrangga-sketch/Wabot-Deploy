import { FEATURES } from './features.js'
const SECTIONS = {
MAIN: `
.jadibot - jadikan nomormu bot sendiri
.statistik - lihat statistik bot
.ping - cek kecepatan respon bot
.runtime - lama bot sudah aktif
.listban - daftar user yang dibanned
.listblock - daftar nomor yang diblokir
.listgroup - daftar grup tempat bot berada
.cekprem - cek status premium kamu
.listprem - daftar user premium
.owner - kontak pemilik bot
.askgpt <pertanyaan> - chat Codex`,
CONVERT: `
.saudio - video jadi stiker + audionya dikirim terpisah
.sticker - foto/video jadi stiker
.stickerwm - stiker dengan watermark sendiri
.smeme - stiker meme (teks atas & bawah)
.smemeatas - stiker meme, teks di atas saja
.smemebawah - stiker meme, teks di bawah saja
.toimg - stiker jadi gambar
.tomp4 - stiker animasi jadi video
.tomp3 - video jadi audio MP3
.tovn - audio jadi voice note
.brat - membuat stiker teks normal
.brat2 - stiker teks brat versi 2
.bratgif - membuat stiker teks yang muncul berurutan
.bratgif2 - stiker teks berurutan versi 2
.toviewonce - ubah media jadi sekali lihat
.fotolive - foto jadi live photo
.catatanvideo - video jadi catatan video bulat`,
CANVAS: `
.fakech - buat postingan saluran tiruan
.fakegc - buat tampilan grup tiruan
.bikinqris - buat gambar QRIS
.bikinstokakun - buat gambar stok akun
.bikintesti - buat gambar testimoni
.setupgaming - buat gambar setup gaming
.fakedana - buat tampilan DANA tiruan
.fakelobbyff - buat tampilan lobi FF tiruan
.qcwa - buat gambar chat WhatsApp
.jarvismeme - meme Jarvis
.fakecallandro - tampilan telepon Android tiruan
.fakecallios - tampilan telepon iPhone tiruan
.meledak - efek ledakan di foto
.iqcv2 - gambar chat iPhone versi 2
.fakekompas - berita Kompas tiruan
.iqc - gambar chat iPhone
.qc - stiker kutipan chat
.nulis - tulisan tangan di buku
.4cut - kolase 4 foto
.fwindow - efek jendela di foto
.quote - gambar kutipan`,
'AI/EDIT': `
.remini - pertajam & perjelas foto
.wink - perjelas foto versi lain
.facedetect - deteksi wajah di foto
.removebg - hapus background foto
.aiedit - edit foto pakai AI
.notrack - hapus metadata media
.suno - buat lagu dengan AI`,
TOOLS: `
.tourl - ubah media jadi link
.cuaca - cek cuaca suatu kota
.jadwalsholat - jadwal sholat kotamu
.qrcode - ubah teks jadi QR
.stickertiktok - cari stiker dari TikTok
.ssweb - screenshot sebuah website
.cekgempa - info gempa terbaru
.shortsfl - pendekkan link
.follch - ikuti saluran WhatsApp
.follch status - cek status ikuti saluran
.cekplat - cek info plat nomor
.cekkartuaxis - cek kartu Axis
.cekkartutri - cek kartu Tri
.cekff - cek ID Free Fire
.chinfo - info saluran WhatsApp
.ceksekolah - cari data sekolah
.viuprem - akun Viu premium
.cekban - cek nomor WA kena banned
.amfinder - fitur pencarian akun
.nglspam - kirim pesan ke NGL
.amsend - kirim kode verifikasi
.amverif - verifikasi kode
.cekml - cek akun Mobile Legends
.getsw - ambil status WhatsApp
.swhd - ambil status WhatsApp kualitas HD`,
SEARCH: `
.wikipedia - cari artikel Wikipedia
.pinterest - cari 5 gambar dari Pinterest
.lyrics - cari lirik lagu
.igstalk - lihat profil Instagram
.tiktokstalk - lihat profil TikTok`,
DOWNLOADER: `
.xdown - unduh video dari X/Twitter
.terabox - unduh file Terabox
.aio - unduh dari banyak platform
.aiov2 - unduh banyak platform versi 2
.spoplay - putar lagu Spotify
.ytplay - cari & kirim lagu YouTube
.instagram - unduh dari Instagram
.facebook - unduh dari Facebook
.spotify - unduh lagu Spotify
.tiktok - unduh video TikTok tanpa watermark
.ttmp3 - unduh audio TikTok
.ytmp4 - unduh video YouTube
.ytmp3 - unduh audio YouTube`,
GAME: `
.3games - 3 game dalam satu
.memory - game mengingat
.2048 - game angka 2048
.brick - game pecah balok
.snake - game ular
.space - game pesawat luar angkasa
.chess - main catur
.tod - main Truth or Dare
.kerangajaib - tanya kerang ajaib
.kuis - kuis pengetahuan
.asahotak - asah otak dengan teka-teki
.caklontong - teka-teki lucu Cak Lontong
.family100 - tebak jawaban terbanyak
.siapakahaku - tebak tokoh
.susunkata - susun huruf jadi kata
.tebakgambar - tebak gambar
.tebakkalimat - tebak kalimat
.tebakkata - tebak kata
.tictactoe - main XO
.delttc - hapus sesi XO
.casino - taruhan koin
.delcasino - hapus sesi casino
.werewolf - game werewolf`,
ECONOMY: `
.transfer - kirim saldo ke user lain
.limit - cek sisa limit
.buylimit - beli limit pakai saldo
.buyglimit - beli limit game
.topbalance - peringkat saldo tertinggi`,
BAILEYS: `
.swgc - kirim status ke grup
.hidetag - tag semua member tanpa terlihat
.tagall - tag semua member
.totag - reply pesan lalu tag semua
.delete - hapus pesan bot
.upch - kirim pesan ke saluran
.votech - buat polling saluran
.reactch - beri reaksi ke saluran
.reactchv2 - beri reaksi saluran versi 2
.reactsticker - beri reaksi stiker
.getpp - ambil foto profil
.rvo - buka pesan sekali lihat`,
RESPON: `
.addrespon - tambah balasan otomatis
.delrespon - hapus balasan otomatis
.listrespon - daftar balasan otomatis
.getrespon - lihat isi balasan`,
RPG: `
.rpg help - bantuan RPG
.rpg daftar - daftar jadi pemain
.rpg profil - lihat profil RPG
.rpg daily - ambil hadiah harian
.rpg petualang - pergi berpetualang
.rpg tas - lihat isi tas
.rpg toko - belanja item
.rpg top - peringkat pemain`,
GROUP: `
.mulaiabsen - mulai absen grup
.absen - isi absen
.cekabsen - lihat daftar absen
.deleteabsen - hapus absen
.antikudeta - cegah admin dikudeta
.afk - tandai sedang tidak aktif
.kick - keluarkan member
.promote - jadikan admin
.demote - cabut admin
.welcome - aktifkan pesan sambutan
.setwelcome - atur pesan sambutan
.setleave - atur pesan keluar
.setnamegc - ganti nama grup
.setdesc - ganti deskripsi grup
.linkgrup - ambil link grup
.revoke - reset link grup
.group - buka/tutup grup
.antilink - hapus pesan berisi link
.antitagsw - cegah tag status
.mute - bisukan bot di grup
.unmute - aktifkan bot di grup
.setwarn - atur batas peringatan
.warn - beri peringatan
.cekwarn - cek peringatan
.delwarn - hapus satu peringatan
.resetwarn - reset peringatan
.listwarn - daftar peringatan
.mychat - jumlah chatmu
.topchat - member paling aktif
.totalchat - total chat grup
.jamramai - jam grup paling ramai
.sider - daftar member pasif
.kicksider - keluarkan member pasif
.resetchat - reset hitungan chat`,
'FITUR KHUSUS': `
.askgpt - tanya Codex secara manual
.askgptauto - aktifkan/nonaktifkan balasan GPT otomatis
.berryedit - ubah metadata stiker khusus
.beriizinkhusus - atur izin pengguna fitur khusus`,
OWNER: `
.spamchat on <teks> / off / status - kirim pesan 0.2 detik sekali, hapus otomatis
.ban - banned user
.unban - buka banned user
.block - blokir nomor
.unblock - buka blokir nomor
.addprem - tambah premium
.delprem - hapus premium
.resetlimit - reset limit
.resetbalance - reset saldo
.addlimit - tambah limit
.addglimit - tambah limit game
.addbalance - tambah saldo
.dellimit - kurangi limit
.delglimit - kurangi limit game
.delbalance - kurangi saldo
.setlimit - tetapkan limit pengguna
.unlimit - limit tanpa batas
.setrole @user admin/guest - atur role`,
}

const ACTIVE = new Set([...Object.keys(FEATURES), 'saudio', 'brat', 'bratgif', 'pinterest', 'ai', 'ping', 'runtime', 'owner', 'askgpt'])
const cmdOf = (l) => l.slice(1).split(' ')[0].toLowerCase()
export const isCommandAvailable = (command) => ACTIVE.has(String(command).replace(/^\./, '').trim().split(/\s+/, 1)[0].toLowerCase())
const lines = (t) => t.trim().split('\n')

export const ALL_CMDS = new Set()
for (const t of Object.values(SECTIONS)) for (const l of lines(t)) ALL_CMDS.add(cmdOf(l))

const pad = (n) => String(n).padStart(2, '0')

export function buildMenu(name = 'User') {
  const d = new Date()
  const h = d.getHours()
  const greet = h < 11 ? 'Pagi' : h < 15 ? 'Siang' : h < 18 ? 'Sore' : 'Malam'
  const date = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
  let out = `Selamat ${greet}\n\n*User:* ${name}\n*Status:* Free\n*Date:* ${date}\n*Server:* Termux\n\n✅ berarti fitur tersedia, ❌ berarti fitur belum tersedia.\n`
  for (const [title, t] of Object.entries(SECTIONS)) {
    out += `\n*${title}*\n`
    for (const l of [...lines(t)].sort((x, y) => x.localeCompare(y))) out += l + (isCommandAvailable(cmdOf(l)) ? ' ✅' : ' ❌') + '\n'
  }
  return out + '\n_Made by RanggaCryzHack_'
}
