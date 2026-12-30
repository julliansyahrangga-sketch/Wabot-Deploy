import { Browsers as __RvoBrowsers } from '@whiskeysockets/baileys'
const ANDROID_BROWSER = () => {
  try {
    const b = __RvoBrowsers.android('Chrome')
    return b
  } catch {
    return ['Ubuntu', 'Chrome', '20.0.04']
  }
}
import fs from 'fs'
import path from 'path'
import readline from 'readline'
import qrcode from 'qrcode-terminal'
import QRCode from 'qrcode'
import pino from 'pino'
import { createMessageDeduper, createMessageShapeTracker, dispatchIncomingMessage, isSaudioMessage, registerMessageUpsertTrace } from './message-safety.js'
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestWaWebVersion,
} from '@whiskeysockets/baileys'

const DBFILE = 'accounts.json'
const active = new Map()
const webPairs = new Map()
let messageHandler = null
const processedMessages = createMessageDeduper({ maxEntries: 10000, ttlMs: 24 * 60 * 60 * 1000 })
let groupHandler = null

function loadAccounts() {
  let data
  try {
    data = JSON.parse(fs.readFileSync(DBFILE, 'utf8'))
  } catch {
    data = null
  }

  if (!data || !Array.isArray(data.accounts)) {
    data = {
      accounts: [{
        id: 'account-01',
        role: 'owner',
        sessionDir: 'session',
        mode: null,
        phone: '',
        phoneNumber: '',
        autostart: true,
        status: 'stopped',
      }],
    }
    fs.writeFileSync(DBFILE, JSON.stringify(data, null, 2))
  }

  return data
}

let database = loadAccounts()

function saveAccounts() {
  fs.writeFileSync(DBFILE, JSON.stringify(database, null, 2))
}

function ask(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    })
    rl.question(question, answer => {
      rl.close()
      resolve(answer.trim())
    })
  })
}

function getAccount(id) {
  return database.accounts.find(a => a.id === id)
}

function listAccounts() {
  console.log('\n============== DAFTAR AKUN ==============')
  if (!database.accounts.length) console.log('Belum ada akun.')
  database.accounts.forEach((a, i) => {
    const live = active.has(a.id)
    const number = a.phoneNumber || 'Belum tertaut'
    console.log(`${i + 1}. ${a.name || number}`)
    console.log(`   Role: ${a.role.toUpperCase()} | Status: ${live ? 'ON' : 'OFF'}`)
    console.log(`   Nomor: ${number}`)
    console.log(`   ID: ${a.id}`)
  })
  console.log('=========================================\n')
}

async function chooseLogin(a) {
  console.log(`\n=== LOGIN ${a.id} ===`)
  console.log('1. Pairing PIN')
  console.log('2. Scan QR')

  while (true) {
    const choice = await ask('Pilih metode (1/2): ')

    if (choice === '1') {
      a.mode = 'pair'
      a.phone = ''
      while (a.phone.length < 8) {
        a.phone = (await ask('Nomor WhatsApp (contoh 628123456789): '))
          .replace(/\D/g, '')
      }
      saveAccounts()
      return
    }

    if (choice === '2') {
      a.mode = 'qr'
      a.phone = ''
      saveAccounts()
      return
    }

    console.log('Pilihan tidak valid.')
  }
}

async function connectAccount(a, webPair = null) {
  if (active.has(a.id)) {
    console.log(`${a.id} sudah berjalan.`)
    return
  }

  if (!fs.existsSync(a.sessionDir)) {
    fs.mkdirSync(a.sessionDir, { recursive: true })
  }

  const { state, saveCreds } =
    await useMultiFileAuthState(a.sessionDir)

  a.pairingPending = !state.creds.me
  if (!state.creds.me && !a.mode) {
    if (webPair) {
      a.mode = webPair.mode
      a.phone = webPair.phone || ''
      saveAccounts()
    } else {
      await chooseLogin(a)
    }
  }

  const { version } = await fetchLatestWaWebVersion()

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ANDROID_BROWSER(),
  })

  const entry = {
    sock,
    saving: Promise.resolve(),
    pairAsked: false,
    qrShown: false,
    stopping: false,
    webPair,
  }

  active.set(a.id, entry)
  a.pairingPending = !state.creds.me
  a.status = 'connecting'
  a.autostart = true
  saveAccounts()

  sock.ev.on('creds.update', () => {
    entry.saving = entry.saving
      .then(() => saveCreds())
      .catch(err => console.log('Gagal menyimpan kredensial:', err.message))
  })

  sock.ev.on('connection.update', async update => {
    if (active.get(a.id) !== entry) return

    const {
      connection,
      lastDisconnect,
      qr,
      isNewLogin,
    } = update

    if (connection === 'connecting') {
      a.status = 'connecting'
      saveAccounts()
      console.log(`[${a.id}] Menghubungkan ke WhatsApp...`)
    }

    if (qr && !state.creds.me) {
      if (entry.webPair) {
        entry.webPair.status = 'waiting'
        if (a.mode === 'pair' && !entry.pairAsked) {
          entry.pairAsked = true
          try {
            const code = await sock.requestPairingCode(a.phone)
            entry.webPair.code = code.match(/.{1,4}/g).join('-')
            entry.webPair.status = 'code'
          } catch (err) {
            entry.webPair.status = 'error'
            entry.webPair.error = err.message
          }
        } else if (a.mode === 'qr') {
          entry.webPair.qr = qr
          entry.webPair.status = 'qr'
        }
      } else if (a.mode === 'pair' && !entry.pairAsked) {
        entry.pairAsked = true
        try {
          const code = await sock.requestPairingCode(a.phone)
          console.log(`\n[${a.id}] KODE PAIRING: ${code.match(/.{1,4}/g).join('-')}`)
          console.log('WhatsApp > Perangkat tertaut > Tautkan perangkat > Nomor telepon saja\n')
        } catch (err) {
          console.log(`[${a.id}] Gagal meminta kode: ${err.message}`)
        }
      } else if (a.mode === 'qr' && !entry.qrShown) {
        entry.qrShown = true
        console.log(`\n[${a.id}] Scan QR ini. Jika kedaluwarsa, matikan lalu hidupkan akun untuk membuat QR baru:`)
        qrcode.generate(qr, { small: true })
      }
    }

    if (isNewLogin) {
      console.log(`[${a.id}] Perangkat berhasil dibaca, memverifikasi...`)
    }

    if (connection === 'open') {
      a.status = 'online'
      if (entry.webPair) entry.webPair.status = 'online'
      a.pairingPending = false
      const rawNumber = String(sock.user?.id || '').split(':')[0].split('@')[0]
      if (rawNumber) a.phoneNumber = rawNumber
      a.mode = null
      a.phone = ''
      saveAccounts()
      console.log(`\n✅ ${a.id} ONLINE | ${a.phoneNumber || 'Nomor tidak terbaca'} | Role: ${a.role.toUpperCase()}`)
    }

    if (connection === 'close') {
      if (active.get(a.id) !== entry || entry.stopping) return

      active.delete(a.id)
      if (entry.webPair && entry.webPair.status !== 'online') {
        entry.webPair.status = 'disconnected'
      }
      a.status = 'offline'
      await entry.saving.catch(() => {})
      saveAccounts()

      const code = lastDisconnect?.error?.output?.statusCode
      console.log(`[${a.id}] Koneksi terputus (kode: ${code ?? 'tidak diketahui'}).`)

      if (code === DisconnectReason.loggedOut) {
        a.status = 'needs-login'
        a.autostart = false
        a.mode = null
        a.phone = ''
        saveAccounts()
        console.log(`⚠️ ${a.id} logout. Sesi perlu ditautkan ulang.`)
        return
      }

      console.log(`⚠️ ${a.id} terputus. Mencoba menyambungkan ulang...`)
      a.status = 'reconnecting'
      saveAccounts()

      const delay = code === DisconnectReason.restartRequired ? 500 : 3000
      setTimeout(() => {
        if (a.autostart && !active.has(a.id)) {
          connectAccount(a).catch(err =>
            console.log(`[${a.id}] ${err.message}`)
          )
        }
      }, delay)
    }
  })

  sock.ev.on('group-participants.update', ev => {
    if (active.get(a.id) !== entry) return
    if (groupHandler) Promise.resolve(groupHandler(sock, ev)).catch(() => {})
  })

  const messageShapeTracker = createMessageShapeTracker()
  const logSaudioShape = (event, _message, details) => {
    if (process.env.WABOT_DEBUG === '1') console.log(`[SAUDIO TRACE] ${JSON.stringify({ event, ...details })}`)
  }
  // Registered before the command listener: snapshot the Baileys event object before app processing.
  registerMessageUpsertTrace(sock.ev, messageShapeTracker, logSaudioShape)
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (active.get(a.id) !== entry || type !== 'notify') return
    for (const m of messages) {
      const messageId = m.key?.id
      if (!messageId) continue
      if (processedMessages.hasOrAdd(a.id, m)) continue

      if (messageHandler) Promise.resolve(dispatchIncomingMessage(messageHandler, sock, m, a.id, message => {
        if (isSaudioMessage(message)) {
          const trace = messageShapeTracker.compare(message)
          if (process.env.WABOT_DEBUG === '1') console.log(`[SAUDIO TRACE] ${JSON.stringify({ event: 'handler-entry', ...trace })}`)
        }
      })).catch(err =>
        console.log(`[${a.id}] Pesan error: ${err.message}`)
      )
    }
  })
}

async function startAccount(a, webPair = null) {
  if (!a) {
    console.log('Akun tidak ditemukan.')
    return
  }

  try {
    await connectAccount(a, webPair)
  } catch (err) {
    a.status = 'error'
    saveAccounts()
    console.log(`Gagal menjalankan ${a.id}: ${err.message}`)
  }
}

async function stopAccount(a) {
  if (!a) return console.log('Akun tidak ditemukan.')

  const entry = active.get(a.id)
  a.autostart = false
  a.status = 'stopped'
  saveAccounts()

  if (entry) {
    entry.stopping = true
    active.delete(a.id)
    try {
      entry.sock.end(new Error('Stopped by account manager'))
    } catch {}
  }

  console.log(`⏹️ ${a.id} dihentikan. Sesi tetap disimpan.`)
}

async function logoutAccount(a) {
  if (!a) return console.log('Akun tidak ditemukan.')

  const entry = active.get(a.id)
  a.autostart = false
  a.status = 'logged-out'
  saveAccounts()

  if (entry) {
    entry.stopping = true
    active.delete(a.id)
    try {
      await entry.sock.logout()
    } catch {}
  }

  console.log(`🔌 ${a.id} diputus dari WhatsApp. Folder sesi belum dihapus.`)
}

async function deleteSession(a) {
  if (!a) return console.log('Akun tidak ditemukan.')

  const confirm = (await ask(
    'Hapus permanen akun ' + a.id + '? (s = hapus / b = batal): '
  )).toLowerCase()

  if (confirm !== 's') {
    console.log('Dibatalkan.')
    return
  }

  if (a.role === 'owner' && database.accounts.filter(x => x.role === 'owner').length <= 1) {
    console.log('Akun owner terakhir tidak bisa dihapus. Ubah role atau tambahkan owner lain terlebih dahulu.')
    return
  }

  await stopAccount(a)
  fs.rmSync(a.sessionDir, { recursive: true, force: true })

  database.accounts = database.accounts.filter(x => x.id !== a.id)
  saveAccounts()

  console.log('Akun ' + a.id + ', folder sesi, dan datanya telah dihapus permanen.')
}
async function deleteAllAccounts() {
  const confirm = (await ask(
    'PERINGATAN: Hapus SEMUA akun beserta sesi dan datanya? (s = hapus semua / b = batal): '
  )).toLowerCase()

  if (confirm !== 's') {
    console.log('Dibatalkan.')
    return
  }

  for (const a of [...database.accounts]) {
    await stopAccount(a)
    fs.rmSync(a.sessionDir, { recursive: true, force: true })
    webPairs.delete(a.id)
  }

  database.accounts = []
  saveAccounts()
  console.log('Semua akun, sesi, dan data akun berhasil dihapus permanen.')
}

async function deleteAccountMenu() {
  console.log('\\n========== HAPUS AKUN ==========')
  console.log('Masukkan nomor akun untuk menghapus satu akun.')
  console.log('s. Hapus SEMUA akun secara permanen')
  console.log('b. Kembali')
  console.log('================================')

  listAccounts()
  const choice = (await ask('Pilih nomor akun / s / b: ')).trim().toLowerCase()

  if (choice === 'b') return
  if (choice === 's') return deleteAllAccounts()

  if (!/^\\d+$/.test(choice)) {
    console.log('Pilihan tidak valid.')
    return
  }

  const index = Number(choice) - 1
  const account = database.accounts[index]

  if (!account) {
    console.log('Nomor akun tidak ditemukan.')
    return
  }

  await deleteSession(account)
}

async function addAccount() {

  const number = database.accounts.length + 1
  const id = `account-${String(number).padStart(2, '0')}`

  const name = await ask('Nama akun: ')
  if (!name) {
    console.log('Nama akun tidak boleh kosong.')
    return
  }

  const role = await ask('Role akun baru (owner/admin/guest) [guest]: ')
  const selectedRole = ['owner', 'admin', 'guest'].includes(role.toLowerCase())
    ? role.toLowerCase()
    : 'guest'

  const a = {
    id,
    name,
    role: selectedRole,
    sessionDir: path.join('sessions', id),
    mode: null,
    phone: '',
    phoneNumber: '',
    autostart: true,
    status: 'stopped',
  }

  database.accounts.push(a)
  saveAccounts()

  console.log(`Akun ${id} dibuat dengan role ${selectedRole}.`)
  await chooseLogin(a)
  await startAccount(a)
}

async function customizeOwnerText() {
  const file = path.join(process.cwd(), 'owner-text.txt')
  const lines = []

  console.log('\nKUSTOMISASI JAWABAN .owner')
  console.log('Ketik teks jawaban. Enter membuat baris baru.')
  console.log('Ketik 1 pada baris tersendiri lalu Enter untuk menyimpan.')
  console.log('--- MULAI TULIS ---')

  return new Promise(resolve => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    })

    rl.on('line', line => {
      if (line.trim() === '1') {
        const value = lines.join('\n').trim()
        if (!value) {
          console.log('Teks kosong; belum disimpan.')
        } else {
          fs.writeFileSync(file, value + '\n', 'utf8')
          console.log('Teks jawaban .owner berhasil disimpan.')
        }
        rl.close()
        resolve()
        return
      }

      lines.push(line)
    })
  })
}

async function changeAccountName(a) {
  if (!a) return console.log('Akun tidak ditemukan.')

  console.log(`Nama sekarang: ${a.name || a.phoneNumber || a.id}`)
  const name = await ask('Nama baru: ')
  if (!name) {
    console.log('Nama tidak boleh kosong; nama tidak diubah.')
    return
  }

  a.name = name
  saveAccounts()
  console.log(`Nama akun ${a.id} diubah menjadi: ${a.name}`)
}

async function changeRole(a) {
  if (!a) return console.log('Akun tidak ditemukan.')

  console.log('Role: owner / admin / guest')
  const role = (await ask('Role baru: ')).toLowerCase()

  if (!['owner', 'admin', 'guest'].includes(role)) {
    console.log('Role tidak valid.')
    return
  }

  if (a.role === 'owner' && role !== 'owner') {
    const owners = database.accounts.filter(x => x.role === 'owner')
    if (owners.length <= 1) {
      console.log('Tidak bisa menurunkan satu-satunya akun Owner.')
      return
    }
  }

  a.role = role
  saveAccounts()
  console.log(`${a.id} sekarang memiliki role ${role}.`)
}

async function chooseAccount() {
  listAccounts()
  const value = await ask('Pilih nomor urut akun: ')
  const index = Number(value) - 1
  if (!Number.isInteger(index) || index < 0) {
    console.log('Nomor urut tidak valid.')
    return null
  }
  return database.accounts[index] || null
}

async function startManager(options, { interactive = true } = {}) {
  messageHandler = options.handle
  groupHandler = options.onGroupUpdate

  process.on('unhandledRejection', err =>
    console.log('⚠️', err?.message || err)
  )

  console.log('\nRANGGACRYZ MULTI-ACCOUNT MANAGER')
  console.log('Memulihkan akun yang sebelumnya aktif...')

  for (const a of database.accounts) {
    const hasSession = fs.existsSync(path.join(a.sessionDir, 'creds.json'))
    if (a.autostart && hasSession) await startAccount(a)
  }

  // Mode service hanya memulihkan akun yang sudah tertaut, lalu membiarkan
  // event loop berjalan tanpa menunggu input terminal.
  if (!interactive) return

  while (true) {
    console.log('\n========== ACCOUNT MANAGER ==========')
    console.log('1. Daftar akun dan status')
    console.log('2. Tambah akun')
    console.log('3. Hidupkan akun')
    console.log('4. Matikan akun (sesi tetap ada)')
    console.log('5. Disconnect / logout WhatsApp')
    console.log('6. Hapus satu akun secara permanen')
    console.log('7. Ubah role akun')
    console.log('8. Hidupkan semua akun')
    console.log('9. Matikan semua akun')
    console.log('10. Tampilkan link Admin dan Bot Generator')
    console.log('11. Kustomisasi jawaban .owner')
    console.log('0. Keluar')
    console.log('=====================================')

    const choice = await ask('Pilih: ')

    if (choice === '0') {
      for (const a of database.accounts) {
        const entry = active.get(a.id)
        if (entry) {
          entry.stopping = true
          active.delete(a.id)
          try { entry.sock.end(new Error('Manager exit')) } catch {}
        }
      }
      break
    }

    if (choice === '1') listAccounts()
    else if (choice === '2') await addAccount()
    else if (choice === '3') await startAccount(await chooseAccount())
    else if (choice === '4') await stopAccount(await chooseAccount())
    else if (choice === '5') await logoutAccount(await chooseAccount())
    else if (choice === '6') await deleteAccountMenu()
    else if (choice === '7') await changeRole(await chooseAccount())
    else if (choice === '8') {
      for (const a of database.accounts) await startAccount(a)
    }
    else if (choice === '9') {
      for (const a of database.accounts) await stopAccount(a)
    }
    else if (choice === '10') {
      const url = (globalThis.botPublicUrl || '').replace(/\/$/, '')
      if (!url) {
        console.log('URL Cloudflare belum tersedia.')
      } else {
        console.log('\\n========== LINK WABOT ==========')
        console.log('BOT GENERATOR : ' + url + '/')
        console.log('ADMIN PANEL   : ' + url + '/panel-k7v9q2m4x8')
        console.log('================================')
      }
    }
    else if (choice === '11') await customizeOwnerText()
    else console.log('Pilihan tidak valid.')
  }
}



function webListAccounts() {
  return database.accounts.map(a => ({
    service: a.service || 'regular',
    id: a.id,
    role: a.role,
    phoneNumber: a.phoneNumber || '',
    status: active.has(a.id) ? 'online' : (a.status || 'stopped'),
    autostart: !!a.autostart,
    ownerUserId: a.ownerUserId || ''
  }))
}

function webListUserAccounts(userId, service = 'regular') {
  return database.accounts
    .filter(a => a.ownerUserId === userId && (a.service || 'regular') === service)
    .map(a => ({
      id: a.id,
      phoneNumber: a.phoneNumber || '',
      status: active.has(a.id) ? 'online' : (a.status || 'stopped'),
      mode: a.mode || ''
    }))
}

async function webCreatePair(mode, phone = '', userId = '', service = 'regular') {
  if (!['regular', 'business'].includes(service))
    throw new Error('Layanan tidak valid.')

  if (!userId || !/^u_[a-f0-9]{32}$/.test(userId))
    throw new Error('Identitas pengguna tidak valid.')

  const owned = database.accounts.filter(x => x.ownerUserId === userId && (x.service || 'regular') === service)
  if (owned.length >= 6)
    throw new Error('Maksimal 6 bot untuk satu akun.')

  if (!['qr', 'pair'].includes(mode))
    throw new Error('Metode tidak valid.')

  if (mode === 'pair' && !/^\d{8,15}$/.test(phone))
    throw new Error('Nomor WhatsApp harus 8-15 digit dengan kode negara.')

  const id = 'web-' + Date.now().toString(36)
  const a = {
    id,
    role: 'guest',
    ownerUserId: userId,
    service,
    sessionDir: path.join('sessions', id),
    mode,
    phone,
    phoneNumber: '',
    autostart: true,
    status: 'connecting',
    pairingPending: true
  }

  database.accounts.push(a)
  saveAccounts()

  const pair = {
    id, mode, phone,
    status: 'starting',
    qr: null,
    code: null,
    error: null
  }

  webPairs.set(id, pair)
  await startAccountWeb(a, pair)
  return { id }
}

async function startAccountWeb(a, pair) {
  try {
    await connectAccount(a, pair)
  } catch (e) {
    pair.status = 'error'
    pair.error = e.message
    a.status = 'error'
    saveAccounts()
  }
}

async function webUserAction(id, action, userId, service = 'regular') {
  const a = getAccount(id)
  if (!a) throw new Error('Bot tidak ditemukan.')
  if (!userId || a.ownerUserId !== userId || (a.service || 'regular') !== service)
    throw new Error('Akses ditolak.')

  if (action === 'start') return startAccount(a)
  if (action === 'stop') return stopAccount(a)

  if (action === 'delete-session') {
    await stopAccount(a)

    const dir = path.resolve(a.sessionDir)
    const base = path.resolve('sessions') + path.sep
    if (!dir.startsWith(base))
      throw new Error('Lokasi sesi tidak valid.')

    fs.rmSync(dir, { recursive: true, force: true })
    webPairs.delete(id)
    database.accounts = database.accounts.filter(x => x.id !== id)
    saveAccounts()
    return true
  }

  throw new Error('Aksi tidak dikenal.')
}

function webGetUserPair(id, userId, service = 'regular') {
  const a = getAccount(id)
  if (!a || a.ownerUserId !== userId || (a.service || 'regular') !== service) return null

  const p = webPairs.get(id)
  if (!p) return null

  return {
    id: p.id,
    status: p.status,
    code: p.code,
    qr: p.qr,
    error: p.error
  }
}

async function webAdminAction(id, action, value) {
  const a = getAccount(id)
  if (!a) throw new Error('Akun tidak ditemukan.')

  if (action === 'stop') return stopAccount(a)
  if (action === 'start') return startAccount(a)

  if (action === 'delete-session') {
    await stopAccount(a)
    if (a.sessionDir) {
      fs.rmSync(a.sessionDir, { recursive: true, force: true })
    }
    a.autostart = false
    a.status = 'logged-out'
    saveAccounts()
    return
  }

  if (action === 'role') {
    if (!['owner', 'admin', 'guest'].includes(value))
      throw new Error('Role tidak valid.')
    a.role = value
    saveAccounts()
    return
  }

  throw new Error('Aksi tidak dikenal.')
}

export {
  startManager,
  webListAccounts,
  webListUserAccounts,
  webCreatePair,
  webGetUserPair,
  webUserAction,
  webAdminAction
}
