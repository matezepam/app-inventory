import { expect, type APIRequestContext } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'

export function pngFixture(view: number, width = 2, height = 3) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  function chunk(name: string, data: Buffer) {
    const type = Buffer.from(name)
    const header = Buffer.alloc(4)
    header.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([type, data])))
    return Buffer.concat([header, type, data, checksum])
  }

  const dimensions = Buffer.alloc(13)
  dimensions.writeUInt32BE(width, 0)
  dimensions.writeUInt32BE(height, 4)
  dimensions[8] = 8
  dimensions[9] = 2
  const rows = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y++) {
    const start = y * (1 + width * 3)
    rows.fill(view * 45, start + 1, start + 1 + width * 3)
  }
  return Buffer.concat([
    signature, chunk('IHDR', dimensions), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))
  ])
}

export const png = pngFixture(1)

export function credentials() {
  const username = process.env.ADMIN_USERNAME ?? 'admin'
  const password = process.env.ADMIN_PASSWORD
  if (!password) throw new Error('Set ADMIN_PASSWORD for a disposable test installation.')
  return { username, password }
}

export async function csrf(request: APIRequestContext): Promise<string> {
  const response = await request.get('/api/session')
  expect(response.ok()).toBeTruthy()
  return (await response.json()).csrf
}

export async function login(request: APIRequestContext, account = credentials()) {
  const response = await request.post('/api/login', {
    form: account, headers: { 'X-CSRF-TOKEN': await csrf(request) }
  })
  expect(response.status()).toBe(204)
}

export async function submit(request: APIRequestContext, path: string, data?: unknown, status = 200, method = 'POST') {
  const response = await request.fetch(`/api${path}`, { method, data, headers: { 'X-CSRF-TOKEN': await csrf(request) } })
  expect(response.status(), await response.text()).toBe(status)
  return response
}

export function draft() {
  const key = randomUUID().slice(0, 12)
  return {
    name: `  Trail   jacket ${key}  `, sku: ` JKT-${key} `, stock: 12, size: 'M',
    category: 'Outerwear', color: 'Navy Blue', priority: 'high', status: 'in-transit', attributes: { supplier: 'Andes' }
  }
}

export async function upload(request: APIRequestContext, content = png, status = 200) {
  const jpeg = content.length >= 2 && content.readUInt16BE(0) === 0xffd8
  const response = await request.post('/api/images', {
    headers: { 'X-CSRF-TOKEN': await csrf(request) },
    multipart: { file: { name: jpeg ? 'sample.jpg' : 'sample.png', mimeType: jpeg ? 'image/jpeg' : 'image/png', buffer: content } }
  })
  expect(response.status(), await response.text()).toBe(status)
  return status === 200 ? (await response.json()).id as string : ''
}

export async function review(request: APIRequestContext, data: unknown): Promise<string> {
  return (await (await submit(request, '/review', data)).json()).token
}

export async function create(request: APIRequestContext, data: unknown) {
  const token = await review(request, { action: 'create', data })
  return (await submit(request, `/confirm/${token}`)).json()
}
