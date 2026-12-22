import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { customerFixture, firstId, secondPageId } from '../fixtures/customers'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({
      json: customerFixture(new URL(route.request().url())),
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Request-ID',
        'X-Request-ID': 'customer-browser',
      },
    }),
  )
})
async function scan(page: Page) {
  const report = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    report.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  ).toEqual([])
}
async function openCustomers(page: Page) {
  await page.goto('/customers')
  await page.getByLabel('Imported dataset').selectOption('retail-demo')
  await page.getByLabel('Start date (UTC)').fill('2025-01-01')
  await page.getByLabel('End date (exclusive)').fill('2025-01-04')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByRole('table', { name: 'Scored customers' })).toContainText(firstId)
  await expect(page.getByText('GBP 183.9500', { exact: true })).toBeVisible()
}
for (const theme of ['light', 'dark'] as const) {
  test(`customer workspace and profile are accessible in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await openCustomers(page)
    await scan(page)
    const trigger = page.getByRole('button', { name: 'View profile for customer ' + firstId })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Customer #' + firstId })
    await expect(dialog.getByText('Cotton tote')).toBeVisible()
    await dialog.getByText('View exact chart values').click()
    await expect(dialog.getByRole('table', { name: 'Net revenue series' })).toContainText(
      '−GBP 10.2500',
    )
    await scan(page)
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    await expect(trigger).toBeFocused()
  })
}
test('mobile customer workspace reflows, keeps scoped pagination and opens profile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openCustomers(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByRole('table', { name: 'Scored customers' })).toContainText(secondPageId)
  await page.getByRole('button', { name: /Less recent · high value.*13/ }).click()
  await expect(page.getByLabel('Segment filter')).toHaveValue('less_recent_high_value')
  await expect(page.getByText('Page 1', { exact: true })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Scored customers' })).toContainText(firstId)
  await scan(page)
  await page.getByRole('button', { name: 'View profile for customer ' + firstId }).click()
  const dialog = page.getByRole('dialog', { name: 'Customer #' + firstId })
  await expect(dialog.getByText('Cotton tote')).toBeVisible()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await scan(page)
})
test('customer workspace chunk is deferred until route navigation', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (req) => requests.push(new URL(req.url()).pathname))
  await page.goto('/')
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
  expect(requests.some((path) => /\/assets\/customers-[^/]+\.js$/.test(path))).toBe(false)
  await page.getByRole('link', { name: 'Customers', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Customers', exact: true })).toBeVisible()
  expect(requests.some((path) => /\/assets\/customers-[^/]+\.js$/.test(path))).toBe(true)
})
