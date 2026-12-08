#!/usr/bin/env node
/** Creates one device-pairing request and prints what the phone and the owner see. */
import { randomBytes, randomUUID } from 'node:crypto'

const argv = process.argv.slice(2)
const value = (name, fallback) => {
  const at = argv.indexOf(name)
  return at === -1 ? fallback : argv[at + 1]
}
const base = value('--url', 'http://127.0.0.1:3099').replace(/\/+$/, '')
const origin = new URL(base).origin
const waitMs = Number(value('--wait', '120')) * 1000
const ownerToken = value('--token', '')

async function call(path, body) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  try {
    return { status: response.status, body: JSON.parse(text) }
  } catch {
    return { status: response.status, body: { raw: text.slice(0, 200) } }
  }
}

const credential = { id: randomUUID(), secret: randomBytes(32).toString('base64url') }
const created = await call('/pairing/request', credential)
if (created.status !== 200) {
  console.error(`pairing request rejected (${String(created.status)}): ${JSON.stringify(created.body)}`)
  process.exit(2)
}
const { code, expiresInMs } = created.body
console.log(`code      ${String(code)}`)
console.log(`expires   ${String(Math.round(Number(expiresInMs) / 60000))} min`)
console.log(`phone     ${base}/?login=qr`)
console.log(`approve   在浏览器设置 → 远程连接 → 配对请求里核对 ${String(code)} 并允许`)
if (ownerToken !== '') console.log(`owner      ${base}/?token=${ownerToken}`)

const deadline = Date.now() + Math.min(waitMs, Number(expiresInMs))
for (;;) {
  await new Promise((resolve) => setTimeout(resolve, 2000))
  const status = await call('/pairing/status', credential)
  const state = status.body?.status ?? `http-${String(status.status)}`
  if (state !== 'pending') {
    console.log(`status    ${String(state)}`)
    if (state === 'completed') console.log('cookie    已签发（浏览器收到 Remote Cookie，手机可直接用）')
    process.exit(state === 'completed' ? 0 : 1)
  }
  if (Date.now() > deadline) {
    console.log('status    still pending — 在设置里点允许后重跑，或直接用手机打开上面的地址')
    process.exit(1)
  }
}
