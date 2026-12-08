import { expect, test } from '@playwright/test'
import { create, credentials, draft, login, pngFixture, upload } from './support'

test('employee sign-in, navigation and responsive layout', async ({ page, isMobile }) => {
  await page.goto('/inventory')
  const account = credentials()
  await page.getByLabel('Username').fill(account.username)
  await page.getByLabel('Password', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Inventory', exact: true })).toBeVisible()
  const dimensions = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: window.innerWidth
  }))
  expect(dimensions.document).toBe(dimensions.viewport)
  if (isMobile) {
    const filters = page.getByRole('button', { name: 'Filters', exact: true })
    await expect(filters).toHaveAttribute('aria-expanded', 'false')
    await filters.click()
    await expect(page.getByLabel('Search products')).toBeVisible()
  } else {
    await expect(page.getByLabel('Search products')).toBeVisible()
  }
  await page.getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Employees' })).toBeVisible()
})

test('four photos can be browsed using gallery controls', async ({ page, context }) => {
  await login(context.request)
  const product = await create(context.request, { ...draft(), images: {
    front: await upload(context.request), back: await upload(context.request, pngFixture(2)),
    detail: await upload(context.request, pngFixture(3)), 'on-model': await upload(context.request, pngFixture(4))
  } })
  await page.goto(`/products?q=${product.sku}`)
  await page.getByRole('button', { name: `View photos of ${product.name}` }).click()
  const dialog = page.getByRole('dialog', { name: product.name })
  await expect(dialog.getByText('Front · 1 of 4')).toBeVisible()
  await dialog.getByRole('button', { name: 'Next photo' }).click()
  await expect(dialog.getByText('Back · 2 of 4')).toBeVisible()
  await dialog.getByRole('button', { name: 'On model view' }).click()
  await expect(dialog.getByText('On model · 4 of 4')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dialog).toBeHidden()
})

test('editor uploads all four views and keeps them after confirmation', async ({ page, context }) => {
  await login(context.request)
  const sample = draft()
  await page.goto('/products')
  await page.getByRole('button', { name: 'Add product', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Add product' })
  await editor.getByLabel('Product name').fill(sample.name)
  await editor.getByLabel('SKU').fill(sample.sku)
  await editor.getByLabel('Category').fill(sample.category)
  await editor.getByLabel('Color').fill(sample.color)
  await editor.getByLabel('Size', { exact: true }).fill(sample.size)
  for (const [index, view] of ['Front', 'Back', 'Detail', 'On model'].entries()) {
    await editor.getByLabel(`Upload ${view} photo`).setInputFiles({
      name: 'sample.png', mimeType: 'image/png', buffer: pngFixture(index + 1)
    })
  }
  await editor.getByRole('button', { name: 'Review change' }).click()
  const confirmation = page.getByRole('dialog', { name: 'Confirm change' })
  await expect(confirmation.getByRole('img', { name: /^(Front|Back|Detail|On model)$/ })).toHaveCount(4)
  await confirmation.getByRole('button', { name: 'Confirm change' }).click()
  await expect(confirmation).toBeHidden()
  const response = await context.request.get('/api/products', { params: { q: sample.sku.trim() } })
  const data = await response.json()
  expect(Object.keys(data.items[0].images)).toHaveLength(4)
})
