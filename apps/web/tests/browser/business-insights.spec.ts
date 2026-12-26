import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { businessFixture, insightWindow } from '../fixtures/business-insights'

for (const theme of ['light', 'dark'] as const) {
  test(`business decision brief and evidence are accessible in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ colorScheme: theme })
    const methods: string[] = []
    await page.route('**/api/v1/**', (route) => {
      methods.push(route.request().method())
      return route.fulfill({
        json: businessFixture(new URL(route.request().url())),
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'X-Request-ID',
          'X-Request-ID': 'insights-browser',
        },
      })
    })
    await page.goto('/business-insights')
    await page.getByLabel('Imported dataset').selectOption('retail-demo')
    await page.getByLabel('Start date (UTC)').fill(insightWindow.start)
    await page.getByLabel('End date (exclusive)').fill(insightWindow.end)
    await page.getByRole('button', { name: 'Generate brief' }).click()
    await expect(page.getByRole('table', { name: 'Revenue evidence' })).toContainText('GBP 80.0000')
    await expect(page.getByText('Synthetic demonstration')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Review customers flagged by the model' }),
    ).toBeVisible()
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
