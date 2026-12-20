import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { fixture } from '../fixtures/live-data'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({
      json: fixture(new URL(route.request().url())),
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Request-ID',
        'X-Request-ID': 'live-browser',
      },
    }),
  )
})
async function scan(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    result.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
    })),
  ).toEqual([])
}
async function selectDataset(page: Page) {
  await page.getByLabel('Imported dataset').selectOption('retail-demo')
}
async function runAnalytics(page: Page) {
  await page.goto('/analytics')
  await selectDataset(page)
  await page.getByLabel('Start date (UTC)').fill('2025-01-01')
  await page.getByLabel('End date (exclusive)').fill('2025-01-04')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByText('GBP 28.7500', { exact: true }).first()).toBeVisible()
}
for (const theme of ['light', 'dark'] as const) {
  test(`live analytics renders signed revenue and passes axe in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await runAnalytics(page)
    await page.getByText('View exact chart values').click()
    await expect(page.getByRole('table', { name: 'Net revenue series' })).toContainText(
      '−GBP 10.2500',
    )
    await expect(page.locator('.riq-live-negative span').last()).toHaveCSS('height', /[1-9]/)
    await scan(page)
  })
}
test('mobile analytics and imports reflow and support cursor pagination', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await runAnalytics(page)
  await expect(page.getByRole('heading', { name: 'Net revenue over time' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await scan(page)
  await page.goto('/imports')
  await selectDataset(page)
  await expect(page.getByRole('table', { name: 'Import batches' })).toContainText('succeeded')
  await expect(page.getByText('O001')).toBeVisible()
  const card = page.getByRole('region', { name: 'Imported transactions scroll area' }).locator('..')
  await card.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByText('O002')).toBeVisible()
  await page.getByLabel('Order type').selectOption('return')
  await expect(page.getByText('R001')).toBeVisible()
  await expect(page.getByText('−GBP 10.2500')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await scan(page)
})
