import { expect, test } from '@playwright/test'
import { create, csrf, draft, login, pngFixture, review, submit } from './support'

const password = 'Disposable-verification-only-123'
const createEmployee = async (request: Parameters<typeof login>[0]) => {
  const suffix = crypto.randomUUID().slice(0, 10)
  const details = { username: `team-${suffix}`, password, name: `Team employee ${suffix}`, role: 'manager' }
  const response = await submit(request, '/employees', details)
  return { ...(await response.json()), password }
}

test('employee registration enforces uniqueness and works from desktop and mobile sessions', async ({ browser, request, baseURL }) => {
  await login(request)
  const employee = await createEmployee(request)
  await submit(request, '/employees', { ...employee, username: ` ${employee.username.toUpperCase()} ` }, 409)
  await submit(request, '/employees', { name: '  ', username: 'invalid-space', password, role: 'manager' }, 400)
  const desktop = await browser.newContext({ baseURL, ignoreHTTPSErrors: true })
  const mobile = await browser.newContext({
    baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true
  })
  try {
    await login(desktop.request, { username: employee.username, password })
    const page = await mobile.newPage()
    await page.goto('/inventory')
    await page.getByLabel('Username').fill(employee.username)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: 'Inventory', exact: true })).toBeVisible()
    for (const context of [desktop, mobile]) {
      const response = await context.request.get('/api/session')
      expect((await response.json()).employee.id).toBe(employee.id)
    }
  } finally {
    await desktop.close()
    await mobile.close()
  }
})

test('authentication, comments, assignments, approvals and archive identity', async ({ request, playwright, baseURL }) => {
  await login(request)
  const employee = await createEmployee(request)
  const manager = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true })
  try {
    await login(manager, { username: employee.username, password })
    const sample = { ...draft(), observations: '  Check   the left seam  ' }
    const product = await create(manager, sample)
    expect(product.observations).toBe('Check the left seam')
    const created = await request.get('/api/products', { params: { q: product.sku, sort: 'oldest' } })
    expect((await created.json()).items[0].created).toBe(product.created)
    const duplicate = await review(manager, { action: 'create', data: sample })
    await submit(manager, `/confirm/${duplicate}`, undefined, 409)
    await submit(manager, '/review', { action: 'delete', id: product.id, version: product.version }, 403)
    await submit(manager, '/review', { action: 'edit', id: product.id, version: product.version,
      data: { ...product, stock: 0 } }, 403)
    const comments = `/products/${product.id}/comments`
    await submit(manager, comments, { body: '\u00a0   \u200b' }, 400)
    await submit(manager, comments, { body: '  First   comment  ' })
    const savedComment = (await (await request.get('/api' + comments)).json())[0]
    expect(savedComment.body).toBe('First comment')
    await submit(request, `${comments}/${savedComment.id}`, { body: 'Forbidden edit' }, 404, 'PATCH')
    await submit(manager, `${comments}/${savedComment.id}`, { body: 'Edited comment' }, 200, 'PATCH')
    expect((await (await request.get('/api' + comments)).json())[0].body).toBe('Edited comment')

    await submit(request, '/work', { kind: 'task', title: 'Review seam', assignee: employee.id, product: product.id })
    await submit(manager, '/work', { kind: 'stock-out', title: 'Send to store', product: product.id, quantity: 3 })
    const items = await (await manager.get('/api/work')).json()
    const task = items.find((item: { title: string }) => item.title === 'Review seam')
    const stock = items.find((item: { title: string }) => item.title === 'Send to store')
    expect(task.seen).toBe(false)
    await submit(manager, `/work/${task.id}`, { action: 'read' }, 200, 'PATCH')
    await submit(manager, `/work/${task.id}`, { action: 'complete' }, 200, 'PATCH')
    await submit(manager, `/work/${stock.id}`, { action: 'approve' }, 403, 'PATCH')
    await submit(request, `/work/${stock.id}`, { action: 'approve' }, 200, 'PATCH')
    expect((await (await manager.get(`/api/products/${product.id}`)).json()).stock).toBe(9)
    await submit(manager, '/work', { kind: 'remove', title: 'Archive damaged variant', product: product.id })
    const pending = await (await request.get('/api/work')).json()
    const archive = pending.find((item: { title: string; product: string }) => item.title === 'Archive damaged variant' && item.product === product.id)
    expect((await manager.get(`/api/products/${product.id}`)).status()).toBe(200)
    await submit(request, `/work/${archive.id}`, { action: 'approve' }, 200, 'PATCH')
    expect((await manager.get(`/api/products/${product.id}`)).status()).toBe(404)
    const replacement = await create(manager, sample)
    expect(replacement.id).not.toBe(product.id)
    await expect.poll(async () => {
      const data = await (await request.get('/api/audit', { params: { user: employee.username } })).json()
      return data.items.map((item: { product: string }) => item.product)
    }, { timeout: 9000 }).toContain(replacement.id)
    const byId = await (await request.get('/api/audit', { params: { user: employee.id } })).json()
    expect(byId.items.every((item: { actor: { id: string } }) => item.actor.id === employee.id)).toBe(true)
  } finally {
    await manager.dispose()
  }
})

test('authorized exports download a real PDF and XLSX', async ({ request }) => {
  await login(request)
  const product = await create(request, { ...draft(), observations: 'Revisión de algodón' })
  const pdf = await request.get('/api/export', { params: { format: 'pdf', q: product.sku } })
  expect(pdf.status()).toBe(200)
  expect(pdf.headers()['content-disposition']).toContain('inventory.pdf')
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-')
  const excel = await request.get('/api/export', { params: { format: 'xlsx', q: product.sku } })
  expect(excel.status()).toBe(200)
  expect(excel.headers()['content-disposition']).toContain('inventory.xlsx')
  const xlsx = await excel.body()
  expect(xlsx.subarray(0, 2).toString()).toBe('PK')
  expect(xlsx.includes(Buffer.from('xl/worksheets/sheet1.xml'))).toBe(true)
})

test('catalog details, editable comments and mobile work notifications', async ({ page, request, browser, context, baseURL }) => {
  await login(request)
  const employee = await createEmployee(request)
  await login(context.request)
  const product = await create(context.request, { ...draft(), observations: 'Check sleeve length' })
  await page.goto(`/products?q=${product.sku}`)
  await expect(page.getByRole('columnheader', { name: 'Created (UTC−5)' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: product.name }).locator('time')).toHaveAttribute('datetime', product.created)
  await page.getByRole('button', { name: product.name, exact: true }).click()
  const details = page.getByRole('dialog', { name: product.name })
  await expect(details.getByText('Check sleeve length')).toBeVisible()
  await details.getByLabel('New comment').fill('First fitting complete')
  await details.getByRole('button', { name: 'Add comment' }).click()
  await details.getByRole('button', { name: 'Edit comment' }).click()
  await details.getByLabel('Edit comment').fill('Second fitting complete')
  await details.getByRole('button', { name: 'Save comment' }).click()
  await expect(details.getByText('Second fitting complete')).toBeVisible()
  await details.getByRole('button', { name: 'Assign task' }).click()
  const form = page.getByRole('dialog', { name: 'Assign task' })
  await form.getByLabel('Task', { exact: true }).fill('Verify size label')
  await form.getByLabel('Assign to').selectOption(employee.id)
  await form.getByRole('button', { name: 'Assign task' }).click()
  await expect(form).toBeHidden()

  const mobile = await browser.newContext({
    baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true
  })
  try {
    await login(mobile.request, { username: employee.username, password })
    const phone = await mobile.newPage()
    await phone.goto('/work')
    await phone.getByRole('button', { name: 'Notifications' }).click()
    await expect(phone.getByText('Verify size label')).toBeVisible()
    await phone.getByRole('button', { name: 'Mark read' }).click()
    await expect(phone.getByText('You are all caught up.')).toBeVisible()
  } finally {
    await mobile.close()
  }

  await details.getByRole('button', { name: 'Close', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export PDF' }).click()
  expect((await download).suggestedFilename()).toBe('inventory.pdf')
})

test('billing draft totals, versioning, PDF and role boundaries', async ({ page, context, playwright, baseURL }) => {
  const request = context.request
  await login(request)
  const employee = await createEmployee(request)
  const manager = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true })
  try {
    await login(manager, { username: employee.username, password })
    expect((await manager.get('/api/invoices')).status()).toBe(403)
  } finally {
    await manager.dispose()
  }

  const product = await create(request, draft())
  const input = {
    buyer: ' Sample   Buyer ', identification: crypto.randomUUID().slice(0, 12), payment: 'Card',
    lines: [{ product: product.id, quantity: 2, price: '12.35', tax: '15' }]
  }
  await submit(request, '/invoices', { ...input, buyer: '  ' }, 400)
  await page.goto('/billing')
  await page.getByRole('button', { name: 'New draft' }).click()
  const form = page.getByRole('dialog', { name: 'New invoice draft' })
  await form.getByLabel('Buyer name').fill(input.buyer)
  await form.getByLabel('Buyer identification').fill(input.identification)
  await form.getByLabel('Payment method').fill(input.payment)
  await form.getByLabel('Find a product').fill(product.sku)
  await form.getByLabel('Add a product').selectOption(product.id)
  await form.getByLabel('Quantity').fill('2')
  await form.getByLabel('Unit price (USD)').fill('12.35')
  await form.getByLabel('Tax (%)').fill('15')
  await form.getByRole('button', { name: 'Save draft' }).click()
  await expect(form).toBeHidden()
  const response = await request.get('/api/invoices')
  const draftInvoice = (await response.json()).find((item: { identification: string }) => item.identification === input.identification)
  expect(draftInvoice).toMatchObject({ buyer: 'Sample Buyer', net: '24.70', taxTotal: '3.71', total: '28.41', version: 1 })
  const result = await (await submit(request, `/invoices/${draftInvoice.id}`,
    { ...input, payment: 'Transfer', version: 1 }, 200, 'PATCH')).json()
  expect(result).toMatchObject({ payment: 'Transfer', version: 2 })
  await submit(request, `/invoices/${draftInvoice.id}`, { ...input, version: 1 }, 409, 'PATCH')
  const pdf = await request.get(`/api/invoices/${draftInvoice.id}/pdf`)
  expect(pdf.ok()).toBe(true)
  expect(pdf.headers()['content-disposition']).toContain('invoice-draft-')
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-')
  expect((await (await request.get(`/api/products/${product.id}`)).json()).stock).toBe(product.stock)
})

test('profile writes are private, versioned and share a cooldown', async ({ browser, request, playwright, baseURL }) => {
  await login(request)
  const employee = await createEmployee(request)
  const device = await browser.newContext({ baseURL, ignoreHTTPSErrors: true })
  const other = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true })
  try {
    await login(device.request, { username: employee.username, password })
    await login(other, { username: employee.username, password })
    expect((await request.get('/api/profile/avatar')).status()).toBe(404)
    const original = (await (await other.get('/api/profile')).json()).version
    const page = await device.newPage()
    await page.goto('/settings')
    await page.getByRole('button', { name: 'Edit profile' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit profile' })
    await editor.getByLabel('Full name').fill('María Álvarez')
    await editor.getByLabel('Phone').fill('+593 (99) 123-4567')
    await editor.getByLabel('Address').fill('Av. Quito 123')
    await editor.getByLabel('Profile photo').setInputFiles({
      name: 'profile.png', mimeType: 'image/png', buffer: pngFixture(2)
    })
    await editor.getByRole('button', { name: 'Save profile' }).click()
    await expect(editor).toBeHidden()
    await expect(page.getByText('Profile saved.')).toBeVisible()
    const value = await (await other.get('/api/profile')).json()
    expect(value).toMatchObject({
      version: original + 1, name: 'María Álvarez', phone: '+593991234567', address: 'Av. Quito 123', hasAvatar: true
    })
    expect((await other.get('/api/profile/avatar')).headers()['content-type']).toBe('image/jpeg')
    const stale = { ...value, version: original, name: 'Stale name' }
    await submit(other, '/profile', stale, 409, 'PATCH')
    await submit(other, '/profile', { ...value, name: 'Too fast' }, 429, 'PATCH')
    const directory = await (await request.get('/api/team')).json()
    expect(directory.find((item: { id: string }) => item.id === employee.id)).not.toHaveProperty('address')
    expect((await request.get('/api/profile/avatar')).status()).toBe(404)
  } finally {
    await device.close()
    await other.dispose()
  }
})

test('concurrent username claims stay isolated and renaming revokes previous sessions', async ({ request, playwright, baseURL }) => {
  await login(request)
  const first = await createEmployee(request)
  const second = await createEmployee(request)
  const a = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true })
  const b = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true })
  const spare = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true })
  try {
    await login(a, { username: first.username, password })
    await login(b, { username: second.username, password })
    await login(spare, { username: first.username, password })
    const destination = 'rename-' + crypto.randomUUID().slice(0, 10)
    async function rename(context: typeof a, person: typeof first) {
      return context.patch('/api/profile', {
        headers: { 'X-CSRF-TOKEN': await csrf(context) },
        data: { version: 1, username: destination, name: person.name, currentPassword: password }
      })
    }
    const responses = await Promise.all([rename(a, first), rename(b, second)])
    expect(responses.map(response => response.status()).sort()).toEqual([200, 409])
    const winner = responses[0].ok() ? first : second
    const loser = responses[0].ok() ? second : first
    const winnerSession = responses[0].ok() ? a : b
    const loserSession = responses[0].ok() ? b : a
    expect((await winnerSession.get('/api/profile')).status()).toBe(401)
    if (winner.id === first.id) expect((await spare.get('/api/profile')).status()).toBe(401)
    expect((await (await loserSession.get('/api/profile')).json()).id).toBe(loser.id)
    await login(winnerSession, { username: destination, password })
    const renamed = await (await winnerSession.get('/api/profile')).json()
    expect(renamed.id).toBe(winner.id)
    await submit(winnerSession, '/profile', {
      ...renamed, username: 'cooldown-' + crypto.randomUUID().slice(0, 8), currentPassword: password
    }, 429, 'PATCH')
    await submit(request, '/employees', { username: winner.username, name: 'Another employee', role: 'manager', password }, 409)
  } finally {
    await a.dispose()
    await b.dispose()
    await spare.dispose()
  }
})

test('catalog transfer streams a versioned contract and rejects managers', async ({ request, playwright, baseURL }) => {
  await login(request)
  const employee = await createEmployee(request)
  const manager = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true })
  try {
    await login(manager, { username: employee.username, password })
    expect((await manager.get('/api/catalog-transfer')).status()).toBe(403)
    const product = await create(request, draft())
    const token = await review(request, { action: 'delete', id: product.id, version: product.version })
    await submit(request, `/confirm/${token}`)
    const exportResponse = await request.get('/api/catalog-transfer')
    expect(exportResponse.ok()).toBeTruthy()
    const documents = (await exportResponse.text()).trim().split('\n').map(line => JSON.parse(line))
    expect(documents[0]).toMatchObject({ type: 'catalog', version: 1 })
    expect(documents.find(item => item.id === product.id)).toMatchObject({ type: 'product', archived: true, version: 2 })
    expect(documents.every(item => !('password' in item))).toBe(true)
  } finally {
    await manager.dispose()
  }
})
