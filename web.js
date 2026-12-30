import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import QRCode from 'qrcode'

const ROOT = process.cwd()
const PUBLIC = path.join(ROOT, 'public')
const USERS_FILE = path.join(ROOT, 'web-users.json')
const PORTS = {
  regular: Number(process.env.WEB_PORT_REGULAR || 3030),
  business: Number(process.env.WEB_PORT_BUSINESS || 3031),
  admin: Number(process.env.WEB_PORT_ADMIN || 3032)
}
const HOST = process.env.WEB_HOST || '127.0.0.1'
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || ''
const ENABLE_TRY_CLOUDFLARE = process.env.CLOUDFLARE_TRY_TUNNEL !== '0'

const {
  webListAccounts,
  webListUserAccounts,
  webCreatePair,
  webGetUserPair,
  webUserAction,
  webAdminAction
} = await import('./multi.js')

const readUsers = () => {
  try {
    const data = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'))
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

let users = readUsers()

const saveUsers = () => {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2))
}

const hashPassword = (password, salt) =>
  crypto.scryptSync(password, salt, 64).toString('hex')

const hashToken = token =>
  crypto.createHash('sha256').update(token).digest('hex')

const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

const send = (res, code, data) => {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  })
  res.end(JSON.stringify(data))
}

const readBody = req => new Promise((resolve, reject) => {
  let body = ''
  req.on('data', chunk => {
    body += chunk
    if (body.length > 20000) {
      reject(new Error('Data terlalu besar'))
      req.destroy()
    }
  })
  req.on('end', () => {
    try {
      resolve(JSON.parse(body || '{}'))
    } catch {
      reject(new Error('Format data tidak valid'))
    }
  })
})

const getAdminAuthorized = req => {
  if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 32) return false
  const match = String(req.headers.authorization || '').match(/^Bearer (.+)$/)
  return !!match && safeEqual(match[1], ADMIN_TOKEN)
}

const getAuthUser = req => {
  const header = req.headers.authorization || ''
  const match = header.match(/^Bearer ([a-f0-9]{64})$/i)
  if (!match) return null

  const digest = hashToken(match[1])
  return users.find(u => safeEqual(u.tokenHash, digest)) || null
}

const validDevice = id =>
  typeof id === 'string' && /^u_[a-f0-9]{32}$/.test(id)

let resolveWebReady
globalThis.webReady = new Promise(resolve => {
  resolveWebReady = resolve
})

const authAttempts = new Map()
function makeServer(service) {
  return http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-frame-options', 'DENY')
  res.setHeader('referrer-policy', 'same-origin')
  const url = new URL(req.url, 'http://localhost')

  if (service === 'admin' && !url.pathname.startsWith('/api/admin/') && url.pathname !== '/') {
    res.writeHead(404)
    return res.end('Not found')
  }
  if (service !== 'admin' && url.pathname.startsWith('/api/admin/')) {
    res.writeHead(404)
    return res.end('Not found')
  }

  try {
    if (['/api/auth/register', '/api/auth/login', '/api/auth/reset-token'].includes(url.pathname)) {
      const now = Date.now()
      const key = req.socket.remoteAddress || 'unknown'
      const record = authAttempts.get(key) || { start: now, count: 0 }
      if (now - record.start > 60_000) { record.start = now; record.count = 0 }
      record.count++
      authAttempts.set(key, record)
      if (record.count > 20) return send(res, 429, { error: 'Terlalu banyak percobaan. Coba lagi dalam satu menit.' })
    }

    // REGISTRASI
    if (req.method === 'POST' && url.pathname === '/api/auth/register') {
      const { username, password } = await readBody(req)

      if (typeof username !== 'string' ||
          !/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
        return send(res, 400, {
          error: 'Username harus 3-20 karakter: huruf, angka, atau underscore.'
        })
      }

      if (typeof password !== 'string' ||
          password.length < 8 || password.length > 128) {
        return send(res, 400, {
          error: 'Password harus memiliki 8-128 karakter.'
        })
      }

      if (users.some(u =>
        u.username.toLowerCase() === username.toLowerCase()
      )) {
        return send(res, 409, { error: 'Username sudah digunakan.' })
      }

      const salt = crypto.randomBytes(16).toString('hex')
      const token = crypto.randomBytes(32).toString('hex')

      const user = {
        id: 'u_' + crypto.randomBytes(16).toString('hex'),
        username,
        salt,
        hash: hashPassword(password, salt),
        tokenHash: hashToken(token),
        createdAt: new Date().toISOString()
      }

      users.push(user)
      saveUsers()

      return send(res, 201, {
        ok: true,
        username: user.username,
        token
      })
    }

    // LOGIN MENGGUNAKAN TOKEN
    if (req.method === 'POST' && url.pathname === '/api/auth/login') {
      const { token } = await readBody(req)

      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
        return send(res, 401, { error: 'Token tidak valid.' })
      }

      const user = users.find(u =>
        safeEqual(u.tokenHash, hashToken(token))
      )

      if (!user) {
        return send(res, 401, { error: 'Token salah atau sudah direset.' })
      }

      return send(res, 200, {
        ok: true,
        user: { id: user.id, username: user.username }
      })
    }

    // IDENTITAS AKUN
    if (req.method === 'GET' && url.pathname === '/api/auth/me') {
      const user = getAuthUser(req)
      if (!user) return send(res, 401, { error: 'Silakan login kembali.' })

      return send(res, 200, {
        user: { id: user.id, username: user.username }
      })
    }

    // RESET TOKEN
    if (req.method === 'POST' && url.pathname === '/api/auth/reset-token') {
      const { username, password } = await readBody(req)

      if (typeof username !== 'string' ||
          typeof password !== 'string') {
        return send(res, 400, { error: 'Data akun tidak lengkap.' })
      }

      const user = users.find(u =>
        u.username.toLowerCase() === username.toLowerCase()
      )

      if (!user ||
          !safeEqual(user.hash, hashPassword(password, user.salt))) {
        return send(res, 401, { error: 'Username atau password salah.' })
      }

      const token = crypto.randomBytes(32).toString('hex')
      user.tokenHash = hashToken(token)
      saveUsers()

      return send(res, 200, {
        ok: true,
        username: user.username,
        token,
        message: 'Token baru dibuat. Token lama sudah tidak berlaku.'
      })
    }

    // Semua endpoint pengelolaan admin memerlukan token server yang terpisah.
    if (url.pathname.startsWith('/api/admin/')) {
      if (service !== 'admin') return send(res, 404, { error: 'Tidak ditemukan.' })
      if (!getAdminAuthorized(req)) {
        return send(res, 401, { error: 'Token admin tidak valid atau belum dikonfigurasi.' })
      }
        if (req.method === 'GET' && url.pathname === '/api/admin/accounts') {
          return send(res, 200, { accounts: webListAccounts() })
        }

        if (req.method === 'POST' && url.pathname === '/api/admin/action') {
          const { id, action, value } = await readBody(req)
          await webAdminAction(id, action, value)
          return send(res, 200, { ok: true })
        }

      return send(res, 404, { error: 'API admin tidak ditemukan.' })
    }

    if (service === 'admin') {
      const file = path.join(PUBLIC, 'admin.html')
      if (!fs.existsSync(file)) return send(res, 404, { error: 'admin.html tidak ditemukan.' })
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(fs.readFileSync(file))
    }

    // SEMUA API BOT DI BAWAH INI WAJIB LOGIN
    if (url.pathname.startsWith('/api/')) {
      const user = getAuthUser(req)
      if (!user) {
        return send(res, 401, { error: 'Token tidak valid. Silakan login.' })
      }

      if (req.method === 'GET' && url.pathname === '/api/bots') {
        return send(res, 200, {
          accounts: webListUserAccounts(user.id, service),
          limit: 6
        })
      }

      if (req.method === 'POST' && url.pathname === '/api/pair') {
        const { mode, phone } = await readBody(req)
        const result = await webCreatePair(mode, phone || '', user.id, service)
        return send(res, 201, result)
      }

      if (req.method === 'GET' && url.pathname.startsWith('/api/pair/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/pair/'.length))
        const pair = webGetUserPair(id, user.id, service)

        if (!pair) {
          return send(res, 404, { error: 'Sesi pairing tidak ditemukan.' })
        }

        if (pair.qr) pair.qrImage = await QRCode.toDataURL(pair.qr)
        return send(res, 200, pair)
      }

      if (req.method === 'POST' && url.pathname === '/api/bots/action') {
        const { id, action } = await readBody(req)
        await webUserAction(id, action, user.id, service)
        return send(res, 200, { ok: true })
      }

      return send(res, 404, { error: 'API tidak ditemukan.' })
    }

    // Hanya halaman utama yang boleh diakses sebagai file statis. Ini mencegah
    // file backup HTML di folder public ikut terpublikasi.
    if (url.pathname !== '/') {
      res.writeHead(404)
      return res.end('Not found')
    }
    const file = path.join(PUBLIC, 'index.html')
    if (!fs.existsSync(file)) return send(res, 404, { error: 'index.html tidak ditemukan.' })
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    const html = fs.readFileSync(file, 'utf8').replace(
      '</head>',
      `<script>window.WABOT_SERVICE=${JSON.stringify(service)};</script>\n</head>`
    )
    res.end(html)

  } catch (error) {
    if (!res.headersSent) {
      send(res, 400, { error: error.message || 'Kesalahan server.' })
    }
  }
  })
}

if (Object.values(PORTS).some(port =>
  !Number.isInteger(port) || port < 1 || port > 65535
)) {
  throw new Error('Semua port web harus berupa angka 1-65535.')
}
if (new Set(Object.values(PORTS)).size !== 3) {
  throw new Error('Port WA Biasa, WA Business, dan Admin harus berbeda.')
}
if (ADMIN_TOKEN && ADMIN_TOKEN.length < 32) {
  throw new Error('ADMIN_TOKEN harus memiliki minimal 32 karakter.')
}

const services = ['regular', 'business', 'admin']
const servers = Object.fromEntries(
  services.map(service => [service, makeServer(service)])
)
const localHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST
const urls = Object.fromEntries(
  services.map(service => [service, `http://${localHost}:${PORTS[service]}`])
)

await Promise.all(services.map(service => new Promise((resolve, reject) => {
  const server = servers[service]
  server.once('error', reject)
  server.listen(PORTS[service], HOST, () => {
    server.removeListener('error', reject)
    console.log(`Web ${service} aktif di ${HOST}:${PORTS[service]}`)
    resolve()
  })
})))

function startTunnel(service) {
  const localUrl = urls[service]
  return new Promise(resolve => {
    let settled = false
    let tunnel
    const finish = value => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      urls[service] = value
      resolve(value)
    }
    const timeout = setTimeout(() => {
      console.error(`[Cloudflare ${service}] URL belum diterima dalam 25 detik; memakai URL lokal.`)
      finish(localUrl)
    }, 25000)

    try {
      tunnel = spawn('cloudflared', [
        'tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORTS[service]}`
      ], { stdio: ['ignore', 'pipe', 'pipe'] })

      const handle = chunk => {
        const match = chunk.toString().match(/https:\/\/(?!api\.)([a-z0-9-]+)\.trycloudflare\.com/i)
        if (match) {
          console.log(`[Cloudflare ${service}] ${match[0]}`)
          finish(match[0])
        }
      }
      tunnel.stdout.on('data', handle)
      tunnel.stderr.on('data', handle)
      tunnel.on('error', error => {
        console.error(`[Cloudflare ${service}] ${error.message}`)
        finish(localUrl)
      })
      tunnel.on('exit', code => {
        if (!settled) {
          console.error(`[Cloudflare ${service}] berhenti (kode ${code}).`)
          finish(localUrl)
        }
      })
    } catch (error) {
      console.error(`[Cloudflare ${service}] ${error.message}`)
      finish(localUrl)
    }
  })
}

if (!ADMIN_TOKEN) {
  console.warn('ADMIN_TOKEN belum disetel; API admin tidak dapat digunakan.')
}

if (ENABLE_TRY_CLOUDFLARE) {
  console.log('Membuat tiga Cloudflare Quick Tunnel...')
  await Promise.all(services.map(startTunnel))
}

globalThis.webUrls = urls
globalThis.botPublicUrl = urls.regular
globalThis.webReady = Promise.resolve(urls)

console.log('\n===== TIGA URL WABOT =====')
console.log('WA Biasa   : ' + urls.regular)
console.log('WA Business: ' + urls.business)
console.log('Admin      : ' + urls.admin)
console.log('==========================\n')
