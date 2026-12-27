// Run against an isolated static server; no network/API dependencies.
import { chromium, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const dir = fileURLToPath(new URL('../../../demo/', import.meta.url))
const mime = {
  'index.html': 'text/html',
  'app.js': 'text/javascript',
  'styles.css': 'text/css',
  'snapshot.json': 'application/json',
  'retailiq.svg': 'image/svg+xml',
}
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  const file = path === '/retailiq/' ? 'index.html' : path.replace(/^\/retailiq\//, '')
  if (!Object.hasOwn(mime, file)) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'Content-Type': mime[file] })
  res.end(await readFile(join(dir, file)))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => requests.push(r.url()))
  await page.goto(base + '/retailiq/')
  await expect(page.getByRole('heading', { name: 'Executive overview' })).toBeVisible()
  const initial = await page.locator('.metric strong').first().textContent()
  await expect(page.locator('.metric strong').first()).toHaveText('₹94,46,100')
  await expect(page.getByText('fixed demo rate of ₹100 per £1', { exact: false })).toBeVisible()
  await page.getByLabel('Historical window').selectOption('30')
  await expect(page.locator('.metric strong').first()).not.toHaveText(initial)
  await page.getByRole('link', { name: 'Customers', exact: true }).click()
  await expect(page.getByRole('table', { name: 'Customer data' })).toBeVisible()
  await page.getByRole('link', { name: 'Skip to dashboard' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#main')).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Customer intelligence' })).toBeVisible()
  await page.getByLabel('Search').fill('C-001')
  await expect(page.getByRole('table')).toContainText('C-001')
  await page.getByLabel('Search').fill('not a customer')
  await expect(page.getByRole('table')).toContainText('No matching rows')
  await page.getByRole('link', { name: 'Products', exact: true }).click()
  await page.getByLabel('Category').selectOption('Tea')
  await expect(page.locator('tbody tr')).toHaveCount(5)
  await page.getByRole('link', { name: 'Churn intelligence', exact: true }).first().click()
  await expect(page.getByText('Held-out ROC-AUC')).toBeVisible()
  await page.getByRole('link', { name: 'Customer value', exact: true }).click()
  await expect(page.getByText('Mean absolute error')).toBeVisible()
  await page.getByRole('link', { name: 'Recommendations', exact: true }).click()
  const before = await page.locator('tbody').textContent()
  await page.getByLabel('Seed product').selectOption('5')
  await expect(page.locator('tbody')).not.toHaveText(before)
  await page.getByRole('link', { name: 'Campaign planning', exact: true }).click()
  await expect(page.getByLabel('Cost per contact (INR)')).toHaveValue('25')
  await page.getByLabel('Planned contacts').fill('1')
  await page.getByLabel('Cost per contact (INR)').fill('42.50')
  await expect(page.getByRole('status')).toHaveText('Estimated budget: ₹42.50')
  await page.getByLabel('Planned contacts').fill('0')
  await expect(page.getByRole('status')).toHaveText('Estimated budget: ₹0.00')
  await page.getByLabel('Planned contacts').fill('999999')
  await expect(page.getByRole('status')).toContainText('within the eligible audience')
  await page.getByRole('link', { name: 'Model operations', exact: true }).click()
  await expect(page.getByRole('table', { name: 'Model evaluation' })).toBeVisible()
  await page.getByRole('link', { name: 'Architecture', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Public demo boundary' })).toBeVisible()
  for (const route of [
    'overview',
    'customers',
    'products',
    'churn',
    'value',
    'recommendations',
    'campaigns',
    'models',
    'architecture',
  ]) {
    await page.locator('nav a[href="#' + route + '"]').click()
    const report = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze()
    if (report.violations.length)
      throw Error(
        'Accessibility violations on ' +
          route +
          ': ' +
          report.violations.map((v) => v.id).join(', '),
      )
  }
  await page.getByRole('button', { name: 'Switch color theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.locator('nav a[href="#overview"]').click()
  const light = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  if (light.violations.length) throw Error('Light theme accessibility violations')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('heading', { name: 'Executive overview' })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  if (overflow) throw Error('Mobile horizontal overflow')
  if (errors.length) throw Error('Browser errors: ' + errors.join('; '))
  if (requests.some((u) => !u.startsWith(base + '/retailiq/') && !u.startsWith('data:')))
    throw Error('Unexpected external network request')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Executive overview' })).toBeVisible()
  console.log(
    '[PASS] Public demo navigation, filters, search, predictions, recommendation selection, planning, theme, mobile and refresh; no external requests',
  )
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
}
