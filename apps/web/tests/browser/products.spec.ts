import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { fixture } from '../fixtures/live-data'

for (const theme of ['light', 'dark'] as const) {
  test(`product workspace is responsive and accessible in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ colorScheme: theme })
    await page.route('**/api/v1/**', (route) => {
      const url = new URL(route.request().url())
      const result = fixture(url)
      return route.fulfill({
        json: url.pathname.endsWith('/analytics/products')
          ? {
              ...(result as object),
              limit: Number(url.searchParams.get('limit')),
              truncated: false,
            }
          : result,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'X-Request-ID',
          'X-Request-ID': 'products-browser',
        },
      })
    })
    await page.goto('/products')
    await page.getByLabel('Imported dataset').selectOption('retail-demo')
    await page.getByLabel('Start date (UTC)').fill('2025-01-01')
    await page.getByLabel('End date (exclusive)').fill('2025-01-04')
    await page.getByRole('button', { name: 'Apply filters' }).click()
    const table = page.getByRole('table', { name: 'Product performance' })
    await expect(table).toContainText('GBP 10.2500')
    await table.getByRole('button', { name: 'Cotton tote' }).click()
    await expect(page.getByRole('heading', { name: 'Product details' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((n) => n.target) })),
    ).toEqual([])
  })
}
