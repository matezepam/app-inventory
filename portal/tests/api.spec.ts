import { expect, test } from '@playwright/test'
import { create, csrf, draft, login, pngFixture, review, submit, upload } from './support'

test('private endpoints require a session and writes require CSRF', async ({ request }) => {
  expect((await request.get('/api/products')).status()).toBe(401)
  await login(request)
  expect((await request.post('/api/review', { data: {} })).status()).toBe(403)
  expect((await request.get('/api/products?page=0')).status()).toBe(400)
  expect((await request.get('/api/products?limit=101')).status()).toBe(400)
})

test('catalog normalizes input, paginates filters and rejects duplicate variants', async ({ request }) => {
  await login(request)
  const sample = draft()
  const product = await create(request, sample)
  expect(product.name).toBe(sample.name.trim().replace(/ +/g, ' '))
  expect(product.sku).toBe(sample.sku.trim().toUpperCase())
  const response = await request.get('/api/products', { params: {
    q: product.sku, category: 'outerwear', color: 'navy-blue', status: 'in-transit',
    priority: 'high', sort: 'stock', new: 'true', page: 1, limit: 1
  } })
  expect(await response.json()).toMatchObject({ items: [{ id: product.id }], total: 1, limit: 1 })
  const duplicate = await review(request, { action: 'create', data: { ...sample, sku: sample.sku + 'OTHER' } })
  await submit(request, `/confirm/${duplicate}`, undefined, 409)
  await submit(request, '/review', { action: 'create', data: { ...sample, name: '   ' } }, 400)

  await test.step('Unicode names normalize without accepting mixed scripts or invisible characters', async () => {
    const sample = draft()
    const suffix = sample.sku.trim()
    const payload = { ...sample, name: `Nin\u0303a Algodo\u0301n ${suffix}`, color: 'Azul', observations: '  Revisar   la costura  ' }
    const product = await create(request, payload)
    expect(product.name).toBe(`Niña Algodón ${suffix}`)
    expect(product.observations).toBe('Revisar la costura')
    const normalized = await review(request, { action: 'create', data: { ...payload, name: product.name, sku: suffix + '-other' } })
    await submit(request, `/confirm/${normalized}`, undefined, 409)
    for (const data of [
      { ...sample, name: 'Camiseta Rоja' },
      { ...sample, sku: 'ΑND-1' },
      { ...sample, color: 'Azul\u200B' },
      { ...sample, observations: '\u2800' },
      { ...sample, attributes: { material: 'algodóн' } }
    ]) {
      await submit(request, '/review', { action: 'create', data }, 400)
    }
    const literal = await request.get('/api/products', { params: { q: '%_!' } })
    expect((await literal.json()).total).toBe(0)
    const found = await request.get('/api/products', { params: { q: payload.name } })
    expect((await found.json()).items[0].id).toBe(product.id)
  })

  await test.step('concurrent confirmations cannot create duplicate active products', async () => {
    const data = draft()
    const tokens = await Promise.all([
      review(request, { action: 'create', data }),
      review(request, { action: 'create', data })
    ])
    const headers = { 'X-CSRF-TOKEN': await csrf(request) }
    const responses = await Promise.all(tokens.map(token => request.post(`/api/confirm/${token}`, { headers })))
    expect(responses.map(response => response.status()).sort()).toEqual([200, 409])
  })
})

test('four photo slots round-trip and a fifth or repeated slot is rejected', async ({ request }) => {
  await login(request)
  const images = {
    front: await upload(request), back: await upload(request, pngFixture(2)),
    detail: await upload(request, pngFixture(3)), 'on-model': await upload(request, pngFixture(4))
  }
  const product = await create(request, { ...draft(), images })
  expect(product.images).toEqual(images)
  for (const id of Object.values(images)) {
    const response = await request.get(`/api/images/${id}`)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toBe('image/jpeg')
    expect((await response.body()).length).toBeLessThanOrEqual(256 * 1024)
    expect(response.headers()['cache-control']).toContain('no-store')
  }
  expect(await upload(request)).toBe(images.front)
  const thumbnail = await request.get(`/api/images/${images.front}?size=thumbnail`)
  expect(thumbnail.status()).toBe(200)
  expect(thumbnail.headers()['content-type']).toBe('image/jpeg')
  expect((await thumbnail.body()).length).toBeLessThanOrEqual(16 * 1024)
  expect((await thumbnail.body()).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
  await submit(request, '/review', { action: 'create', data: { ...draft(), images: { ...images, other: images.front } } }, 400)
  await submit(request, '/review', { action: 'create', data: { ...draft(), images: { front: images.front, back: images.front } } }, 400)
  await test.step('apply JPEG orientation and remove private metadata', async () => {
    const source = await (await request.get(`/api/images/${images.front}`)).body()
    const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex')
    const rotated = await upload(request, Buffer.concat([source.subarray(0, 2), exif, source.subarray(2)]))
    const output = await (await request.get(`/api/images/${rotated}`)).body()
    expect(rotated).not.toBe(images.front)
    expect(output.includes(Buffer.from('Exif\0\0'))).toBe(false)
    let segment = 2
    while (segment + 9 < output.length && output.readUInt16BE(segment) !== 0xffc0) {
      segment += 2 + output.readUInt16BE(segment + 2)
    }
    expect(output.readUInt16BE(segment)).toBe(0xffc0)
    expect(output.readUInt16BE(segment + 5)).toBe(2)
    expect(output.readUInt16BE(segment + 7)).toBe(3)
  })
  await upload(request, Buffer.from('not a real PNG'), 400)
})

test('legacy single-image input and empty galleries remain compatible', async ({ request }) => {
  await login(request)
  const image = await upload(request)
  const legacy = await create(request, { ...draft(), image })
  expect(legacy.images).toEqual({ front: image })
  expect(legacy.image).toBe(image)
  expect((await create(request, draft())).images).toEqual({})
})

test('edit concurrency, confirmation replay, named audit and rollback', async ({ request }) => {
  await login(request)
  const product = await create(request, { ...draft(), images: { front: await upload(request) } })
  const edit = { action: 'edit', id: product.id, version: product.version, data: { ...product, stock: 5 } }
  const first = await review(request, edit)
  const stale = await review(request, edit)
  const edited = await (await submit(request, `/confirm/${first}`)).json()
  expect(await (await submit(request, `/confirm/${first}`)).json()).toEqual(edited)
  await submit(request, `/confirm/${stale}`, undefined, 409)
  const deletion = await review(request, { action: 'delete', id: product.id, version: edited.version })
  await submit(request, `/confirm/${deletion}`)
  expect((await request.get(`/api/products/${product.id}`)).status()).toBe(404)
  await expect.poll(async () => {
    const data = await (await request.get('/api/audit?limit=100')).json()
    return data.items.find((item: { id: string }) => item.id === deletion)?.actor.name
  }, { timeout: 9000 }).toBeTruthy()
  const revert = await review(request, { action: 'revert', event: deletion })
  const restored = await (await submit(request, `/confirm/${revert}`)).json()
  expect(restored).toMatchObject({ stock: 5, deleted: false, images: product.images })
})

test('manager cannot administer accounts and disabling one revokes the session', async ({ request, playwright, baseURL }) => {
  await login(request)
  const username = ('manager-' + draft().sku.trim().toLowerCase()).slice(0, 40)
  const password = 'Temporary-password-only-for-ci'
  const employee = await (await submit(request, '/employees', {
    username, password, name: 'CI employee', role: 'manager'
  })).json()
  const manager = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true })
  try {
    await login(manager, { username, password })
    expect((await manager.get('/api/employees')).status()).toBe(403)
    const token = await review(manager, { action: 'create', data: draft() })
    await submit(request, `/confirm/${token}`, undefined, 404)
    await submit(request, `/employees/${employee.id}`, { active: false }, 200, 'PATCH')
    expect((await manager.get('/api/products')).status()).toBe(401)
    expect((await manager.post('/api/login', {
      form: { username, password }, headers: { 'X-CSRF-TOKEN': await csrf(manager) }
    })).status()).toBe(401)
  } finally {
    await manager.dispose()
  }
})
