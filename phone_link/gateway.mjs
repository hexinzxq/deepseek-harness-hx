/**
 * phone_link gateway: a small reverse proxy that lets one phone reach the local
 * `dsh web` server through a short pairing code instead of the launch token.
 *
 * Why this exists: `dsh web` prints a 43-character token URL and signs a 30-day
 * Cookie from it. Typing that on a phone is awkward, and an installed PWA has a
 * separate Cookie jar from the browser that signed in. This gateway holds the
 * token itself, prints a 6-digit code, and signs its own Cookie for whichever
 * context completes pairing — Safari, or the home-screen app afterwards.
 *
 * Usage:
 *   node phone_link/gateway.mjs --upstream http://127.0.0.1:3099 \
 *     --token <launch token> --host 192.168.31.160 --port 3080
 *
 * Options may also live in ~/.dsh-phone-link.json ({"upstream","token"}, mode 600).
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { connect as netConnect } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'

const CONFIG_PATH = join(homedir(), '.dsh-phone-link.json')
const SECRET_PATH = join(homedir(), '.dsh-phone-link', 'secret')
const DEVICES_PATH = join(homedir(), '.dsh-phone-link', 'devices.json')
const ACCESS_LOG = join(homedir(), '.dsh-phone-link', 'access.jsonl')
const ACCESS_LOG_MAX = 5 * 1024 * 1024
const COOKIE = 'plink'
const CODE_TTL_MS = 10 * 60 * 1000
const COOKIE_MAX_AGE_S = 90 * 24 * 60 * 60
const MAX_ATTEMPTS = 5
const LOCKOUT_MS = 60 * 1000

/** Read the environment the gateway needs, from flags first, then the config file. */
function readSettings(defaultConfig = CONFIG_PATH, requireHosts = true) {
  const { values } = parseArgs({
    options: {
      upstream: { type: 'string', default: 'http://127.0.0.1:3099' },
      token: { type: 'string' },
      host: { type: 'string', multiple: true },
      port: { type: 'string', default: '3080' },
      config: { type: 'string', default: defaultConfig },
      devices: { type: 'boolean', default: false },
      revoke: { type: 'string' },
      status: { type: 'boolean', default: false },
      'read-only': { type: 'boolean', default: false },
    },
  })
  let file = {}
  if (existsSync(values.config)) {
    try {
      file = JSON.parse(readFileSync(values.config, 'utf8'))
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      throw new Error(`${values.config} is not JSON: ${error.message}`)
    }
  }
  const upstream = new URL(file.upstream ?? values.upstream)
  const token = values.token ?? file.token
  if (typeof token !== 'string' || token.length < 16) {
    throw new Error('no launch token: pass --token or set "token" in ' + values.config)
  }
  const hosts = values.host ?? (typeof file.hosts === 'object' && file.hosts !== null ? file.hosts : [])
  if (requireHosts && hosts.length === 0) {
    throw new Error('no --host: bind one concrete address (dsh web refuses wildcard binds for this reason)')
  }
  for (const host of hosts) {
    if (host === '0.0.0.0' || host === '::') {
      throw new Error(`--host ${host} is a wildcard; pass one address per listener instead`)
    }
  }
  const readOnly = values['read-only'] === true || file.readOnly === true
  const port = Number(file.port ?? values.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`--port must be 1-65535, got ${values.port}`)
  }
  return { upstream, token, hosts, port, readOnly }
}

/** Load the Cookie-signing secret, creating it on first run. */
function readSecret() {
  if (!existsSync(SECRET_PATH)) {
    mkdirSync(join(homedir(), '.dsh-phone-link'), { recursive: true })
    writeFileSync(SECRET_PATH, randomBytes(32).toString('base64url'), { mode: 0o600 })
  }
  return readFileSync(SECRET_PATH, 'utf8').trim()
}

/** Read the paired-device registry, empty on first run. */
function readDevices(path = DEVICES_PATH) {
  if (!existsSync(path)) return { devices: {} }
  const parsed = JSON.parse(readFileSync(path, 'utf8'))
  const devices = typeof parsed?.devices === 'object' && parsed.devices !== null ? parsed.devices : {}
  return { devices }
}

/** Persist the registry; the file names devices, so it stays 0600. */
function writeDevices(registry, path = DEVICES_PATH) {
  mkdirSync(join(homedir(), '.dsh-phone-link'), { recursive: true })
  writeFileSync(path, JSON.stringify(registry, null, 2), { mode: 0o600 })
}

/**
 * Append one JSON line per proxied request. The phone holds no data of its own,
 * so this file is the only record of what it did through the gateway.
 */
function appendAccess(line, path = ACCESS_LOG) {
  try {
    mkdirSync(join(homedir(), '.dsh-phone-link'), { recursive: true })
    if (existsSync(path) && statSync(path).size > ACCESS_LOG_MAX) writeFileSync(path, '', { mode: 0o600 })
    appendFileSync(path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
  } catch {
    // A full disk must not take the proxy down; the request still answers.
  }
}

/** Sign a Cookie value so a phone cannot forge one by guessing. */
function sign(secret, value) {
  return createHmac('sha256', secret).update(value).digest('base64url')
}

/** Build a Cookie payload naming the device and when it was issued, plus a signature. */
function issueCookie(secret, id) {
  const issued = Date.now().toString(36)
  return `${id}.${issued}.${sign(secret, `${id}.${issued}`)}`
}

/**
 * Accept a Cookie payload only when its signature matches, it is young enough,
 * and the device is still in the registry — deleting the entry is the revoke.
 */
function verifyCookie(secret, raw, devices = null) {
  const [id, issued, mac] = raw.split('.')
  if (id === undefined || issued === undefined || mac === undefined) return false
  if (devices !== null && devices[id] === undefined) return false
  const expected = Buffer.from(sign(secret, `${id}.${issued}`))
  const actual = Buffer.from(mac)
  if (expected.length !== actual.length) return false
  if (!timingSafeEqual(expected, actual)) return false
  const age = Date.now() - parseInt(issued, 36)
  return Number.isFinite(age) && age >= 0 && age <= COOKIE_MAX_AGE_S * 1000
}

/** Parse one `Cookie` header into a lookup. */
function cookies(header) {
  const found = {}
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at === -1) continue
    found[part.slice(0, at).trim()] = part.slice(at + 1).trim()
  }
  return found
}

/** The pairing page: one field, one button, no JavaScript framework. */
function pairPage(message = '') {
  const note = message === '' ? '' : `<p class="note">${message}</p>`
  return `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>配对这个手机</title>
<style>
  :root { color-scheme: light dark; --ink: #16181d; --bg: #f7f7f5; --line: #d8d8d2; --accent: #1f6feb; }
  @media (prefers-color-scheme: dark) { :root { --ink: #e8e8e4; --bg: #16181d; --line: #33363d; } }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: var(--bg); color: var(--ink);
         font: 16px/1.5 -apple-system, "PingFang SC", sans-serif; padding: 24px; }
  form { width: min(100%, 22rem); display: grid; gap: 12px; }
  h1 { font-size: 1.25rem; margin: 0 0 4px; }
  p { margin: 0; opacity: .8; font-size: .9rem; }
  input { font-size: 1.5rem; letter-spacing: .4em; text-align: center; padding: .6rem; border: 1px solid var(--line);
          border-radius: 12px; background: transparent; color: inherit; }
  button { font-size: 1rem; padding: .8rem; border: 0; border-radius: 12px; background: var(--accent); color: #fff; }
  .note { color: #b42318; opacity: 1; }
  code { font-size: 1.1rem; }
</style>
<form method="post" action="/pair">
  <h1>配对这个手机</h1>
  <p>在这台 Mac 的终端里看 6 位配对码，10 分钟内有效。</p>
  ${note}
  <input name="code" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" required>
  <button type="submit">配对</button>
</form>
`
}

/** Proxy one HTTP exchange to the upstream, adding the stored sign-in Cookie. */
function proxyHttp(settings, upstreamCookie, req, res) {
  const target = `${settings.upstream.protocol}//${settings.upstream.host}`
  const headers = { ...req.headers, cookie: mergeCookies(req.headers.cookie, upstreamCookie) }
  delete headers.host
  const upstreamReq = httpRequest(
    { host: settings.upstream.hostname, port: settings.upstream.port, path: req.url, method: req.method, headers },
    (upstreamRes) => {
      const out = { ...upstreamRes.headers }
      delete out['set-cookie']
      res.writeHead(upstreamRes.statusCode ?? 502, out)
      upstreamRes.pipe(res)
    },
  )
  upstreamReq.on('error', (error) => {
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
    res.end(`upstream ${target} failed: ${error.message}\n`)
  })
  req.pipe(upstreamReq)
}

/** Keep the phone's own Cookie and attach the upstream sign-in Cookie beside it. */
function mergeCookies(clientCookie, upstreamCookie) {
  return [clientCookie, upstreamCookie].filter((part) => part !== undefined && part !== '').join('; ')
}

/** Reach the upstream once as a browser would, to obtain its sign-in Cookie. */
async function signInUpstream(settings) {
  const url = new URL('/', settings.upstream)
  url.searchParams.set('token', settings.token)
  const response = await fetch(url, { redirect: 'manual' })
  const setCookie = response.headers.getSetCookie?.() ?? []
  const pairs = setCookie.map((line) => line.split(';')[0]).filter((pair) => pair !== '')
  if (pairs.length === 0) {
    throw new Error(`upstream did not sign in (HTTP ${response.status}); is the token current?`)
  }
  return pairs.join('; ')
}

/** Pipe a WebSocket upgrade to the upstream without rewriting the handshake. */
function proxyUpgrade(settings, upstreamCookie, req, socket, head) {
  const headers = {
    ...req.headers,
    host: settings.upstream.host,
    cookie: mergeCookies(req.headers.cookie, upstreamCookie),
  }
  const upstream = netConnect(Number(settings.upstream.port), settings.upstream.hostname, () => {
    const lines = [`GET ${req.url} HTTP/1.1`]
    for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`)
    upstream.write(lines.join('\r\n') + '\r\n\r\n')
    if (head.length > 0) upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
}

/** Serve `/pair` and proxy everything else behind a valid Cookie. */
export function startGateway(settings, secret, log = console.error, registry = readDevices()) {
  const state = { code: null, expires: 0, upstreamCookie: null, address: null, devices: registry.devices }
  const maxAttempts = settings.maxAttempts ?? MAX_ATTEMPTS
  const lockoutMs = settings.lockoutMs ?? LOCKOUT_MS
  // A six-digit code is guessable given unlimited tries, so failures are counted
  // per remote address and a locked address also invalidates the outstanding code.
  const failures = new Map()
  const path = settings.devicesPath ?? DEVICES_PATH
  const save = () => writeDevices({ devices: state.devices }, path)
  // `--revoke` runs as a separate short process, so a running gateway has to
  // notice the file changed; otherwise a revoked Cookie keeps working till restart.
  let seenAt = existsSync(path) ? statSync(path).mtimeMs : 0
  const refresh = () => {
    if (!existsSync(path)) return
    const stamp = statSync(path).mtimeMs
    if (stamp === seenAt) return
    seenAt = stamp
    state.devices = readDevices(path).devices
    log(`devices reloaded (${Object.keys(state.devices).length} paired)`)
  }
  // Last-seen times are cheap to hold in memory and expensive to fsync per
  // request, so the file is refreshed at most once a minute.
  let savedAt = 0
  const touch = (id, ip) => {
    const device = state.devices[id]
    if (device === undefined) return
    device.last = Date.now()
    device.ip = ip
    if (Date.now() - savedAt < 60_000) return
    savedAt = Date.now()
    save()
  }
  const paired = (request) => {
    refresh()
    const raw = cookies(request.headers.cookie)[COOKIE] ?? ''
    if (!verifyCookie(secret, raw, state.devices)) return null
    const id = raw.split('.')[0]
    touch(id, request.socket.remoteAddress ?? 'unknown')
    return id
  }
  const newCode = () => {
    state.code = String(randomInt(100000, 1000000))
    state.expires = Date.now() + CODE_TTL_MS
    log(`pairing code ${state.code} (valid 10 minutes)`)
  }
  const handler = (req, res) => {
    const path = new URL(req.url ?? '/', 'http://phone').pathname
    if (path === '/pair') {
      if (req.method === 'POST') return handlePair(req, res)
      if (state.code === null || Date.now() >= state.expires) newCode()
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(pairPage())
    }
    if (state.upstreamCookie === null) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end('gateway is not signed in to the upstream yet\n')
    }
    const device = paired(req)
    if (device === null) {
      res.writeHead(303, { location: '/pair' })
      return res.end()
    }
    // A phone that only watches the run cannot change it: this mode exists so
    // the gateway can be handed to a phone before tool-level approvals land.
    if (settings.readOnly === true && req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({ error: 'read-only gateway: only GET and HEAD are forwarded' }))
    }
    res.on('finish', () => {
      appendAccess({
        at: new Date().toISOString(),
        device,
        ip: req.socket.remoteAddress ?? 'unknown',
        method: req.method ?? 'GET',
        path: req.url ?? '/',
        status: res.statusCode,
      }, settings.accessLog ?? ACCESS_LOG)
    })
    proxyHttp(settings, state.upstreamCookie, req, res)
  }

  /** Read the posted code, then sign a Cookie for this browser context. */
  function handlePair(req, res) {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
      const given = (form.get('code') ?? '').trim()
      const from = req.socket.remoteAddress ?? 'unknown'
      const seen = failures.get(from)
      if (seen !== undefined && seen.count >= maxAttempts && Date.now() - seen.at < lockoutMs) {
        const wait = Math.ceil((lockoutMs - (Date.now() - seen.at)) / 1000)
        log(`pair refused from ${from}: locked for ${wait}s`)
        res.writeHead(429, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(pairPage(`试错次数太多了，${wait} 秒后再试。`))
      }
      if (seen !== undefined && Date.now() - seen.at >= lockoutMs) failures.delete(from)
      const valid = state.code !== null && Date.now() < state.expires && given === state.code
      if (!valid) {
        const next = failures.get(from) ?? { count: 0, at: Date.now() }
        next.count += 1
        next.at = Date.now()
        failures.set(from, next)
        log(`pair failed from ${from} (${next.count}/${maxAttempts})`)
        if (next.count >= maxAttempts) {
          // Retire the code too: an attacker who exhausted the attempts must not
          // win by catching up with a code that is still valid afterwards.
          state.code = null
          log('pairing code retired after repeated failures')
        }
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(pairPage('配对码不对，或者已经过期了。刷新看新码。'))
      }
      failures.delete(from)
      const id = randomBytes(8).toString('hex')
      const now = Date.now()
      state.devices[id] = { first: now, last: now, ip: from }
      save()
      log(`pair ok from ${from} as device ${id}`)
      state.code = null
      res.writeHead(303, {
        'set-cookie': `${COOKIE}=${issueCookie(secret, id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE_S}`,
        location: '/',
      })
      res.end()
    })
  }

  const onUpgrade = (req, socket, head) => {
    if (state.upstreamCookie === null || paired(req) === null) {
      socket.destroy()
      return
    }
    proxyUpgrade(settings, state.upstreamCookie, req, socket, head)
  }

  // One listener per configured address: loopback for the tunnel, plus the LAN
  // address when the phone should reach the Mac without Tailscale.
  const servers = []
  const serve = () => {
    const server = createServer(handler)
    server.on('upgrade', onUpgrade)
    servers.push(server)
    return server
  }
  for (const _ of settings.hosts) serve()

  return {
    state,
    get server() { return servers[0] },
    servers,
    newCode,
    listen: async () => {
      const addresses = []
      for (const [index, server] of servers.entries()) {
        const host = settings.hosts[index]
        // eslint-disable-next-line no-await-in-loop -- one socket per configured address, bound in order
        const address = await new Promise((resolve, reject) => {
          server.once('error', reject)
          server.listen(settings.port, host, () => resolve(server.address()))
        })
        addresses.push(address)
      }
      state.addresses = addresses
      state.address = addresses[0]
      return addresses
    },
    close: () => new Promise((resolve) => {
      for (const server of servers) {
        server.closeAllConnections()
        server.close(() => undefined)
      }
      resolve()
    }),
  }
}

/** Render the probe results as the four lines `--status` prints. */
function formatStatus(report) {
  const lines = []
  lines.push(report.gateway.ok
    ? `gateway  ok  http://127.0.0.1:${report.gateway.port}/pair`
    : `gateway  down  ${report.gateway.error}`)
  lines.push(report.upstream.ok
    ? `upstream ${report.upstream.href}  ok (${report.upstream.status})`
    : `upstream ${report.upstream.href}  ${report.upstream.error}`)
  lines.push(`devices  ${report.devices === 0 ? 'none paired' : `${report.devices} paired`}`)
  lines.push(`tailnet  ${report.tailnet}`)
  if (report.lastAccess !== null) lines.push(`last     ${report.lastAccess}`)
  return lines.join('\n')
}

/** Probe the gateway, the upstream, the registry and the tailnet for one summary. */
async function status() {
  const fromAgent = join(homedir(), '.dsh-phone-link', 'config.json')
  const settings = readSettings(existsSync(fromAgent) ? fromAgent : CONFIG_PATH, false)
  const port = settings.port
  const report = {
    gateway: { ok: false, port, error: '' },
    upstream: { ok: false, href: settings.upstream.href, status: '', error: '' },
    devices: Object.keys(readDevices().devices).length,
    tailnet: 'unknown',
    lastAccess: null,
  }
  try {
    const res = await fetch(`http://127.0.0.1:${port}/pair`, { signal: AbortSignal.timeout(4000) })
    report.gateway.ok = res.status === 200
    report.gateway.error = `HTTP ${res.status}`
  } catch (error) {
    report.gateway.error = error instanceof Error ? error.message : String(error)
  }
  try {
    const res = await fetch(`${settings.upstream.href}?token=${settings.token}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    })
    report.upstream.ok = res.status === 303 || res.status === 200
    report.upstream.status = `HTTP ${res.status}`
  } catch (error) {
    report.upstream.error = error instanceof Error ? error.message : String(error)
  }
  {
    // `tailscale status` exits non-zero while logged out, so read stdout anyway.
    const run = spawnSync('tailscale', [
      `--socket=${join(homedir(), '.dsh-phone-link', 'tailscaled.sock')}`,
      'status',
    ], { encoding: 'utf8', timeout: 4000 })
    const out = (run.stdout ?? '').trim()
    if (run.error?.code === 'ENOENT') {
      report.tailnet = 'tailscale not installed (brew install tailscale)'
    } else if (out === '') {
      report.tailnet = `tailscale did not answer (${(run.stderr ?? '').trim().split('\n')[0] || `exit ${run.status}`})`
    } else {
      const [first, second] = out.split('\n')
      report.tailnet = /^Logged out/.test(first ?? '') ? `Logged out — ${second?.trim() ?? 'authorize in the browser'}` : (first ?? '').trim()
    }
  }
  const log = join(homedir(), '.dsh-phone-link', 'access.jsonl')
  if (existsSync(log)) {
    const tail = readFileSync(log, 'utf8').trim().split('\n').slice(-1)[0]
    if (tail !== '' && tail !== undefined) {
      const entry = JSON.parse(tail)
      report.lastAccess = `${entry.at} ${entry.device} ${entry.method} ${entry.path} ${entry.status}`
    }
  }
  return report
}

/** A plain integer in [min, max). */
function randomInt(min, max) {
  return min + Math.floor((randomBytes(4).readUInt32BE(0) / 2 ** 32) * (max - min))
}

/** Run the gateway until interrupted. */
async function main() {
  // Device commands read the registry only, so they work without a token.
  const registry = readDevices()
  if (process.argv.includes('--devices') || process.argv.includes('--revoke')) {
    const ids = Object.keys(registry.devices)
    const revoke = process.argv[process.argv.indexOf('--revoke') + 1]
    if (process.argv.includes('--revoke')) {
      const targets = revoke === 'all' ? ids : [revoke]
      for (const id of targets) delete registry.devices[id]
      writeDevices(registry)
      console.error(`revoked ${targets.length === 1 && revoke === 'all' ? `${ids.length} device(s)` : `${targets.length} device(s)`}`)
    }
    const rows = Object.entries(registry.devices)
    if (rows.length === 0) console.error('no paired device')
    for (const [id, device] of rows) {
      const age = Math.round((Date.now() - device.last) / 60_000)
      console.error(`${id}  first ${new Date(device.first).toISOString()}  last ${age}m ago  ${device.ip ?? '?'}`)
    }
    return
  }
  if (process.argv.includes('--status')) {
    const report = await status()
    console.error(formatStatus(report))
    process.exitCode = report.gateway.ok && report.upstream.ok ? 0 : 1
    return
  }
  const settings = readSettings()
  const secret = readSecret()
  const gateway = startGateway(settings, secret)
  gateway.state.upstreamCookie = await signInUpstream(settings)
  const where = (addresses) => addresses
    .map((entry) => `http://${typeof entry === 'object' && entry !== null ? entry.address : '?'}:${typeof entry === 'object' && entry !== null ? entry.port : '?'}/`)
    .join(' ')
  const addresses = await gateway.listen()
  console.error(`phone_link gateway on ${where(addresses)} → ${settings.upstream.href}`)
  gateway.newCode()
  process.on('SIGINT', () => { void gateway.close().then(() => process.exit(0)) })
}

export { formatStatus, issueCookie, main, pairPage, proxyHttp, readDevices, sign, verifyCookie, writeDevices }

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(`phone_link: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
