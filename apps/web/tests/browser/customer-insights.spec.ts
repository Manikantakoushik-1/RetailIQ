import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { insightFixture } from '../fixtures/customer-insights'
import { firstId } from '../fixtures/customers'
for (const theme of ['light', 'dark'] as const) {
  test('integrated customer intelligence in ' + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    if (theme === 'dark') await page.setViewportSize({ width: 375, height: 812 })
    await page.route('**/api/v1/**', (route) =>
      route.fulfill({
        json: insightFixture(new URL(route.request().url())),
        headers: { 'Access-Control-Allow-Origin': '*' },
      }),
    )
    await page.goto('/customers')
    await page.getByLabel('Imported dataset').selectOption('retail-demo')
    await page.getByLabel('Start date (UTC)').fill('2025-12-01')
    await page.getByLabel('End date (exclusive)').fill('2025-12-04')
    await page.getByRole('button', { name: 'Apply filters' }).click()
    await page.getByRole('button', { name: 'View profile for customer ' + firstId }).click()
    const dialog = page.getByRole('dialog', { name: 'Customer #' + firstId })
    await dialog.getByRole('button', { name: 'Load intelligence' }).click()
    await expect(dialog.getByText('70.0%')).toBeVisible()
    await expect(
      dialog.getByRole('table', { name: 'Recommended products for this customer' }),
    ).toBeVisible()
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    const report = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
    ).toEqual([])
  })
}
