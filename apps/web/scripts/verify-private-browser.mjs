// Exercise the deployed application with disposable viewer credentials, never URL credentials.
import { chromium, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const base = 'http://127.0.0.1:8080'
const env = await readFile(new URL('../../../infra/production/.env.local', import.meta.url), 'utf8')
const values = [...env.matchAll(/^RETAILIQ_VIEWER_PASSWORD=([a-f0-9]{64})\r?$/gm)]
if (values.length !== 1) throw new Error('Invalid disposable viewer configuration')
const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    httpCredentials: { username: 'viewer', password: values[0][1], origin: base },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  async function selectWindow(path) {
    const response = await page.goto(base + path)
    if (response?.status() !== 200) throw new Error('Private app navigation failed: ' + path)
    await page.getByLabel('Imported dataset').selectOption('retail-demo')
    await page.getByLabel('Start date (UTC)').fill('2025-01-01')
    await page.getByLabel('End date (exclusive)').fill('2025-01-04')
    await page.getByRole('button', { name: 'Apply filters' }).click()
  }
  await selectWindow('/campaigns')
  const audience = page
    .locator('.riq-campaign-audience')
    .filter({
      has: page.locator('.riq-campaign-count').filter({ hasText: /^[1-9][\d,]*\s+eligible$/ }),
    })
    .first()
  await audience.click()
  await expect(page.getByRole('table', { name: 'Campaign audience preview' })).toBeVisible({
    timeout: 30_000,
  })
  await page.getByLabel('Campaign name').fill('Disposable retention plan')
  await page.getByLabel('Planned contacts').fill('1')
  await page.getByLabel(/Assumed cost per contact/).fill('0.10')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('heading', { name: 'Disposable retention plan' })).toBeVisible()
  await selectWindow('/products')
  await expect(page.getByRole('table', { name: 'Product performance' })).toBeVisible({
    timeout: 30_000,
  })
  await page.goto(base + '/model-operations')
  await page.getByLabel('Imported dataset').selectOption('retail-churn-demo')
  await expect(
    page.getByRole('table', { name: 'Churn intelligence baseline comparison' }),
  ).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Compare features' }).click()
  await expect(page.getByRole('table', { name: 'Feature mean shift' })).toBeVisible({
    timeout: 30_000,
  })
  await page.getByLabel('Imported dataset').selectOption('retail-recommendation-demo')
  await expect(
    page.getByRole('table', { name: 'Recommendations baseline comparison' }),
  ).toBeVisible({ timeout: 30_000 })
  await page.goto(base + '/business-insights')
  await page.getByLabel('Imported dataset').selectOption('retail-churn-demo')
  await page.getByLabel('Start date (UTC)').fill('2025-10-01')
  await page.getByLabel('End date (exclusive)').fill('2025-12-01')
  await page.getByRole('button', { name: 'Generate brief' }).click()
  await expect(page.getByRole('table', { name: 'Revenue evidence' })).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByText('Synthetic demonstration', { exact: true })).toBeVisible()
  await expect(page.getByText('Verified model inference', { exact: true })).toBeVisible()
  console.log(
    '[PASS] Authenticated browser campaign, product, model operations and business insights workflows with seeded data',
  )
} finally {
  await browser.close()
}
