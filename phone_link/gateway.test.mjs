/**
 * Round-trip tests for the phone_link gateway against a fake upstream.
 *
 * Run with: node --test phone_link/gateway.test.mjs
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatStatus, issueCookie, readDevices, startGateway, verifyCookie, writeDevices } from './gateway.mjs'

const TOKEN = 'test-launch-token-0123456789'

/** Upstream stand-in: a token exchange, one page, and a WebSocket echo. */
async function startUpstream() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://upstream')
    if (url.pathname === '/') {
      if (url.searchParams.get('token') === TOKEN) {
        res.writeHead(303, { 'set-cookie': 'up=1; Path=/', location: './' })
        return res.end()
      }
      if (!(req.headers.cookie ?? '').includes('up=1')) {
        res.writeHead(401).end('no')
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end('<!doctype html><title>upstream page</title>')
    }
    if (url.pathname === '/api/remote.mux') {
      res.writeHead(400).end('not an upgrade')
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><title>upstream page</title>')
  })
  server.on('upgrade', (req, socket) => {
    if (!(req.headers.cookie ?? '').includes('up=1')) {
      socket.destroy()
      return
    }
    const key = req.headers['sec-websocket-key'] ?? ''
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    socket.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)))
  const { port } = /** @type {{ port: number }} */ (server.address())
  return { server, port }
}

/** Resolve with the first WebSocket outcome, or false after a bounded wait. */
function settle(arm) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 4000)
    timer.unref()
    const done = (value) => {
      clearTimeout(timer)
      resolve(value)
    }
    arm(done)
  })
}

/** Read the pairing code the gateway logged. */
function codeFrom(lines) {
  const match = /pairing code (\d{6})/.exec(lines.join('\n'))
  assert.ok(match, 'the gateway should print a pairing code')
  return match[1]
}

/** A Cookie that names a device the running gateway knows about. */
function pairedCookie() {
  const id = `test${Object.keys(gateway.state.devices).length}`
  gateway.state.devices[id] = { first: Date.now(), last: Date.now(), ip: '127.0.0.1' }
  // The gateway reloads the registry when the file changes, so a device that
  // only lives in memory would be dropped by the next request.
  writeDevices({ devices: gateway.state.devices }, devicesPath)
  return `plink=${issueCookie('test-secret', id)}`
}

let upstream
let gateway
let lines = []
let stateDir
let devicesPath
let accessLog

before(async () => {
  upstream = await startUpstream()
  stateDir = mkdtempSync(join(tmpdir(), 'phone-link-'))
  devicesPath = join(stateDir, 'devices.json')
  accessLog = join(stateDir, 'access.jsonl')
  gateway = startGateway(
    { upstream: new URL(`http://127.0.0.1:${upstream.port}/`), token: TOKEN, hosts: ['127.0.0.1', '::1'], port: 0, devicesPath, accessLog },
    'test-secret',
    (line) => lines.push(line),
    readDevices(devicesPath),
  )
  gateway.state.upstreamCookie = await (async () => {
    const res = await fetch(`http://127.0.0.1:${upstream.port}/?token=${TOKEN}`, { redirect: 'manual' })
    return (res.headers.getSetCookie?.() ?? []).map((line) => line.split(';')[0]).join('; ')
  })()
  await gateway.listen()
})

after(async () => {
  for (const server of gateway.servers) {
    server.closeAllConnections()
    server.close()
  }
  rmSync(stateDir, { recursive: true, force: true })
  upstream.server.closeAllConnections()
  upstream.server.close()
})

test('every configured address serves the same page', async () => {
  const [first, second] = gateway.state.addresses
  assert.equal(first.address, '127.0.0.1')
  assert.equal(second.address, '::1')
  const res = await fetch(`http://[::1]:${second.port}/pair`)
  assert.equal(res.status, 200)
})

test('an unpaired request is sent to /pair', async () => {
  const address = gateway.state.address
  const res = await fetch(`http://127.0.0.1:${address.port}/`, { redirect: 'manual' })
  assert.equal(res.status, 303)
  assert.equal(res.headers.get('location'), '/pair')
})

test('the pairing page asks for a code without printing it', async () => {
  const address = gateway.state.address
  const res = await fetch(`http://127.0.0.1:${address.port}/pair`)
  const html = await res.text()
  assert.equal(res.status, 200)
  assert.ok(html.includes('配对这个手机'))
  assert.ok(!/\d{6}/.test(html), 'the code belongs in the terminal, not the page')
})

test('a wrong code is refused and a right one signs a Cookie', async () => {
  const address = gateway.state.address
  const base = `http://127.0.0.1:${address.port}`
  const wrong = await fetch(`${base}/pair`, { method: 'POST', body: 'code=000000', redirect: 'manual' })
  assert.equal(wrong.status, 400)

  const code = codeFrom(lines)
  const right = await fetch(`${base}/pair`, { method: 'POST', body: `code=${code}`, redirect: 'manual' })
  assert.equal(right.status, 303)
  const cookie = (right.headers.getSetCookie?.() ?? [])[0]
  assert.ok(cookie?.startsWith('plink='), 'the gateway signs its own Cookie')
  assert.match(cookie, /HttpOnly/)
  const value = cookie.split(';')[0].slice('plink='.length)
  const devices = gateway.state.devices
  assert.ok(verifyCookie('test-secret', value, devices))
  assert.ok(!verifyCookie('another-secret', value, devices))
  assert.equal(Object.keys(devices).length, 1, 'pairing records the device')

  // Removing the entry is the revoke: the signed Cookie stops working.
  const id = value.split('.')[0]
  delete devices[id]
  // Revoking is the file edit `--revoke` performs; the live gateway re-reads it.
  writeDevices({ devices }, devicesPath)
  assert.ok(!verifyCookie('test-secret', value, devices))
  const after = await fetch(`${base}/`, { headers: { cookie: `plink=${value}` }, redirect: 'manual' })
  assert.equal(after.status, 303)
})

test('a used code cannot be replayed', async () => {
  const address = gateway.state.address
  const code = codeFrom(lines)
  const res = await fetch(`http://127.0.0.1:${address.port}/pair`, { method: 'POST', body: `code=${code}`, redirect: 'manual' })
  assert.equal(res.status, 400)
})

test('a paired request reaches the upstream page', async () => {
  const address = gateway.state.address
  const cookie = pairedCookie()
  const res = await fetch(`http://127.0.0.1:${address.port}/`, { headers: { cookie } })
  assert.equal(res.status, 200)
  assert.match(await res.text(), /upstream page/)

  // The access log names the device that read the page.
  const lines = readFileSync(accessLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const entry = lines.at(-1)
  assert.equal(entry.path, '/')
  assert.equal(entry.status, 200)
  assert.match(entry.device, /^test/)
})

test('a paired WebSocket upgrades, an unpaired one is dropped', async () => {
  const address = gateway.state.address
  const paired = new WebSocket(`ws://127.0.0.1:${address.port}/api/remote.mux`, {
    headers: { cookie: pairedCookie() },
  })
  const opened = await settle((done) => {
    paired.onopen = () => done(true)
    paired.onerror = () => done(false)
  })
  paired.close()
  assert.equal(opened, true)

  const unpaired = new WebSocket(`ws://127.0.0.1:${address.port}/api/remote.mux`)
  const refused = await settle((done) => {
    unpaired.onopen = () => done(false)
    unpaired.onerror = () => done(true)
  })
  assert.equal(refused, true)
})

test('repeated wrong codes lock the address and retire the code', async () => {
  const address = gateway.state.address
  const base = `http://127.0.0.1:${address.port}`
  let status = 400
  for (let attempt = 0; attempt < 10 && status !== 429; attempt += 1) {
    const res = await fetch(`${base}/pair`, { method: 'POST', body: 'code=000000', redirect: 'manual' })
    status = res.status
    assert.ok(status === 400 || status === 429, `unexpected ${status}`)
  }
  assert.equal(status, 429, 'the address locks after repeated failures')
  assert.equal(gateway.state.code, null, 'the outstanding code is retired')
})

test('a read-only gateway refuses anything but GET and HEAD', async () => {
  const readOnly = startGateway(
    { upstream: new URL(`http://127.0.0.1:${upstream.port}/`), token: TOKEN, hosts: ['127.0.0.1'], port: 0, readOnly: true, devicesPath },
    'test-secret',
    () => {},
    readDevices(devicesPath),
  )
  readOnly.state.upstreamCookie = gateway.state.upstreamCookie
  await readOnly.listen()
  const { port } = readOnly.state.address
  const id = 'readonly-test'
  readOnly.state.devices[id] = { first: Date.now(), last: Date.now(), ip: '127.0.0.1' }
  writeDevices({ devices: readOnly.state.devices }, devicesPath)
  const cookie = `plink=${issueCookie('test-secret', id)}`
  const posted = await fetch(`http://127.0.0.1:${port}/api/anything`, { method: 'POST', headers: { cookie }, body: 'x' })
  assert.equal(posted.status, 403)
  assert.match(await posted.text(), /read-only gateway/)
  const read = await fetch(`http://127.0.0.1:${port}/`, { headers: { cookie } })
  assert.equal(read.status, 200)
  for (const server of readOnly.servers) {
    server.closeAllConnections()
    server.close()
  }
})

test('the status summary says which part is down', () => {
  const up = formatStatus({
    gateway: { ok: true, port: 3080, error: '' },
    upstream: { ok: true, href: 'http://127.0.0.1:3099/', status: 'HTTP 303', error: '' },
    devices: 2,
    tailnet: 'Logged out — authorize in the browser',
    lastAccess: 'now',
  })
  assert.match(up, /gateway {2}ok/)
  assert.match(up, /2 paired/)
  assert.match(up, /last {5}now/)

  const down = formatStatus({
    gateway: { ok: false, port: 3080, error: 'connect ECONNREFUSED' },
    upstream: { ok: false, href: 'http://127.0.0.1:3099/', status: '', error: 'connect ECONNREFUSED' },
    devices: 0,
    tailnet: 'tailscale not installed (brew install tailscale)',
    lastAccess: null,
  })
  assert.match(down, /gateway {2}down {2}connect ECONNREFUSED/)
  assert.match(down, /none paired/)
  assert.match(down, /tailscale not installed/)
})
