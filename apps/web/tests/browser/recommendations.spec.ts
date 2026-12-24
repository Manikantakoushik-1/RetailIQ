import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { recFixture } from '../fixtures/recommendations'
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({
      json: recFixture(new URL(route.request().url())),
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Request-ID',
      },
    }),
  )
})
for (const theme of ['light', 'dark'] as const) {
  test('recommendation workflow in ' + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    if (theme === 'dark') await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/recommendations')
    await page.getByLabel('Imported dataset').selectOption('retail-demo')
    await expect(page.getByRole('table', { name: 'Ranked product recommendations' })).toContainText(
      'Pour-over brewer',
    )
    await page
      .getByRole('button', { name: 'Explore related products for Pour-over brewer' })
      .click()
    await expect(page.getByRole('table', { name: 'Ranked product recommendations' })).toContainText(
      'Coffee filters',
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const report = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
    ).toEqual([])
  })
}
