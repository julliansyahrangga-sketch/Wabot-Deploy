import fs from 'fs'

let ok = true
const warn = (m) => { console.log('PERINGATAN: ' + m); ok = false }

// ---------- index.js ----------
let s = fs.readFileSync('index.js', 'utf8')
if (s.includes("from './features.js'")) {
  console.log('index.js sudah di-upgrade, dilewati.')
} else {
  const rep = (name, a, b) => {
    if (!s.includes(a)) return warn('bagian "' + name + '" tidak ditemukan di index.js')
    s = s.replace(a, () => b)
  }

  s = "import { FEATURES, makeCtx, onMessage, onGroupUpdate, imageSearch } from './features.js'\n" + s

  // hook pesan biasa (game, afk, antilink, respon, banned, mute)
  rep('hook pesan',
    "  if (!body.startsWith(PREFIX)) return\n",
    "  if (await onMessage(sock, m, body).catch(() => false)) return\n  if (!body.startsWith(PREFIX)) return\n")

  // fitur baru
  rep('default switch',
    "        if (ALL_CMDS.has(cmd)) return reply(",
    "        if (FEATURES[cmd]) return await FEATURES[cmd](makeCtx(sock, m, cmd, text))\n        if (ALL_CMDS.has(cmd)) return reply(")

  // aireset
  rep('aireset',
    "      case 'ping':",
    "      case 'aireset':\n        history.delete(jid)\n        return reply('✅ Riwayat chat AI direset.')\n      case 'ping':")

  // sambutan grup
  rep('group update',
    "    s.ev.on('messages.upsert', ({ messages, type }) => {",
    "    s.ev.on('group-participants.update', (ev) => onGroupUpdate(s, ev).catch(() => {}))\n    s.ev.on('messages.upsert', ({ messages, type }) => {")

  // pinterest -> Google Images
  const s2 = s.replace(/async function pinterest\(q\) \{[\s\S]*?\n\}\n/, () => 'const pinterest = imageSearch\n')
  if (s2 === s) warn('fungsi pinterest tidak ditemukan')
  s = s2
  rep('slice pinterest', '(await pinterest(text)).slice(0, 5)', '(await pinterest(text)).slice(0, 15)')
  rep('loop pinterest',
    "        for (const u of urls) await sock.sendMessage(jid, { image: { url: u } })\n",
    "        let sent = 0\n" +
    "        for (const u of urls) {\n" +
    "          if (sent >= 5) break\n" +
    "          try {\n" +
    "            const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0' } })\n" +
    "            if (!r.ok) continue\n" +
    "            const b = Buffer.from(await r.arrayBuffer())\n" +
    "            if (b.length < 2000) continue\n" +
    "            await sock.sendMessage(jid, { image: b })\n" +
    "            sent++\n" +
    "          } catch {}\n" +
    "        }\n" +
    "        if (sent === 0) await reply('Gagal mengunduh gambar.')\n")

  if (ok) fs.writeFileSync('index.js', s)
}

// ---------- menu.js ----------
let m = fs.readFileSync('menu.js', 'utf8')
if (m.includes("from './features.js'")) {
  console.log('menu.js sudah di-upgrade, dilewati.')
} else {
  const m2 = m.replace(/const ACTIVE = new Set\(\[[^\]]*\]\)/, () =>
    "const ACTIVE = new Set([...Object.keys(FEATURES), 'saudio', 'brat', 'bratgif', 'pinterest', 'chatai', 'ping', 'runtime', 'owner', 'aireset'])")
  if (m2 === m) warn('daftar ACTIVE tidak ditemukan di menu.js')
  else if (ok) fs.writeFileSync('menu.js', "import { FEATURES } from './features.js'\n" + m2)
}

console.log(ok ? 'OK' : 'GAGAL: ada bagian yang tidak cocok, kirim pesan ini ke Claude.')
if (!ok) process.exit(1)
