import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { valueFixture, firstId } from '../fixtures/value'
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({
      json: valueFixture(new URL(route.request().url())),
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Request-ID',
      },
    }),
  )
})
for (const theme of ['light', 'dark'] as const) {
  test(`value predictions are accessible in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    if (theme === 'dark') await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/value')
    await page.getByLabel('Imported dataset').selectOption('retail-demo')
    await page.getByLabel('Prediction cutoff (UTC)').fill('2025-12-01')
    await page.getByRole('button', { name: 'Forecast customers' }).click()
    await expect(page.getByRole('table', { name: 'Customer spending forecasts' })).toContainText(
      firstId,
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const report = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
    ).toEqual([])
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(page.getByRole('table', { name: 'Customer spending forecasts' })).toContainText(
      (BigInt(firstId) + 25n).toString(),
    )
  })
}
