import { downloadContentFromMessage, jidNormalizedUser } from '@whiskeysockets/baileys'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { proto } = require('@whiskeysockets/baileys')
const { attachAudio, installStickerAudioPatch } = require('./sound-sticker-engine/src/sticker-audio-patch.js')
const { getIncomingStickerAudio } = require('./sound-sticker-engine/src/whatsapp/inspect.js')
const { sendEditedSoundSticker } = require('./sound-sticker-engine/src/whatsapp/send.js')

const run = promisify(execFile)
const FONT = '/system/fonts/Roboto-Regular.ttf'
const FONT_B = fs.existsSync('/system/fonts/Roboto-Bold.ttf') ? '/system/fonts/Roboto-Bold.ttf' : FONT
const PACK = 'Made by RanggaCryzHack'

// ================= DATABASE SEDERHANA (db.json) =================
let db = {
  owners: [], roles: {}, banned: [], prem: {}, users: {}, rpg: {}, warns: {}, warnMax: {}, muted: {},
  welcome: {}, antilink: {}, responses: {}, chat: {}, hours: {}, afk: {}, absen: {}, followed: [],
}
try { db = { ...db, ...JSON.parse(fs.readFileSync('db.json', 'utf8')) } } catch {}
let saveT = null
const save = () => {
  clearTimeout(saveT)
  saveT = setTimeout(() => { try { fs.writeFileSync('db.json', JSON.stringify(db)) } catch {} }, 1500)
}
const user = (n) => (db.users[n] ||= { balance: 100, limit: 20, glimit: 10 })

// ================= HELPER =================
const num = (j) => String(j || '').split('@')[0].split(':')[0]
const rnd = (a) => a[Math.floor(Math.random() * a.length)]
const fmt = (n) => Number(n).toLocaleString('id-ID')
const tmp = (ext) => path.join(os.tmpdir(), `bot_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`)
const rm = (...f) => f.forEach((x) => { try { fs.rmSync(x, { recursive: true, force: true }) } catch {} })
const ff = (args) => run('ffmpeg', ['-y', '-loglevel', 'error', ...args], { maxBuffer: 1 << 26 })
const jget = async (u, o) => (await fetch(u, o)).json()
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'

function wrap(text, max = 13) {
  const lines = []
  let line = ''
  for (const w of String(text).split(/\s+/)) {
    if ((line + ' ' + w).trim().length > max && line) { lines.push(line); line = w } else line = (line + ' ' + w).trim()
  }
  if (line) lines.push(line)
  return lines.join('\n')
}

async function streamToBuffer(s) {
  const chunks = []
  for await (const c of s) chunks.push(c)
  return Buffer.concat(chunks)
}

const unwrap = (msg) => {
  let x = msg
  while (x) {
    const n = x.ephemeralMessage?.message || x.viewOnceMessage?.message || x.viewOnceMessageV2?.message ||
      x.viewOnceMessageV2Extension?.message || x.documentWithCaptionMessage?.message
    if (!n) break
    x = n
  }
  return x
}

const MEDIA = ['imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage', 'documentMessage']
const EXT = { imageMessage: 'jpg', videoMessage: 'mp4', stickerMessage: 'webp', audioMessage: 'ogg', documentMessage: 'bin' }

function findMedia(m, allow = MEDIA) {
  const msg = unwrap(m?.message) || {}

  // 1. Periksa media yang dikirim bersama perintah
  for (const k of allow) {
    if (msg[k]) return { type: k, node: msg[k] }
  }

  // 2. Cari contextInfo sampai ke struktur pesan terdalam
  const contexts = []
  const seen = new WeakSet()

  function scan(obj) {
    if (!obj || typeof obj !== 'object' || seen.has(obj)) return
    seen.add(obj)

    if (obj.contextInfo) contexts.push(obj.contextInfo)

    for (const value of Object.values(obj)) {
      if (value && typeof value === 'object') scan(value)
    }
  }

  scan(msg)

  // 3. Ambil media dari pesan yang di-reply
  for (const ci of contexts) {
    const quoted = unwrap(ci?.quotedMessage) || {}
    for (const k of allow) {
      if (quoted[k]) return { type: k, node: quoted[k] }
    }
  }

  return null
}
const download = async (f) => streamToBuffer(await downloadContentFromMessage(f.node, f.type.replace('Message', '')))

async function media(c, allow, hint) {
  const f = findMedia(c.m, allow)
  if (!f) { await c.reply(hint); return null }
  return { f, buf: await download(f) }
}

async function convert(buf, inExt, outExt, args, pre = []) {
  const i = tmp(inExt), o = tmp(outExt)
  fs.writeFileSync(i, buf)
  try { await ff([...pre, '-i', i, ...args, o]); return fs.readFileSync(o) } finally { rm(i, o) }
}

// ---------- gambar teks (dipakai brat, quote, nulis, qc) ----------
async function textImage(w, h, bg, items, pre = '', post = '') {
  const files = [], out = tmp('png')
  try {
    const vf = [pre].filter(Boolean).concat(items.map((it) => {
      const tf = tmp('txt')
      files.push(tf)
      fs.writeFileSync(tf, it.text)
      return `drawtext=fontfile=${it.bold ? FONT_B : FONT}:textfile=${tf}:expansion=none:fontsize=${it.size}:fontcolor=${it.color || 'black'}:x=${it.x}:y=${it.y}:line_spacing=${it.ls ?? 10}`
    })).concat(post ? [post] : []).join(',')
    await ff(['-f', 'lavfi', '-i', `color=${bg}:s=${w}x${h}`, '-vf', vf, '-frames:v', '1', out])
    return fs.readFileSync(out)
  } finally { rm(out, ...files) }
}

const SCALE = 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0'
const pngToWebp = (png) => convert(png, 'png', 'webp', ['-c:v', 'libwebp', '-q:v', '70'])
const bratPng = (t, bg) => textImage(512, 512, bg, [{ text: wrap(t.toLowerCase(), 13), size: 72, x: 30, y: 30, ls: 12 }], '', 'gblur=sigma=2')

async function bratGifBuf(text, bg) {
  const words = text.split(/\s+/).slice(0, 12), dir = tmp('d'), o = tmp('webp')
  fs.mkdirSync(dir)
  try {
    for (let i = 1; i <= words.length; i++)
      fs.writeFileSync(path.join(dir, `f${String(i).padStart(2, '0')}.png`), await bratPng(words.slice(0, i).join(' '), bg))
    await ff(['-framerate', '2', '-start_number', '1', '-i', path.join(dir, 'f%02d.png'), '-vf', 'tpad=stop_mode=clone:stop_duration=1.5',
      '-loop', '0', '-c:v', 'libwebp', '-lossless', '0', '-q:v', '50', o])
    return fs.readFileSync(o)
  } finally { rm(dir, o) }
}

const toStickerBuf = (f, buf) => f.type === 'videoMessage'
  ? convert(buf, 'mp4', 'webp', ['-t', '6', '-an', '-vf', 'fps=15,' + SCALE, '-loop', '0', '-c:v', 'libwebp', '-q:v', '30'])
  : convert(buf, EXT[f.type], 'webp', ['-vf', SCALE, '-c:v', 'libwebp', '-q:v', '70'])

async function exif(webp, pack, author) {
  try {
    const mod = await import('node-webpmux')
    const wm = mod.default || mod
    const json = { 'sticker-pack-id': 'rangga-' + Date.now(), 'sticker-pack-name': pack, 'sticker-pack-publisher': author, emojis: ['😀'] }
    const head = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00])
    const jb = Buffer.from(JSON.stringify(json), 'utf8')
    const ex = Buffer.concat([head, jb])
    ex.writeUIntLE(jb.length, 14, 4)
    const img = new wm.Image()
    await img.load(webp)
    img.exif = ex
    return await img.save(null)
  } catch { return webp }
}

// ---------- Codex CLI ----------
async function codex(prompt, imageBuffer = null, mimeType = 'image/jpeg') {
  const args = [
    'exec', '--ephemeral',
    '--sandbox', 'read-only',
    '--skip-git-repo-check',
    '-C', process.cwd()
  ]

  let imagePath = null
  if (imageBuffer) {
    const mime = String(mimeType).split(';')[0].toLowerCase()
    const ext = ({
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif'
    })[mime] || '.jpg'

    imagePath = path.join(os.tmpdir(),
      `wabot-codex-${process.pid}-${Date.now()}${ext}`)
    await fs.promises.writeFile(imagePath, imageBuffer)
    args.push('--image', imagePath)
  }

  args.push('-')

  try {
    return await new Promise((resolve, reject) => {
      const child = spawn('codex', args, {
        cwd: process.cwd(),
        env: process.env,
        stdio: ['pipe', 'pipe', 'pipe']
      })

      let stdout = ''
      let stderr = ''
      let settled = false

      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        child.kill('SIGKILL')
        reject(new Error('Codex melewati batas waktu 90 detik.'))
      }, 90000)

      child.stdout.on('data', d => { stdout += d.toString() })
      child.stderr.on('data', d => { stderr += d.toString() })

      child.on('error', err => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(new Error('Gagal menjalankan Codex CLI: ' + err.message))
      })

      child.on('close', code => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (code === 0 && stdout.trim()) resolve(stdout.trim())
        else reject(new Error(
          (stderr || stdout || `Codex keluar dengan kode ${code}`).trim()
        ))
      })

      child.stdin.end(prompt + '\n')
    })
  } finally {
    if (imagePath) {
      try { await fs.promises.unlink(imagePath) } catch {}
    }
  }
}

function parseCodexJson(raw) {
  const clean = String(raw).replace(/```(?:json)?/gi, '').trim()
  const match = clean.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('Codex tidak mengembalikan JSON valid.')
  return JSON.parse(match[0])
}

async function codexJson(prompt) {
  return parseCodexJson(await codex(prompt))
}

// ---------- cari gambar (Google, cadangan Bing) ----------
export async function imageSearch(q) {
  const urls = []
  const add = (u) => { u = u.replace(/&amp;/g, '&').replace(/\\u0026/g, '&').replace(/\\u003d/g, '='); if (!urls.includes(u)) urls.push(u) }
  try {
    const h = await (await fetch(`https://www.google.com/search?q=${encodeURIComponent(q)}&tbm=isch&hl=id`, { headers: { 'user-agent': UA, 'accept-language': 'id-ID,id;q=0.9' } })).text()
    for (const mt of h.matchAll(/\["(https?:\/\/(?!encrypted-tbn|www\.google|[a-z0-9.]*gstatic)[^"\\]+?\.(?:jpe?g|png|webp)[^"\\]*)",\d+,\d+\]/gi)) add(mt[1])
    for (const mt of h.matchAll(/https:\/\/encrypted-tbn0\.gstatic\.com\/images\?q=tbn:[A-Za-z0-9_-]+/g)) add(mt[0])
  } catch {}
  if (urls.length < 6) {
    try {
      const h = await (await fetch(`https://www.bing.com/images/async?q=${encodeURIComponent(q)}&first=0&count=30&mmasync=1`, { headers: { 'user-agent': UA } })).text()
      for (const mt of h.matchAll(/murl&quot;:&quot;(.*?)&quot;/g)) add(mt[1])
    } catch {}
  }
  return urls
}

// ---------- yt-dlp ----------
async function ytdlp(query, kind) {
  const id = `bot_${Date.now()}_${Math.random().toString(36).slice(2)}`
  const tpl = path.join(os.tmpdir(), id + '.%(ext)s')
  const args = kind === 'audio'
    ? ['-x', '--audio-format', 'mp3', '--no-playlist', '--max-filesize', '80M', '-o', tpl, query]
    : ['-f', 'b[height<=720]/b', '--no-playlist', '--max-filesize', '80M', '--merge-output-format', 'mp4', '-o', tpl, query]
  try { await run('yt-dlp', args, { maxBuffer: 1 << 26, timeout: 5 * 60 * 1000 }) } catch (e) {
    if (e.code === 'ENOENT') throw new Error('yt-dlp belum terpasang. Jalankan: pip install -U yt-dlp')
    throw new Error('Gagal mengunduh: ' + String(e.stderr || e.message).split('\n').filter(Boolean).pop())
  }
  const f = fs.readdirSync(os.tmpdir()).find((x) => x.startsWith(id))
  if (!f) throw new Error('File tidak ditemukan (mungkin lebih dari 80MB).')
  const p = path.join(os.tmpdir(), f)
  const b = fs.readFileSync(p)
  rm(p)
  return b
}


// ================= KONTEKS =================
export function makeCtx(sock, m, cmd = '', text = '', accountId = 'default') {
  const jid = m.key.remoteJid
  const me = jidNormalizedUser(sock.user?.id || '')
  const raw = [m.key.participant, m.key.participantAlt, m.key.participantPn].filter(Boolean).map(jidNormalizedUser)
  const sender = m.key.fromMe ? me : raw[0] || jidNormalizedUser(jid)
  const ids = m.key.fromMe ? [me, jidNormalizedUser(sock.user?.lid || me)] : raw.length ? raw : [jidNormalizedUser(jid)]
  const msg = unwrap(m.message) || {}
  const ci = Object.values(msg).map((v) => v?.contextInfo).find(Boolean) || {}
  const qm = unwrap(ci.quotedMessage)
  const c = {
    sock, m, jid, cmd, text, accountId: String(accountId || 'default'), args: text.split(/\s+/).filter(Boolean), me, sender, ids, ci,
    isGroup: jid.endsWith('@g.us'),
    pushName: m.pushName || 'User',
    mentioned: ci.mentionedJid || [],
    quotedSender: ci.participant || null,
    quotedText: qm?.conversation || qm?.extendedTextMessage?.text || '',
    isOwner: !!m.key.fromMe || db.owners.includes(num(sender)),
    isAdmin: db.roles[num(sender)] === 'admin',
  }
  c.reply = (t, mentions) => sock.sendMessage(jid, { text: t, ...(mentions ? { mentions } : {}) }, { quoted: m })
  c.send = (content) => sock.sendMessage(jid, content, { quoted: m })
  return c
}

const adminIn = (meta, ids) => !!meta.participants.find((p) =>
  [p.id, p.lid, p.phoneNumber, p.jid].some((x) => x && ids.includes(jidNormalizedUser(x))))?.admin

async function needGroup(c) {
  if (!c.isGroup) { await c.reply('Fitur ini hanya untuk grup.'); return null }
  return c.sock.groupMetadata(c.jid)
}
async function needAdmin(c) {
  const meta = await needGroup(c)
  if (!meta) return null
  if (!c.isOwner && !adminIn(meta, c.ids)) { await c.reply('Fitur ini khusus admin grup.'); return null }
  return meta
}
async function needOwner(c) {
  if (!c.isOwner) { await c.reply('Fitur ini khusus owner bot.'); return false }
  return true
}
function target(c) {
  const t = c.mentioned[0] || c.quotedSender
  if (t) return t
  const d = c.args.map((a) => a.replace(/\D/g, '')).find((a) => a.length >= 8 && a.length <= 15)
  return d ? d + '@s.whatsapp.net' : null
}
const amountOf = (c) => {
  const a = parseInt(c.args[c.args.length - 1])
  return Number.isFinite(a) && String(c.args[c.args.length - 1]).replace(/\D/g, '').length < 8 ? a : NaN
}

// ================= FITUR =================
const F = {}

// ================= TRUTH OR DARE =================
const todGames = new Map()
const todKey = (sock, jid) => `${jid}|${jidNormalizedUser(sock.user?.id || '')}`

const todTruth = [
  'Apa hal paling memalukan yang pernah kamu alami?',
  'Siapa teman yang paling sering membuatmu tertawa?',
  'Apa kebiasaan unik yang jarang diketahui orang?',
  'Apa ketakutan kecil yang belum pernah kamu ceritakan?',
  'Pernahkah kamu salah mengirim pesan? Ceritakan!',
  'Apa kenangan sekolah yang paling kamu ingat?',
  'Siapa orang yang paling kamu percaya?',
  'Apa kebohongan kecil yang pernah kamu katakan?',
  'Apa impian yang ingin kamu wujudkan?',
  'Apa hal paling konyol yang pernah kamu lakukan?',
  'Kalau bisa mengulang satu hari, hari apa yang kamu pilih?',
  'Apa kemampuan yang ingin sekali kamu kuasai?',
  'Apa makanan yang tidak akan pernah kamu bosan makan?',
  'Pernahkah kamu tertawa di situasi yang tidak tepat?',
  'Apa hal sederhana yang bisa membuat harimu menyenangkan?'
]

const todDare = [
  'Kirim satu emoji yang menggambarkan suasana hatimu sekarang.',
  'Buat pantun lucu dalam 30 detik.',
  'Ketik nama kamu menggunakan huruf terbalik.',
  'Ceritakan lelucon paling garing yang kamu tahu.',
  'Buat kalimat tanpa menggunakan huruf A.',
  'Kirim tiga emoji yang menggambarkan teman di grup.',
  'Tulis pujian untuk orang di sebelahmu.',
  'Buat slogan lucu untuk grup ini.',
  'Ketik satu kalimat menggunakan huruf kapital semua.',
  'Coba buat cerita pendek hanya dalam tiga kalimat.',
  'Sebutkan lima benda di sekitarmu dalam 10 detik.',
  'Buat nama superhero dari nama panggilanmu.',
  'Kirim GIF atau stiker paling lucu yang kamu punya.',
  'Buat teka-teki sederhana untuk anggota grup.',
  'Tulis pesan penyemangat untuk semua anggota grup.'
]

F.tod = async (c) => {
  if (!c.isGroup) return c.reply('Fitur TOD hanya bisa dimainkan di grup.')

  const meta = await c.sock.groupMetadata(c.jid).catch(() => null)
  if (!meta?.participants?.length) return c.reply('Gagal mengambil daftar anggota grup.')

  const botId = jidNormalizedUser(c.sock.user?.id || '')
  const candidates = meta.participants
    .map((p) => p.id || p.jid || p.phoneNumber)
    .filter(Boolean)
    .filter((id) => jidNormalizedUser(id) !== botId)

  if (!candidates.length) return c.reply('Tidak ada anggota lain untuk dipilih.')

  const chosen = candidates[Math.floor(Math.random() * candidates.length)]
  todGames.set(todKey(c.sock, c.jid), {
    player: jidNormalizedUser(chosen),
    expires: Date.now() + 5 * 60 * 1000
  })

  const mentions = meta.participants
    .map((p) => p.id || p.jid || p.phoneNumber)
    .filter(Boolean)

  const allTags = mentions.map((id) => `@${num(id)}`).join(' ')

  return c.reply(
    `🎮 *TRUTH OR DARE*\n\n${allTags}\n\n` +
    `🎯 Pemain terpilih: @${num(chosen)}\n` +
    `Balas *truth* atau *dare* dalam 5 menit!`,
    mentions
  )
}


// ---------- MAIN ----------
F.statistik = async (c) => {
  const t = Math.floor(process.uptime())
  const g = Object.keys(await c.sock.groupFetchAllParticipating().catch(() => ({}))).length
  return c.reply(`*STATISTIK BOT*\n\nAktif: ${Math.floor(t / 3600)} jam ${Math.floor((t % 3600) / 60)} menit\nGrup: ${g}\nPengguna terdaftar: ${Object.keys(db.users).length}\nRAM: ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB\nNode: ${process.version}`)
}
F.listban = (c) => c.reply(db.banned.length ? '*Daftar banned:*\n' + db.banned.map((n, i) => `${i + 1}. ${n}`).join('\n') : 'Belum ada user yang dibanned.')
F.listblock = async (c) => {
  const l = await c.sock.fetchBlocklist().catch(() => [])
  return c.reply(l.length ? '*Daftar blokir:*\n' + l.map((n, i) => `${i + 1}. ${num(n)}`).join('\n') : 'Tidak ada nomor yang diblokir.')
}
F.listgroup = async (c) => {
  const g = Object.values(await c.sock.groupFetchAllParticipating().catch(() => ({})))
  return c.reply(g.length ? `*Bot ada di ${g.length} grup:*\n` + g.map((x, i) => `${i + 1}. ${x.subject} (${x.participants.length})`).join('\n') : 'Bot belum ada di grup mana pun.')
}
const premLeft = (n) => { const e = db.prem[n]; return e && e > Date.now() ? Math.ceil((e - Date.now()) / 864e5) : 0 }
F.cekprem = (c) => { const d = premLeft(num(c.sender)); return c.reply(d ? `Status: Premium (sisa ${d} hari)` : 'Status: Free') }
F.listprem = (c) => {
  const l = Object.keys(db.prem).filter(premLeft)
  return c.reply(l.length ? '*Daftar premium:*\n' + l.map((n, i) => `${i + 1}. ${n} (${premLeft(n)} hari)`).join('\n') : 'Belum ada user premium.')
}

// ---------- CONVERT ----------
F.sticker = async (c) => {
  const x = await media(c, ['imageMessage', 'videoMessage', 'stickerMessage'], 'Kirim atau reply foto/video dengan .sticker')
  if (!x) return
  const b = x.f.type === 'stickerMessage' ? x.buf : await toStickerBuf(x.f, x.buf)
  return c.send({ sticker: await exif(b, PACK, c.pushName) })
}
F.stickerwm = async (c) => {
  const x = await media(c, ['imageMessage', 'videoMessage', 'stickerMessage'], 'Kirim atau reply media dengan .stickerwm nama pack|pembuat')
  if (!x) return
  const [pack, author] = c.text.split('|').map((s) => s.trim())
  const b = x.f.type === 'stickerMessage' ? x.buf : await toStickerBuf(x.f, x.buf)
  return c.send({ sticker: await exif(b, pack || PACK, author || c.pushName) })
}

// ---------- FITUR KHUSUS ----------
F.berryedit = async (c) => {
  const allowed = Array.isArray(db.berryEditUsers) ? db.berryEditUsers : [];
  const senderNum = num(c.sender);

  if (!c.isOwner && !allowed.includes(senderNum)) {
    return c.reply('🍓 Fitur ini belum dibuka buat kamu. Minta owner bot memberi izin dulu.');
  }

  const packName = c.text.trim();
  if (!packName) {
    return c.reply('Balas sebuah stiker dengan .berryedit nama pack yang baru');
  }

  const x = await media(c, ['stickerMessage'], 'Balas stiker dengan .berryedit nama pack yang baru');
  if (!x) return;

  return c.send({
    sticker: await exif(x.buf, packName, c.pushName || PACK)
  });
};

F.beriizinkhusus = async (c) => {
  if (!await needOwner(c)) return;

  db.berryEditUsers ||= [];
  const action = String(c.args[0] || '').toLowerCase();

  if (action === 'list') {
    if (!db.berryEditUsers.length) return c.reply('Belum ada pengguna yang diberi izin.');
    return c.reply('🍓 Pengguna yang diizinkan:\n' +
      db.berryEditUsers.map((n, i) => `${i + 1}. @${n}`).join('\n'));
  }

  if (!['tambah', 'hapus'].includes(action)) {
    return c.reply(
      'Penggunaan:\n' +
      '.beriizinkhusus tambah @user (atau reply pesan user)\n' +
      '.beriizinkhusus hapus @user (atau reply pesan user)\n' +
      '.beriizinkhusus list'
    );
  }

  const targetJid = target(c);
  if (!targetJid) return c.reply('Tag atau reply pesan pengguna yang ingin diatur izinnya.');

  const n = num(targetJid);
  if (!n) return c.reply('Identitas pengguna tidak terbaca.');

  if (action === 'tambah') {
    if (db.berryEditUsers.includes(n)) return c.reply('Pengguna itu sudah memiliki izin.');
    db.berryEditUsers.push(n);
    save();
    return c.reply(`🍓 Izin .berryedit diberikan kepada @${n}.`, [targetJid]);
  }

  if (!db.berryEditUsers.includes(n)) return c.reply('Pengguna itu tidak ada dalam daftar izin.');
  db.berryEditUsers = db.berryEditUsers.filter((x) => x !== n);
  save();
  return c.reply(`Izin .berryedit untuk @${n} dicabut.`, [targetJid]);
};

async function makeSmeme(c, top, bottom) {
  const x = await media(c, ['imageMessage', 'stickerMessage'], 'Kirim atau reply foto dengan perintah smeme')
  if (!x) return

  if (!top && !bottom) return c.reply('Masukkan teks meme.')

  const files = []
  const parts = ['scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black']

  const add = (t, y) => {
    const tf = tmp('txt')
    files.push(tf)
    fs.writeFileSync(tf, wrap(t.toUpperCase(), 18))
    parts.push(`drawtext=fontfile=${FONT_B}:textfile=${tf}:expansion=none:fontsize=44:fontcolor=white:borderw=4:bordercolor=black:x=(w-text_w)/2:y=${y}:line_spacing=6`)
  }

  if (top) add(top, '12')
  if (bottom) add(bottom, 'h-text_h-12')

  try {
    const input = x.f.type === 'stickerMessage' ? 'webp' : EXT[x.f.type]
    const w = await convert(x.buf, input, 'webp', ['-vf', parts.join(','), '-c:v', 'libwebp', '-q:v', '70'])
    return c.send({ sticker: await exif(w, PACK, c.pushName) })
  } finally {
    rm(...files)
  }
}

F.smeme = async (c) => {
  const [top, bottom] = c.text.split('|').map(s => s.trim())
  if (!top && !bottom) return c.reply('Contoh: .smeme teks atas|teks bawah')
  return makeSmeme(c, top, bottom)
}

F['smeme-atas'] = async (c) => {
  const top = c.text.trim()
  if (!top) return c.reply('Contoh: .smeme-atas teks atas')
  return makeSmeme(c, top, '')
}

F['smeme-bawah'] = async (c) => {
  const bottom = c.text.trim()
  if (!bottom) return c.reply('Contoh: .smeme-bawah teks bawah')
  return makeSmeme(c, '', bottom)
}

F.toimg = async (c) => {
  const x = await media(c, ['stickerMessage'], 'Reply stiker dengan .toimg')
  if (!x) return
  return c.send({ image: await convert(x.buf, 'webp', 'png', []) })
}
F.tomp4 = async (c) => {
  const x = await media(c, ['stickerMessage'], 'Reply stiker animasi dengan .tomp4')
  if (!x) return
  try {
    const v = await convert(x.buf, 'webp', 'mp4', ['-movflags', 'faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'])
    return c.send({ video: v })
  } catch { return c.reply('ffmpeg di HP kamu belum bisa membaca stiker animasi ini. Stiker diam bisa pakai .toimg.') }
}
F.tomp3 = async (c) => {
  const x = await media(c, ['videoMessage', 'audioMessage'], 'Kirim atau reply video/audio dengan .tomp3')
  if (!x) return
  return c.send({ audio: await convert(x.buf, EXT[x.f.type], 'mp3', ['-vn', '-c:a', 'libmp3lame', '-q:a', '4']), mimetype: 'audio/mpeg' })
}
F.tovn = async (c) => {
  const x = await media(c, ['videoMessage', 'audioMessage'], 'Kirim atau reply audio/video dengan .tovn')
  if (!x) return
  return c.send({ audio: await convert(x.buf, EXT[x.f.type], 'ogg', ['-vn', '-c:a', 'libopus', '-b:a', '48k']), mimetype: 'audio/ogg; codecs=opus', ptt: true })
}
F.brat2 = async (c) => {
  if (!c.text) return c.reply('Contoh: .brat2 halo dunia')
  return c.send({ sticker: await exif(await pngToWebp(await bratPng(c.text, '0x8ACF00')), PACK, c.pushName) })
}
F.bratgif2 = async (c) => {
  if (!c.text) return c.reply('Contoh: .bratgif2 halo dunia apa kabar')
  await c.reply('⏳ Membuat stiker...')
  return c.send({ sticker: await bratGifBuf(c.text, '0x8ACF00') })
}
F.toviewonce = async (c) => {
  const x = await media(c, ['imageMessage', 'videoMessage', 'audioMessage'], 'Kirim atau reply foto/video/audio dengan .toviewonce')
  if (!x) return
  const k = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' }[x.f.type]
  return c.send({ [k]: x.buf, viewOnce: true, ...(k === 'audio' ? { mimetype: 'audio/mpeg' } : {}) })
}
F.fotolive = async (c) => {
  const x = await media(c, ['imageMessage'], 'Kirim atau reply foto dengan .fotolive')
  if (!x) return
  await c.reply('⏳ Memproses...')
  const v = await convert(x.buf, 'jpg', 'mp4', ['-t', '3', '-vf', "scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,zoompan=z='1+0.002*on':d=90:s=540x540:fps=30", '-c:v', 'libx264', '-pix_fmt', 'yuv420p'], ['-loop', '1'])
  return c.send({ video: v, caption: 'Foto dengan efek zoom (mirip live photo).' })
}
F.catatanvideo = async (c) => {
  const x = await media(c, ['videoMessage'], 'Kirim atau reply video dengan .catatanvideo')
  if (!x) return
  await c.reply('⏳ Memproses...')
  const v = await convert(x.buf, 'mp4', 'mp4', ['-t', '60', '-vf', 'crop=min(iw\\,ih):min(iw\\,ih),scale=384:384', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'])
  return c.send({ video: v, ptv: true })
}

// ---------- CANVAS ----------
F.qc = async (c) => {
  const t = c.text || c.quotedText
  if (!t) return c.reply('Contoh: .qc teks kutipanmu (atau reply sebuah pesan)')
  const name = c.quotedSender && !c.text ? num(c.quotedSender) : c.pushName
  const png = await textImage(512, 512, '0x1b1b1b', [
    { text: name, size: 32, x: 30, y: 30, color: '0x6ec6ff', bold: true },
    { text: wrap(t, 22), size: 34, x: 30, y: 90, color: 'white', ls: 8 },
  ])
  return c.send({ sticker: await exif(await pngToWebp(png), PACK, c.pushName) })
}
F.quote = async (c) => {
  const [t, who] = c.text.split('|').map((s) => s.trim())
  if (!t) return c.reply('Contoh: .quote Jangan menyerah|Rangga')
  const bg = rnd(['0x1e3a5f', '0x3b1e5f', '0x1e5f3a', '0x5f3b1e', '0x2b2b2b'])
  const png = await textImage(800, 800, bg, [
    { text: wrap(t, 24), size: 46, x: 60, y: '(h-text_h)/2-40', color: 'white', ls: 12 },
    { text: '- ' + (who || c.pushName), size: 30, x: 60, y: 'h-120', color: '0xcccccc' },
  ])
  return c.send({ image: png })
}
F.nulis = async (c) => {
  if (!c.text) return c.reply('Contoh: .nulis isi tulisan yang mau ditulis')
  const png = await textImage(800, 1000, '0xfdfdf0', [{ text: wrap(c.text, 38), size: 36, x: 70, y: 75, color: '0x1a237e', ls: 14 }],
    'drawgrid=width=iw:height=56:thickness=2:color=0x9ec5e8@0.6')
  return c.send({ image: png, caption: 'Selesai ditulis.' })
}
F['4cut'] = async (c) => {
  const x = await media(c, ['imageMessage'], 'Kirim atau reply foto dengan .4cut')
  if (!x) return
  const g = '[0:v]scale=400:400:force_original_aspect_ratio=increase,crop=400:400,split=4[a][b][c][d];[b]hue=s=0[b2];[c]hflip[c2];[d]eq=saturation=2[d2];[a][b2][c2][d2]vstack=inputs=4,pad=440:1780:20:20:white'
  return c.send({ image: await convert(x.buf, 'jpg', 'png', ['-filter_complex', g]) })
}

// ---------- AI / EDIT ----------
const enhance = (strong) => async (c) => {
  const x = await media(c, ['imageMessage'], `Kirim atau reply foto dengan .${c.cmd}`)
  if (!x) return
  await c.reply('⏳ Memproses...')
  const vf = 'scale=1600:-2:flags=lanczos,' + (strong ? 'hqdn3d=2:2:3:3,' : '') + 'unsharp=5:5:1.2:5:5:0.0,eq=contrast=1.05:saturation=1.1'
  return c.send({ image: await convert(x.buf, 'jpg', 'jpg', ['-vf', vf, '-q:v', '2']), caption: 'Peningkatan dasar (tajam & lebih besar), bukan AI.' })
}
F.remini = enhance(false)
F.wink = enhance(true)
F.facedetect = async (c) => {
  const x = await media(c, ['imageMessage'], 'Kirim atau reply foto dengan .facedetect')
  if (!x) return
  const a = await codex(
    'Analisis foto ini. Hitung jumlah wajah manusia yang terlihat dan jelaskan posisi masing-masing secara singkat (kiri/tengah/kanan). Jawab dalam bahasa Indonesia. Jangan menebak identitas siapa pun.',
    x.buf,
    x.f.node.mimetype || 'image/jpeg'
  )
  return c.reply(a)
}
F.notrack = async (c) => {
  const x = await media(c, ['imageMessage', 'videoMessage'], 'Kirim atau reply foto/video dengan .notrack')
  if (!x) return
  if (x.f.type === 'imageMessage') return c.send({ image: await convert(x.buf, 'jpg', 'jpg', ['-map_metadata', '-1', '-q:v', '2']), caption: 'Metadata dihapus.' })
  return c.send({ video: await convert(x.buf, 'mp4', 'mp4', ['-map_metadata', '-1', '-c', 'copy']), caption: 'Metadata dihapus.' })
}

// ---------- TOOLS ----------
F.tourl = async (c) => {
  const x = await media(c, MEDIA, 'Kirim atau reply media dengan .tourl')
  if (!x) return
  const fd = new FormData()
  fd.append('reqtype', 'fileupload')
  fd.append('fileToUpload', new Blob([x.buf]), 'file.' + (EXT[x.f.type] || 'bin'))
  const t = await (await fetch('https://catbox.moe/user/api.php', { method: 'POST', body: fd })).text()
  return c.reply(t.startsWith('http') ? '🔗 ' + t : 'Gagal upload: ' + t.slice(0, 100))
}
F.cuaca = async (c) => {
  if (!c.text) return c.reply('Contoh: .cuaca Jakarta')
  const t = await (await fetch(`https://wttr.in/${encodeURIComponent(c.text)}?format=%l:+%C,+%t+(terasa+%f),+kelembapan+%h,+angin+%w&lang=id`)).text()
  return c.reply('🌤️ ' + t.trim())
}
F.jadwalsholat = async (c) => {
  if (!c.text) return c.reply('Contoh: .jadwalsholat Bandung')
  const j = await jget(`https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(c.text)}&country=Indonesia&method=20`)
  const t = j.data?.timings
  if (!t) return c.reply('Kota tidak ditemukan.')
  return c.reply(`*Jadwal sholat ${c.text}*\n\nSubuh: ${t.Fajr}\nTerbit: ${t.Sunrise}\nDzuhur: ${t.Dhuhr}\nAshar: ${t.Asr}\nMaghrib: ${t.Maghrib}\nIsya: ${t.Isha}`)
}
F.qrcode = (c) => c.text
  ? c.send({ image: { url: 'https://api.qrserver.com/v1/create-qr-code/?size=512x512&data=' + encodeURIComponent(c.text) } })
  : c.reply('Contoh: .qrcode https://google.com')
F.ssweb = (c) => /^https?:\/\//.test(c.text)
  ? c.send({ image: { url: 'https://image.thum.io/get/width/1280/crop/800/noanimate/' + c.text } })
  : c.reply('Contoh: .ssweb https://google.com')
F.cekgempa = async (c) => {
  const g = (await jget('https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json')).Infogempa?.gempa
  if (!g) return c.reply('Data gempa tidak tersedia.')
  const cap = `*GEMPA TERBARU (BMKG)*\n\n${g.Tanggal} ${g.Jam}\nMagnitudo: ${g.Magnitude}\nKedalaman: ${g.Kedalaman}\nLokasi: ${g.Wilayah}\nKoordinat: ${g.Lintang}, ${g.Bujur}\nPotensi: ${g.Potensi}\nDirasakan: ${g.Dirasakan || '-'}`
  return g.Shakemap ? c.send({ image: { url: 'https://data.bmkg.go.id/DataMKG/TEWS/' + g.Shakemap }, caption: cap }) : c.reply(cap)
}
F.shortsfl = async (c) => {
  if (!/^https?:\/\//.test(c.text)) return c.reply('Contoh: .shortsfl https://link-panjang.com')
  return c.reply('🔗 ' + (await (await fetch('https://is.gd/create.php?format=simple&url=' + encodeURIComponent(c.text))).text()))
}
const chanCode = (s) => (String(s).match(/channel\/([A-Za-z0-9_-]+)/) || [])[1]
F.follch = async (c) => {
  if (c.text.toLowerCase() === 'status') return c.reply(db.followed.length ? '*Saluran yang diikuti lewat bot:*\n' + db.followed.join('\n') : 'Belum ada saluran yang diikuti lewat bot.')
  const code = chanCode(c.text)
  if (!code) return c.reply('Contoh: .follch https://whatsapp.com/channel/xxxx')
  const meta = await c.sock.newsletterMetadata('invite', code)
  await c.sock.newsletterFollow(meta.id)
  db.followed.push(`${meta.name || meta.id}`); save()
  return c.reply('✅ Berhasil mengikuti: ' + (meta.name || meta.id))
}
F.chinfo = async (c) => {
  const code = chanCode(c.text)
  if (!code) return c.reply('Contoh: .chinfo https://whatsapp.com/channel/xxxx')
  const m = await c.sock.newsletterMetadata('invite', code)
  return c.reply(`*INFO SALURAN*\n\nNama: ${m.name}\nID: ${m.id}\nPengikut: ${m.subscribers ?? '-'}\nDeskripsi: ${m.description || '-'}`)
}

// ---------- SEARCH ----------
F.wikipedia = async (c) => {
  if (!c.text) return c.reply('Contoh: .wikipedia Borobudur')
  let r = await fetch('https://id.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(c.text))
  if (!r.ok) {
    const s = await jget(`https://id.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(c.text)}&limit=1&format=json`)
    if (!s[1]?.[0]) return c.reply('Artikel tidak ditemukan.')
    r = await fetch('https://id.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(s[1][0]))
  }
  const j = await r.json()
  const cap = `*${j.title}*\n\n${(j.extract || '').slice(0, 900)}\n\n${j.content_urls?.desktop?.page || ''}`
  return j.thumbnail?.source ? c.send({ image: { url: j.thumbnail.source }, caption: cap }) : c.reply(cap)
}
F.lyrics = (c) => c.reply(c.text
  ? 'Lirik tidak bisa dikirim langsung oleh bot. Baca di sini: https://genius.com/search?q=' + encodeURIComponent(c.text)
  : 'Contoh: .lyrics judul lagu')
F.tiktokstalk = async (c) => {
  if (!c.text) return c.reply('Contoh: .tiktokstalk username')
  const j = await jget('https://www.tikwm.com/api/user/info?unique_id=' + encodeURIComponent(c.text.replace('@', '')))
  const u = j.data?.user, s = j.data?.stats
  if (!u) return c.reply('Akun tidak ditemukan.')
  const cap = `*@${u.uniqueId}* ${u.verified ? '✔️' : ''}\nNama: ${u.nickname}\nBio: ${u.signature || '-'}\nPengikut: ${fmt(s.followerCount)}\nMengikuti: ${fmt(s.followingCount)}\nSuka: ${fmt(s.heartCount)}\nVideo: ${fmt(s.videoCount)}`
  return u.avatarLarger ? c.send({ image: { url: u.avatarLarger }, caption: cap }) : c.reply(cap)
}

// ---------- DOWNLOADER (yt-dlp) ----------
const dlHandler = (kind) => async (c) => {
  if (!/^https?:\/\//.test(c.text)) return c.reply(`Contoh: .${c.cmd} https://link-video`)
  await c.reply('⏳ Mengunduh...')
  const b = await ytdlp(c.text, kind)
  return kind === 'audio' ? c.send({ audio: b, mimetype: 'audio/mpeg' }) : c.send({ video: b, caption: 'Selesai.' })
}
for (const k of ['instagram', 'facebook', 'xdown', 'aio', 'tiktok', 'ytmp4']) F[k] = dlHandler('video')
for (const k of ['ytmp3', 'ttmp3', 'aiov2']) F[k] = dlHandler('audio')
F.ytplay = async (c) => {
  if (!c.text) return c.reply('Contoh: .ytplay judul lagu')
  await c.reply('⏳ Mencari & mengunduh...')
  return c.send({ audio: await ytdlp('ytsearch1:' + c.text, 'audio'), mimetype: 'audio/mpeg' })
}

// ---------- GAME ----------
const games = {}
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
const PROMPT = {
  kuis: 'pertanyaan kuis pengetahuan umum',
  asahotak: 'teka-teki asah otak singkat',
  caklontong: 'teka-teki lucu ala Cak Lontong dengan jawaban kocak yang singkat',
  tebakkata: 'tebak-tebakan kata: beri deskripsi/petunjuk, jawaban satu kata',
  tebakkalimat: 'kalimat dengan satu kata dihilangkan dan diganti ___, jawabannya kata yang hilang',
  siapakahaku: 'teka-teki "Siapakah aku?" dengan 3 petunjuk, jawabannya nama tokoh atau benda',
}
const gameCmd = (type) => async (c) => {
  if (games[c.jid]) return c.reply('Masih ada soal yang belum terjawab. Jawab dulu atau ketik .nyerah')
  let q, a
  if (type === 'susunkata') {
    const data = await codexJson('Beri 1 kata bahasa Indonesia umum (5-9 huruf) tanpa spasi. Balas HANYA JSON valid: {"w":"kata"}.')
    const w = String(data.w || '').toLowerCase().trim()
    if (!/^[a-z]{5,9}$/.test(w)) throw new Error('Codex menghasilkan kata yang tidak valid.')
    let s = w
    for (let i = 0; i < 10 && s === w; i++) s = w.split('').sort(() => Math.random() - 0.5).join('')
    q = 'Susun huruf berikut menjadi kata: *' + s + '*'
    a = w
  } else {
    const j = await codexJson(`Buat 1 ${PROMPT[type]} dalam bahasa Indonesia. Balas HANYA JSON valid dengan format: {"q":"soal","a":"jawaban singkat maksimal 3 kata, huruf kecil"}.`)
    q = String(j.q || '').trim()
    a = String(j.a || '').trim().toLowerCase()
    if (!q || !a) throw new Error('Codex menghasilkan soal atau jawaban kosong.')
  }
  const g = { a: norm(a), orig: a }
  g.t = setTimeout(() => {
    if (games[c.jid] === g) { delete games[c.jid]; c.sock.sendMessage(c.jid, { text: '⏰ Waktu habis! Jawabannya: ' + a }) }
  }, 60000)
  games[c.jid] = g
  return c.reply(`*${type.toUpperCase()}*\n\n${q}\n\nWaktu 60 detik. Hadiah 500 saldo. Ketik .nyerah untuk menyerah.`)
}
for (const t of [...Object.keys(PROMPT), 'susunkata']) F[t] = gameCmd(t)
F.nyerah = (c) => {
  const g = games[c.jid]
  if (!g) return c.reply('Tidak ada soal yang aktif.')
  clearTimeout(g.t)
  delete games[c.jid]
  return c.reply('Jawabannya: ' + g.orig)
}
F.kerangajaib = (c) => c.text
  ? c.reply('🐚 ' + rnd(['Ya.', 'Tidak.', 'Mungkin.', 'Tentu saja!', 'Sepertinya tidak.', 'Coba tanya lagi nanti.', 'Pasti!', 'Jangan berharap.']))
  : c.reply('Contoh: .kerangajaib apakah besok hujan?')
F.casino = (c) => {
  const u = user(num(c.sender)), bet = parseInt(c.args[0])
  if (!bet || bet < 1) return c.reply('Contoh: .casino 100')
  if (bet > u.balance) return c.reply('Saldo tidak cukup. Saldo kamu: ' + fmt(u.balance))
  const win = Math.random() < 0.45
  u.balance += win ? bet : -bet
  save()
  return c.reply(win ? `🎰 MENANG! +${fmt(bet)}\nSaldo: ${fmt(u.balance)}` : `🎰 KALAH! -${fmt(bet)}\nSaldo: ${fmt(u.balance)}`)
}

// ---------- ECONOMY ----------
F.limit = (c) => { const u = user(num(c.sender)); return c.reply(`Saldo: ${fmt(u.balance)}\nLimit: ${u.limit}\nLimit game: ${u.glimit}`) }
F.buylimit = (c) => {
  const u = user(num(c.sender)), n = parseInt(c.args[0]) || 1
  if (u.balance < n * 100) return c.reply(`Saldo kurang. 1 limit = 100 saldo.`)
  u.balance -= n * 100; u.limit += n; save()
  return c.reply(`✅ Beli ${n} limit. Limit: ${u.limit}, saldo: ${fmt(u.balance)}`)
}
F.buyglimit = (c) => {
  const u = user(num(c.sender)), n = parseInt(c.args[0]) || 1
  if (u.balance < n * 150) return c.reply(`Saldo kurang. 1 limit game = 150 saldo.`)
  u.balance -= n * 150; u.glimit += n; save()
  return c.reply(`✅ Beli ${n} limit game. Limit game: ${u.glimit}, saldo: ${fmt(u.balance)}`)
}
F.transfer = (c) => {
  const t = target(c), n = amountOf(c)
  if (!t || !(n > 0)) return c.reply('Contoh: .transfer @user 500 (atau reply pesannya)')
  const a = user(num(c.sender))
  if (a.balance < n) return c.reply('Saldo tidak cukup.')
  a.balance -= n; user(num(t)).balance += n; save()
  return c.reply(`✅ Transfer ${fmt(n)} saldo berhasil.`)
}
F.topbalance = (c) => {
  const l = Object.entries(db.users).sort((a, b) => b[1].balance - a[1].balance).slice(0, 10)
  return c.reply('*TOP SALDO*\n\n' + (l.length ? l.map(([n, u], i) => `${i + 1}. ${n} - ${fmt(u.balance)}`).join('\n') : 'Belum ada data.'))
}

// ---------- BAILEYS ----------
F.hidetag = async (c) => {
  const meta = await needAdmin(c)
  if (!meta) return
  return c.sock.sendMessage(c.jid, { text: c.text || c.quotedText || '.', mentions: meta.participants.map((p) => p.id) })
}
F.tagall = async (c) => {
  const meta = await needAdmin(c)
  if (!meta) return
  const ps = meta.participants.map((p) => p.id)
  return c.reply(`*TAG ALL*\n${c.text ? c.text + '\n' : ''}\n` + ps.map((p) => '@' + num(p)).join('\n'), ps)
}
F.totag = async (c) => {
  const meta = await needAdmin(c)
  if (!meta) return
  if (!c.quotedText) return c.reply('Reply pesan teks yang mau ditag-kan dengan .totag')
  return c.sock.sendMessage(c.jid, { text: c.quotedText, mentions: meta.participants.map((p) => p.id) })
}
F.delete = async (c) => {
  if (!c.ci.stanzaId) return c.reply('Reply pesan yang mau dihapus dengan .delete')
  const mine = jidNormalizedUser(c.ci.participant || '') === c.me
  return c.sock.sendMessage(c.jid, { delete: { remoteJid: c.jid, fromMe: mine, id: c.ci.stanzaId, participant: c.ci.participant } })
}
F.upch = async (c) => {
  if (!(await needOwner(c))) return
  const [lnk, ...rest] = c.args
  const code = chanCode(lnk || '')
  if (!code || !rest.length) return c.reply('Contoh: .upch https://whatsapp.com/channel/xxxx teks yang diposting')
  const meta = await c.sock.newsletterMetadata('invite', code)
  await c.sock.sendMessage(meta.id, { text: rest.join(' ') })
  return c.reply('✅ Terkirim ke saluran.')
}
const reactch = async (c) => {
  const mt = c.args[0]?.match(/channel\/([A-Za-z0-9_-]+)\/(\d+)/), emo = c.args[1]
  if (!mt || !emo) return c.reply('Contoh: .reactch https://whatsapp.com/channel/xxxx/123 😀')
  const meta = await c.sock.newsletterMetadata('invite', mt[1])
  await c.sock.newsletterReactMessage(meta.id, mt[2], emo)
  return c.reply('✅ Reaksi terkirim.')
}
F.reactch = reactch
F.reactchv2 = reactch
F.getpp = async (c) => {
  const t = target(c) || c.sender
  try { return await c.send({ image: { url: await c.sock.profilePictureUrl(t, 'image') }, caption: 'Foto profil @' + num(t), mentions: [t] }) }
  catch { return c.reply('Foto profil tidak tersedia / disembunyikan.') }
}
F.rvo = async (c) => {
  const x = await media(c, ['imageMessage', 'videoMessage', 'audioMessage'], 'Reply pesan sekali-lihat dengan .rvo')
  if (!x) return
  const k = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' }[x.f.type]
  return c.send({ [k]: x.buf, ...(k === 'audio' ? { mimetype: 'audio/mpeg' } : {}) })
}

// ---------- RESPON ----------
F.addrespon = (c) => {
  const [k, ...v] = c.text.split('|')
  if (!k?.trim() || !v.length) return c.reply('Contoh: .addrespon halo|Halo juga!')
  db.responses[k.trim().toLowerCase()] = v.join('|').trim(); save()
  return c.reply('✅ Respon ditambahkan.')
}
F.delrespon = (c) => {
  const k = c.text.toLowerCase()
  if (!db.responses[k]) return c.reply('Respon tidak ditemukan.')
  delete db.responses[k]; save()
  return c.reply('✅ Respon dihapus.')
}
F.listrespon = (c) => { const l = Object.keys(db.responses); return c.reply(l.length ? '*Daftar respon:*\n' + l.map((k, i) => `${i + 1}. ${k}`).join('\n') : 'Belum ada respon.') }
F.getrespon = (c) => c.reply(db.responses[c.text.toLowerCase()] || 'Respon tidak ditemukan.')

// ---------- RPG ----------
F.rpg = async (c) => {
  const [sub = 'help', ...rest] = c.args
  const n = num(c.sender), p = db.rpg[n]
  const s = sub.toLowerCase()
  if (s === 'help') return c.reply('*RPG*\n.rpg daftar - mulai bermain\n.rpg profil - lihat statusmu\n.rpg daily - hadiah harian\n.rpg petualang - berpetualang (jeda 60 detik)\n.rpg tas - isi tas\n.rpg toko - belanja (.rpg toko beli potion)\n.rpg pakai potion - pulihkan HP\n.rpg top - peringkat')
  if (s === 'daftar') {
    if (p) return c.reply('Kamu sudah terdaftar.')
    db.rpg[n] = { name: c.pushName, lv: 1, xp: 0, hp: 100, gold: 100, bag: {}, last: 0, daily: 0 }; save()
    return c.reply('✅ Berhasil daftar! Ketik .rpg profil')
  }
  if (s === 'top') {
    const l = Object.values(db.rpg).sort((a, b) => b.lv - a.lv || b.xp - a.xp).slice(0, 10)
    return c.reply('*TOP RPG*\n\n' + (l.length ? l.map((u, i) => `${i + 1}. ${u.name} - Lv ${u.lv}`).join('\n') : 'Belum ada pemain.'))
  }
  if (!p) return c.reply('Kamu belum terdaftar. Ketik .rpg daftar')
  const maxHp = 100 + p.lv * 10
  const lvl = () => { while (p.xp >= p.lv * 100) { p.xp -= p.lv * 100; p.lv++ } }
  if (s === 'profil') return c.reply(`*${p.name}*\nLevel: ${p.lv}\nXP: ${p.xp}/${p.lv * 100}\nHP: ${p.hp}/${maxHp}\nGold: ${fmt(p.gold)}`)
  if (s === 'tas') { const l = Object.entries(p.bag).filter(([, v]) => v > 0); return c.reply('*TAS*\n' + (l.length ? l.map(([k, v]) => `${k}: ${v}`).join('\n') : 'Kosong.')) }
  if (s === 'daily') {
    if (Date.now() - p.daily < 864e5) return c.reply('Hadiah harian sudah diambil. Coba lagi besok.')
    p.daily = Date.now(); p.gold += 200; p.xp += 50; lvl(); save()
    return c.reply('🎁 Hadiah harian: +200 gold, +50 XP')
  }
  if (s === 'toko') {
    if (rest[0] === 'beli' && rest[1] === 'potion') {
      const q = parseInt(rest[2]) || 1
      if (p.gold < q * 50) return c.reply('Gold tidak cukup. Potion 50 gold.')
      p.gold -= q * 50; p.bag.potion = (p.bag.potion || 0) + q; save()
      return c.reply(`✅ Beli ${q} potion.`)
    }
    return c.reply('*TOKO*\nPotion - 50 gold (pulihkan 40 HP)\n\nBeli: .rpg toko beli potion 2')
  }
  if (s === 'pakai') {
    if (!(p.bag.potion > 0)) return c.reply('Kamu tidak punya potion.')
    p.bag.potion--; p.hp = Math.min(maxHp, p.hp + 40); save()
    return c.reply(`🧪 HP sekarang ${p.hp}/${maxHp}`)
  }
  if (s === 'petualang') {
    const w = 60000 - (Date.now() - p.last)
    if (w > 0) return c.reply(`Istirahat dulu ${Math.ceil(w / 1000)} detik.`)
    const e = rnd([{ t: 'slime', xp: 15, g: 20, d: 5 }, { t: 'goblin', xp: 25, g: 40, d: 15 }, { t: 'serigala', xp: 35, g: 60, d: 25 }, { t: 'naga kecil', xp: 60, g: 150, d: 50 }])
    p.last = Date.now()
    p.hp -= e.d
    let out
    if (p.hp <= 0) { p.hp = 50; p.gold = Math.floor(p.gold / 2); out = `💀 Kamu kalah melawan ${e.t}. Gold berkurang setengah, HP dipulihkan ke 50.` }
    else { p.xp += e.xp; p.gold += e.g; lvl(); out = `⚔️ Menang melawan ${e.t}!\n+${e.xp} XP, +${e.g} gold, HP -${e.d} (sisa ${p.hp}/${maxHp})` }
    save()
    return c.reply(out)
  }
  return c.reply('Perintah RPG tidak dikenal. Ketik .rpg help')
}

// ---------- GROUP ----------
F.kick = async (c) => {
  if (!(await needAdmin(c))) return
  const t = target(c)
  if (!t) return c.reply('Tag atau reply orang yang mau dikeluarkan.')
  await c.sock.groupParticipantsUpdate(c.jid, [t], 'remove')
  return c.reply('✅ Dikeluarkan.')
}
F.promote = async (c) => {
  if (!(await needAdmin(c))) return
  const t = target(c)
  if (!t) return c.reply('Tag atau reply orangnya.')
  await c.sock.groupParticipantsUpdate(c.jid, [t], 'promote')
  return c.reply('✅ Dijadikan admin.')
}
F.demote = async (c) => {
  if (!(await needAdmin(c))) return
  const t = target(c)
  if (!t) return c.reply('Tag atau reply orangnya.')
  await c.sock.groupParticipantsUpdate(c.jid, [t], 'demote')
  return c.reply('✅ Admin dicabut.')
}
F.setnamegc = async (c) => {
  if (!(await needAdmin(c))) return
  if (!c.text) return c.reply('Contoh: .setnamegc Nama Baru')
  await c.sock.groupUpdateSubject(c.jid, c.text)
  return c.reply('✅ Nama grup diubah.')
}
F.setdesc = async (c) => {
  if (!(await needAdmin(c))) return
  if (!c.text) return c.reply('Contoh: .setdesc Deskripsi baru')
  await c.sock.groupUpdateDescription(c.jid, c.text)
  return c.reply('✅ Deskripsi diubah.')
}
F.linkgrup = async (c) => {
  if (!(await needAdmin(c))) return
  return c.reply('https://chat.whatsapp.com/' + (await c.sock.groupInviteCode(c.jid)))
}
F.revoke = async (c) => {
  if (!(await needAdmin(c))) return
  const code = await c.sock.groupRevokeInvite(c.jid)
  return c.reply('✅ Link direset: https://chat.whatsapp.com/' + code)
}
F.group = async (c) => {
  if (!(await needAdmin(c))) return
  const a = (c.args[0] || '').toLowerCase()
  if (!['buka', 'tutup', 'open', 'close'].includes(a)) return c.reply('Contoh: .group buka atau .group tutup')
  const open = a === 'buka' || a === 'open'
  await c.sock.groupSettingUpdate(c.jid, open ? 'not_announcement' : 'announcement')
  return c.reply(open ? '✅ Grup dibuka untuk semua.' : '✅ Grup ditutup (hanya admin).')
}
const toggle = (key, label) => async (c) => {
  if (!(await needAdmin(c))) return
  const a = (c.args[0] || '').toLowerCase()
  if (!['on', 'off'].includes(a)) return c.reply(`Contoh: .${c.cmd} on atau .${c.cmd} off`)
  if (key === 'welcome') (db.welcome[c.jid] ||= {}).on = a === 'on'
  else db[key][c.jid] = a === 'on'
  save()
  return c.reply(`✅ ${label} ${a === 'on' ? 'diaktifkan' : 'dimatikan'}.`)
}
F.welcome = toggle('welcome', 'Pesan sambutan')
F.antilink = toggle('antilink', 'Anti link')
F.setwelcome = async (c) => {
  if (!(await needAdmin(c))) return
  if (!c.text) return c.reply('Contoh: .setwelcome Halo @user, selamat datang di @group!')
  ;(db.welcome[c.jid] ||= {}).text = c.text; save()
  return c.reply('✅ Pesan sambutan diatur. Aktifkan dengan .welcome on')
}
F.setleave = async (c) => {
  if (!(await needAdmin(c))) return
  if (!c.text) return c.reply('Contoh: .setleave Selamat tinggal @user')
  ;(db.welcome[c.jid] ||= {}).leave = c.text; save()
  return c.reply('✅ Pesan keluar diatur.')
}
F.mute = async (c) => {
  if (!(await needAdmin(c))) return
  db.muted[c.jid] = true; save()
  return c.reply('🔇 Bot dibisukan di grup ini. Aktifkan lagi dengan .unmute')
}
F.unmute = async (c) => {
  if (!(await needAdmin(c))) return
  delete db.muted[c.jid]; save()
  return c.reply('🔊 Bot aktif kembali.')
}
F.afk = (c) => {
  db.afk[num(c.sender)] = { reason: c.text || 'tanpa alasan', time: Date.now() }; save()
  return c.reply(`😴 @${num(c.sender)} sekarang AFK: ${c.text || 'tanpa alasan'}`, [c.sender])
}

// peringatan
F.setwarn = async (c) => {
  if (!(await needAdmin(c))) return
  const n = parseInt(c.args[0])
  if (!(n > 0)) return c.reply('Contoh: .setwarn 3')
  db.warnMax[c.jid] = n; save()
  return c.reply(`✅ Batas peringatan: ${n}x, lalu dikeluarkan.`)
}
F.warn = async (c) => {
  const meta = await needAdmin(c)
  if (!meta) return
  const t = target(c)
  if (!t) return c.reply('Tag atau reply orangnya.')
  const w = (db.warns[c.jid] ||= {}), n = num(t), max = db.warnMax[c.jid] || 3
  w[n] = (w[n] || 0) + 1; save()
  if (w[n] >= max) {
    w[n] = 0
    await c.sock.groupParticipantsUpdate(c.jid, [t], 'remove').catch(() => {})
    return c.reply(`🚫 @${n} mencapai ${max} peringatan dan dikeluarkan.`, [t])
  }
  return c.reply(`⚠️ @${n} diperingatkan (${w[n]}/${max}).`, [t])
}
F.cekwarn = (c) => {
  const t = target(c) || c.sender
  return c.reply(`Peringatan @${num(t)}: ${db.warns[c.jid]?.[num(t)] || 0}/${db.warnMax[c.jid] || 3}`, [t])
}
F.delwarn = async (c) => {
  if (!(await needAdmin(c))) return
  const t = target(c)
  if (!t) return c.reply('Tag atau reply orangnya.')
  const w = (db.warns[c.jid] ||= {})
  w[num(t)] = Math.max(0, (w[num(t)] || 0) - 1); save()
  return c.reply(`✅ Peringatan @${num(t)} dikurangi (${w[num(t)]}).`, [t])
}
F.resetwarn = async (c) => {
  if (!(await needAdmin(c))) return
  const t = target(c)
  if (t) (db.warns[c.jid] ||= {})[num(t)] = 0
  else db.warns[c.jid] = {}
  save()
  return c.reply('✅ Peringatan direset.')
}
F.listwarn = (c) => {
  const l = Object.entries(db.warns[c.jid] || {}).filter(([, v]) => v > 0)
  return c.reply(l.length ? '*Daftar peringatan:*\n' + l.map(([n, v]) => `@${n}: ${v}`).join('\n') : 'Belum ada peringatan.', l.map(([n]) => n + '@s.whatsapp.net'))
}

// absen
F.mulaiabsen = async (c) => {
  if (!(await needAdmin(c))) return
  db.absen[c.jid] = { title: c.text || 'Absen', list: [] }; save()
  return c.reply(`📋 Absen "${c.text || 'Absen'}" dimulai. Ketik .absen untuk hadir.`)
}
F.absen = (c) => {
  const a = db.absen[c.jid]
  if (!a) return c.reply('Belum ada absen. Admin mulai dengan .mulaiabsen')
  const n = num(c.sender)
  if (a.list.some((x) => x.n === n)) return c.reply('Kamu sudah absen.')
  a.list.push({ n, name: c.pushName }); save()
  return c.reply(`✅ ${c.pushName} hadir (${a.list.length}).`)
}
F.cekabsen = (c) => {
  const a = db.absen[c.jid]
  if (!a) return c.reply('Belum ada absen.')
  return c.reply(`*${a.title}*\n\n` + (a.list.length ? a.list.map((x, i) => `${i + 1}. ${x.name}`).join('\n') : 'Belum ada yang hadir.'))
}
F.deleteabsen = async (c) => {
  if (!(await needAdmin(c))) return
  delete db.absen[c.jid]; save()
  return c.reply('✅ Absen dihapus.')
}

// statistik chat
F.mychat = (c) => c.reply(`Jumlah chatmu di grup ini: ${db.chat[c.jid]?.[num(c.sender)] || 0}`)
F.totalchat = (c) => c.reply(`Total chat tercatat: ${fmt(Object.values(db.chat[c.jid] || {}).reduce((a, b) => a + b, 0))}`)
F.topchat = (c) => {
  const l = Object.entries(db.chat[c.jid] || {}).sort((a, b) => b[1] - a[1]).slice(0, 10)
  return c.reply(l.length ? '*TOP CHAT*\n\n' + l.map(([n, v], i) => `${i + 1}. @${n} - ${fmt(v)}`).join('\n') : 'Belum ada data chat.', l.map(([n]) => n + '@s.whatsapp.net'))
}
F.jamramai = (c) => {
  const h = db.hours[c.jid]
  if (!h) return c.reply('Belum ada data.')
  const top = h.map((v, i) => [i, v]).sort((a, b) => b[1] - a[1]).slice(0, 3)
  return c.reply('*Jam paling ramai:*\n' + top.map(([i, v]) => `${String(i).padStart(2, '0')}.00 - ${fmt(v)} chat`).join('\n'))
}
F.resetchat = async (c) => {
  if (!(await needAdmin(c))) return
  delete db.chat[c.jid]; delete db.hours[c.jid]; save()
  return c.reply('✅ Hitungan chat direset.')
}
const siders = (meta, c) => meta.participants.filter((p) => !p.admin && !db.chat[c.jid]?.[num(p.id)] && jidNormalizedUser(p.id) !== c.me)
F.sider = async (c) => {
  const meta = await needGroup(c)
  if (!meta) return
  const l = siders(meta, c)
  return c.reply(l.length ? `*Member pasif (${l.length}):*\n` + l.slice(0, 40).map((p, i) => `${i + 1}. @${num(p.id)}`).join('\n') + '\n\nCatatan: dihitung sejak bot mencatat chat.' : 'Tidak ada member pasif.', l.slice(0, 40).map((p) => p.id))
}
F.kicksider = async (c) => {
  const meta = await needAdmin(c)
  if (!meta) return
  const l = siders(meta, c)
  if (!l.length) return c.reply('Tidak ada member pasif.')
  if ((c.args[0] || '').toLowerCase() !== 'ya') return c.reply(`Ada ${l.length} member pasif yang akan dikeluarkan. Ketik *.kicksider ya* untuk lanjut.`)
  await c.sock.groupParticipantsUpdate(c.jid, l.map((p) => p.id), 'remove')
  return c.reply(`✅ ${l.length} member pasif dikeluarkan.`)
}

// ---------- OWNER ----------
const ownerOnly = (fn) => async (c) => { if (await needOwner(c)) return fn(c) }
F.ban = ownerOnly((c) => {
  const t = target(c)
  if (!t) return c.reply('Tag, reply, atau tulis nomornya.')
  if (!db.banned.includes(num(t))) db.banned.push(num(t))
  save()
  return c.reply('✅ User dibanned.')
})
F.unban = ownerOnly((c) => {
  const t = target(c)
  if (!t) return c.reply('Tag, reply, atau tulis nomornya.')
  db.banned = db.banned.filter((x) => x !== num(t)); save()
  return c.reply('✅ Banned dicabut.')
})
F.block = ownerOnly(async (c) => {
  const t = target(c)
  if (!t) return c.reply('Tag, reply, atau tulis nomornya.')
  await c.sock.updateBlockStatus(t, 'block')
  return c.reply('✅ Diblokir.')
})
F.unblock = ownerOnly(async (c) => {
  const t = target(c)
  if (!t) return c.reply('Tag, reply, atau tulis nomornya.')
  await c.sock.updateBlockStatus(t, 'unblock')
  return c.reply('✅ Blokir dibuka.')
})
F.addprem = ownerOnly((c) => {
  const t = target(c)
  if (!t) return c.reply('Contoh: .addprem @user 30 (hari)')
  const d = parseInt(c.args[c.args.length - 1]) > 0 && String(c.args[c.args.length - 1]).length < 6 ? parseInt(c.args[c.args.length - 1]) : 30
  db.prem[num(t)] = Math.max(Date.now(), db.prem[num(t)] || 0) + d * 864e5; save()
  return c.reply(`✅ Premium ditambahkan ${d} hari.`)
})
F.delprem = ownerOnly((c) => {
  const t = target(c)
  if (!t) return c.reply('Tag, reply, atau tulis nomornya.')
  delete db.prem[num(t)]; save()
  return c.reply('✅ Premium dihapus.')
})
F.resetlimit = ownerOnly((c) => {
  for (const u of Object.values(db.users)) { u.limit = 20; u.glimit = 10 }
  save()
  return c.reply('✅ Semua limit direset (20 / 10).')
})
F.resetbalance = ownerOnly((c) => {
  const t = target(c)
  if (t) user(num(t)).balance = 0
  else for (const u of Object.values(db.users)) u.balance = 0
  save()
  return c.reply(t ? '✅ Saldo user direset.' : '✅ Semua saldo direset.')
})
const adjust = (field, sign) => ownerOnly((c) => {
  const t = target(c), n = amountOf(c)
  if (!t || !(n > 0)) return c.reply(`Contoh: .${c.cmd} @user 100`)
  const u = user(num(t))
  u[field] = Math.max(0, u[field] + sign * n); save()
  return c.reply(`✅ Berhasil. ${field} sekarang ${fmt(u[field])}.`)
})
F.addlimit = adjust('limit', 1)
F.addglimit = adjust('glimit', 1)
F.addbalance = adjust('balance', 1)
F.dellimit = adjust('limit', -1)
F.delglimit = adjust('glimit', -1)
F.delbalance = adjust('balance', -1)


F.setlimit = async (c) => {
  if (!await needOwner(c)) return
  const t = target(c)
  const amount = Number(c.args[c.args.length - 1])
  if (!t) return c.reply('Tag atau reply pengguna. Contoh: .setlimit @user 100')
  if (!Number.isSafeInteger(amount) || amount < 0)
    return c.reply('Jumlah limit harus angka bulat 0 atau lebih.')
  const n = num(t)
  user(n).limit = amount
  save()
  return c.reply('✅ Limit @' + n + ' ditetapkan menjadi ' + fmt(amount) + '.', [t])
}

F.unlimit = async (c) => {
  if (!await needOwner(c)) return
  const t = target(c)
  if (!t) return c.reply('Tag atau reply pengguna. Contoh: .unlimit @user')
  const n = num(t)
  user(n).limit = -1
  save()
  return c.reply('✅ @' + n + ' sekarang memiliki limit tanpa batas.', [t])
}


export async function consumeLimit(sock, m, cmd) {
  const c = makeCtx(sock, m, cmd, '')
  if (c.isOwner || c.isAdmin) return true
  const cost = ({pin:3,pinterest:3,brat:2,bratgif:2})[cmd] || 1
  const u = user(num(c.sender))
  const left = Number(u.limit ?? 20)
  if (left >= 0 && left < cost) {
    await c.reply('Limit tidak cukup. Sisa: '+fmt(left)+', biaya: '+cost+'.')
    return false
  }
  if (left >= 0) { u.limit = left-cost; save() }
  return true
}

F.setrole = async (c) => {
  if (!await needOwner(c)) return
  const t=target(c)
  const role=String(c.args[c.args.length-1]||'').toLowerCase()
  if (!t) return c.reply('Tag/reply pengguna. Contoh: .setrole @user admin')
  if (!['admin','guest'].includes(role)) return c.reply('Pilih admin atau guest.')
  const n=num(t)
  if (role==='admin') db.roles[n]='admin'
  else delete db.roles[n]
  save()
  return c.reply('Role @'+n+' sekarang '+role+'.',[t])
}





// ================= HOOK PESAN BIASA =================
export async function onMessage(sock, m, body) {
  if (!m.message) return false
  if (m.key.remoteJid === 'status@broadcast') return true
  // RVO sementara dinonaktifkan.
  const c = makeCtx(sock, m)
  const isCmd = body.startsWith('.')
  const cmd = isCmd ? body.slice(1).trim().split(/\s+/)[0].toLowerCase() : ''
  const n = num(c.sender)

  if (c.isGroup && !m.key.fromMe) {
    const ch = (db.chat[c.jid] ||= {})
    ch[n] = (ch[n] || 0) + 1
    ;(db.hours[c.jid] ||= Array(24).fill(0))[new Date().getHours()]++
    save()
  }

  // AFK
  if (db.afk[n] && !isCmd) {
    const a = db.afk[n]
    delete db.afk[n]; save()
    await c.reply(`👋 @${n} kembali dari AFK (${Math.ceil((Date.now() - a.time) / 60000)} menit).`, [c.sender])
  }
  for (const t of [...c.mentioned, c.quotedSender].filter(Boolean)) {
    const a = db.afk[num(t)]
    if (a) await c.reply(`@${num(t)} sedang AFK: ${a.reason}`, [t])
  }

  // anti link
  if (c.isGroup && db.antilink[c.jid] && !isCmd && !m.key.fromMe && /(https?:\/\/|chat\.whatsapp\.com\/)\S+/i.test(body)) {
    const meta = await sock.groupMetadata(c.jid).catch(() => null)
    if (meta && !adminIn(meta, c.ids) && !c.isOwner) {
      await sock.sendMessage(c.jid, { delete: m.key }).catch(() => {})
      await c.reply(`🚫 @${n}, dilarang mengirim link di grup ini.`, [c.sender])
      return true
    }
  }

  if (isCmd) {
    if (db.banned.includes(n) && !c.isOwner) return true
    if (c.isGroup && db.muted[c.jid] && cmd !== 'unmute') return true
    return false
  }

  // jawaban Truth or Dare dari pemain terpilih
  const todKeyNow = todKey(sock, c.jid)
  const todSession = todGames.get(todKeyNow)

  if (todSession) {
    if (Date.now() > todSession.expires) {
      todGames.delete(todKeyNow)
      if (jidNormalizedUser(c.sender) === todSession.player) {
        await c.reply('⌛ Waktu memilih sudah habis. Ketik *.tod* untuk memulai lagi.')
        return true
      }
    } else if (jidNormalizedUser(c.sender) === todSession.player) {
      const choice = body.trim().toLowerCase()

      if (choice !== 'truth' && choice !== 'dare') {
        await c.reply('Pilih dengan membalas *truth* atau *dare*.')
        return true
      }

      todGames.delete(todKeyNow)
      const type = choice === 'truth' ? 'TRUTH' : 'DARE'
      const pool = type === 'TRUTH' ? todTruth : todDare
      const prompt = pool[Math.floor(Math.random() * pool.length)]

      await c.reply(
        `🎮 *TRUTH OR DARE*\n\nPemain: @${n}\n` +
        `Pilihan: *${type}*\n\n${prompt}`,
        [c.sender]
      )
      return true
    }
  }

  // jawaban game
  const g = games[c.jid]
  if (g && body) {
    const a = norm(body)
    if (a === g.a || (g.a.length > 3 && a.includes(g.a))) {
      clearTimeout(g.t)
      delete games[c.jid]
      const u = user(n)
      u.balance += 500; save()
      await c.reply(`🎉 Benar, @${n}! Jawabannya: ${g.orig}\n+500 saldo (total ${fmt(u.balance)})`, [c.sender])
      return true
    }
  }

  // respon otomatis
  const r = db.responses[body.trim().toLowerCase()]
  if (r) { await c.reply(r); return true }
  return false
}

// ================= SAMBUTAN GRUP =================
export async function onGroupUpdate(sock, ev) {
  const w = db.welcome[ev.id]
  if (!w?.on) return
  const meta = await sock.groupMetadata(ev.id).catch(() => null)
  for (const p of ev.participants || []) {
    const pj = typeof p === 'string' ? p : p.id
    if (!pj) continue
    const fill = (t) => t.replace(/@user/g, '@' + num(pj)).replace(/@group/g, meta?.subject || 'grup')
    if (ev.action === 'add') await sock.sendMessage(ev.id, { text: fill(w.text || 'Selamat datang @user di *@group*! 👋'), mentions: [pj] })
    else if (ev.action === 'remove' && w.leave) await sock.sendMessage(ev.id, { text: fill(w.leave), mentions: [pj] })
  }
}

// ---- smeme atas / bawah (tambahan) ----
const smemeSisi = (sisi) => async (c) => {
  const t = c.text.replace(/\|/g, ' ').trim()
  if (!t) return c.reply(`Contoh: .smeme${sisi} teks kamu (kirim atau reply gambar)`)
  return F.smeme({ ...c, text: sisi === 'atas' ? `${t}|` : `|${t}` })
}
for (const k of ['smemeatas', 'smeme-atas']) F[k] = smemeSisi('atas')
for (const k of ['smemebawah', 'smeme-bawah']) F[k] = smemeSisi('bawah')

// ---- RVO_PEMULIHAN ----
F.rvo = async (c) => {
  const x = await media(c, ['imageMessage', 'videoMessage', 'audioMessage'], 'Reply pesan sekali-lihat dengan .rvo')
  if (!x) return
  const who = c.quotedSender || c.ci?.participant || c.sender
  const cap = `@${num(who)} telah dipulihkan 😹`
  const mentions = [who]
  if (x.f.type === 'imageMessage') return c.send({ image: x.buf, caption: cap, mentions })
  if (x.f.type === 'videoMessage') return c.send({ video: x.buf, caption: cap, mentions })
  await c.send({ audio: x.buf, mimetype: x.f.node.mimetype || 'audio/mpeg', ptt: Boolean(x.f.node.ptt) })
  return c.reply(cap, mentions)
}

// ---- RVO_ARSIP ----
const RVO_DIR = path.join(process.cwd(), 'rvo-archive')
const rvoJobs = new Map()
const rvoKey = (jid, id) => Buffer.from(jid + '|' + id).toString('base64url')

function rvoArchive(m) {
  try {
    const raw = m.message
    const id = m.key?.id, jid = m.key?.remoteJid
    if (!raw || !id || !jid) return

    const wrapped = raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension
    const inner = unwrap(raw) || {}
    for (const type of ['imageMessage', 'videoMessage', 'audioMessage']) {
      const node = inner[type]
      if (!node || !(wrapped || node.viewOnce)) continue
      const base = path.join(RVO_DIR, rvoKey(jid, id))
      if (fs.existsSync(base + '.json')) return
      const job = (async () => {
        try {
          fs.mkdirSync(RVO_DIR, { recursive: true })
          const buf = await download({ type, node })
          if (!buf.length || buf.length > 100 * 1024 * 1024) return
          fs.writeFileSync(base + '.bin', buf)
          fs.writeFileSync(base + '.json', JSON.stringify({ type, mimetype: node.mimetype || '', ptt: Boolean(node.ptt) }))
          console.log('[RVO] sekali-lihat diarsipkan:', type, buf.length, 'bytes')
        } catch (e) { console.log('[RVO] gagal mengarsipkan:', e?.message || e) }
      })().finally(() => rvoJobs.delete(base))
      rvoJobs.set(base, job)
      return
    }
  } catch (e) { console.log('[RVO_DEBUG] error:', e?.message || e) }
}

F.rvo = async (c) => {
  const sid = c.ci?.stanzaId
  if (!sid) return c.reply('Reply pesan sekali-lihat dengan .rvo')
  const base = path.join(RVO_DIR, rvoKey(c.jid, sid))
  if (rvoJobs.has(base)) await rvoJobs.get(base)
  let type, buf, node = {}
  const who = c.quotedSender || c.ci?.participant || c.sender
  if (fs.existsSync(base + '.json')) {
    node = JSON.parse(fs.readFileSync(base + '.json', 'utf8'))
    type = node.type
    buf = fs.readFileSync(base + '.bin')
  } else {
    try {
      const f = findMedia(c.m, ['imageMessage', 'videoMessage', 'audioMessage'])
      if (f) { type = f.type; node = f.node; buf = await download(f) }
    } catch {}
  }
  // RVO_THUMB
  if (!buf) {
    const rawThumb = node?.jpegThumbnail
    const thumb = rawThumb ? (typeof rawThumb === 'string' ? Buffer.from(rawThumb, 'base64') : Buffer.from(rawThumb)) : null
    console.log('[RVO] kutipan:', type || 'tidak ada media', Object.keys(node || {}).slice(0, 15), '| thumbnail:', thumb ? thumb.length + ' bytes' : 'tidak ada')
    if (thumb && thumb.length > 100) {
      const w = c.quotedSender || c.ci?.participant || c.sender
      return c.send({ image: thumb, caption: '@' + num(w) + ' telah dipulihkan 😹\n(hanya pratinjau buram, WhatsApp tidak menyimpan versi aslinya)', mentions: [w] })
    }
    return c.reply('Media sekali-lihat itu tidak tersimpan, dan WhatsApp juga tidak menyertakan pratinjaunya. Pesannya dikirim sebelum bot online atau bergabung, atau isinya tidak dikirim ke bot ini.')
  }
  const cap = '@' + num(who) + ' telah dipulihkan 😹'
  const mentions = [who]
  if (type === 'imageMessage') return c.send({ image: buf, caption: cap, mentions })
  if (type === 'videoMessage') return c.send({ video: buf, caption: cap, mentions })
  await c.send({ audio: buf, mimetype: node.mimetype || 'audio/mpeg', ptt: Boolean(node.ptt) })
  return c.reply(cap, mentions)
}


F.chatgpt = async (c) => {
  db.berryEditUsers ||= [];
  db.chatgptAutoByAccount ||= {};

  const senderNum = String(num(c.sender) || '').replace(/\D/g, '');
  const allowed = db.berryEditUsers.map(x =>
    String(x).replace(/\D/g, '')
  );

  if (!c.isOwner && !allowed.includes(senderNum)) {
    return c.reply(
      'Akses ditolak. Minta owner memberi izin melalui .beriizinkhusus tambah @user.'
    );
  }

  const key = String(c.accountId || 'default');
  const chatJid = String(c.jid || '').trim();

  if (!chatJid) {
    return c.reply('ID chat tidak berhasil dibaca.');
  }

  const action = String(c.args[0] || 'status').toLowerCase();

  let chats = db.chatgptAutoByAccount[key];

  // Migrasi otomatis dari format aktivasi lama.
  if (
    !chats ||
    typeof chats !== 'object' ||
    Array.isArray(chats) ||
    chats.number ||
    chats.jid
  ) {
    chats = {};
    db.chatgptAutoByAccount[key] = chats;
  }

  const current = chats[chatJid];

  if (action === 'on') {
    chats[chatJid] = {
      enabled: true,
      activatedBy: senderNum
    };

    save();

    return c.reply(
      'GPT AUTO-REPLY AKTIF.\n\n' +
      'Akun bot: ' + key + '\n' +
      'Chat: ' + chatJid + '\n' +
      'Jenis: ' + (chatJid.endsWith('@g.us') ? 'GRUP' : 'PRIBADI') +
      '\n\nGPT akan membalas pesan di chat ini saja.'
    );
  }

  if (action === 'off') {
    if (!current?.enabled) {
      return c.reply('GPT tidak aktif di chat ini.');
    }

    if (
      current.activatedBy &&
      current.activatedBy !== senderNum &&
      !c.isOwner
    ) {
      return c.reply('Hanya pengaktif atau owner yang dapat menonaktifkan GPT di chat ini.');
    }

    delete chats[chatJid];
    save();

    return c.reply('GPT AUTO-REPLY NONAKTIF di chat ini.');
  }

  if (action === 'status') {
    return c.reply(
      'CHATGPT AUTO-REPLY\n\n' +
      'Akun bot: ' + key + '\n' +
      'Chat: ' + chatJid + '\n' +
      'Status: ' + (current?.enabled === true ? 'AKTIF' : 'NONAKTIF') +
      '\n\n.askgptauto on\n.askgptauto off\n.askgptauto status'
    );
  }

  return c.reply('Gunakan .askgptauto on / off / status');
};

F.askgptauto = F.chatgpt;

export function isChatgptAutoEnabled(accountId = 'default', chatJid = '') {
  const key = String(accountId || 'default');
  const jid = String(chatJid || '').trim();
  if (!jid) return false;

  const chats = db.chatgptAutoByAccount?.[key];

  return Boolean(
    chats &&
    typeof chats === 'object' &&
    chats[jid]?.enabled === true
  );
}


// ---------- OWNER SPAMCHAT ----------
const SPAM_DELAY = 200;
const SPAM_MAX = 200;
const SPAM_STATE = new Map();

F.spamchat = async (c) => {
  if (!(await needOwner(c))) return;

  const args = c.text.trim().split(/\s+/);
  const act = (args.shift() || '').toLowerCase();
  const content = args.join(' ').trim();
  const st = SPAM_STATE.get(c.jid);

  if (act === 'status') {
    return c.reply(st
      ? 'Spamchat ON\nTerkirim: ' + st.count + '/' + SPAM_MAX + '\nTeks: ' + st.text
      : 'Spamchat OFF');
  }

  if (act === 'off') {
    if (!st) return c.reply('Spamchat sudah OFF.');
    st.stop = true;
    return c.reply('Spamchat dihentikan.');
  }

  if (act !== 'on') {
    return c.reply('Gunakan:\n.spamchat on <teks>\n.spamchat off\n.spamchat status');
  }

  if (!content) return c.reply('Isi pesannya: .spamchat on <teks>');
  if (st) return c.reply('Sudah ON. Ketik .spamchat off dulu.');

  const state = { stop: false, count: 0, text: content };
  SPAM_STATE.set(c.jid, state);

  const toTs = (t) => (t && typeof t === 'object' && t.toNumber)
    ? t.toNumber()
    : (Number(t) || Math.floor(Date.now() / 1000));

  try {
    while (!state.stop && state.count < SPAM_MAX) {
      const sent = await c.sock.sendMessage(c.jid, { text: content });
      state.count++;
      if (sent?.key) {
        await c.sock.chatModify({
          deleteForMe: {
            deleteMedia: false,
            key: sent.key,
            timestamp: toTs(sent.messageTimestamp)
          }
        }, c.jid).catch(() => {});
      }
      await new Promise(r => setTimeout(r, SPAM_DELAY));
    }
  } catch (e) {
    await c.reply('Spamchat berhenti (error): ' + (e?.message || e)).catch(() => {});
  } finally {
    SPAM_STATE.delete(c.jid);
  }
};

export const FEATURES = F
