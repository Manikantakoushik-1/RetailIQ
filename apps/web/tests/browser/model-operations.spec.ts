import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { monitoringFixture } from '../fixtures/model-operations'

for (const theme of ['light', 'dark'] as const) {
  test(`model operations and diagnostic accessibility in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ colorScheme: theme })
    const methods: string[] = []
    await page.route('**/api/v1/**', (route) => {
      methods.push(route.request().method())
      return route.fulfill({
        json: monitoringFixture(new URL(route.request().url())),
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'X-Request-ID',
          'X-Request-ID': 'monitoring-browser',
        },
      })
    })
    await page.goto('/model-operations')
    await page.getByLabel('Imported dataset').selectOption('retail-demo')
    await expect(
      page.getByRole('table', { name: 'Churn intelligence baseline comparison' }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Compare features' }).click()
    await expect(page.getByRole('table', { name: 'Feature mean shift' })).toContainText('+1.000')
    expect(methods.every((method) => method === 'GET')).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      result.violations.map(({ id, nodes }) => ({
        id,
        targets: nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
      })),
    ).toEqual([])
  })
}
