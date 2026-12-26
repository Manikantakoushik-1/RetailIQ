import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFile } from 'node:fs/promises'
import { customerFixture, firstId } from '../fixtures/customers'

for (const theme of ['light', 'dark'] as const) {
  test(`campaign planning, export and accessibility in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ colorScheme: theme })
    const methods: string[] = []
    await page.route('**/api/v1/**', (route) => {
      methods.push(route.request().method())
      return route.fulfill({
        json: customerFixture(new URL(route.request().url())),
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'X-Request-ID',
          'X-Request-ID': 'campaign-browser',
        },
      })
    })
    await page.goto('/campaigns')
    await page.getByLabel('Imported dataset').selectOption('retail-demo')
    await page.getByLabel('Start date (UTC)').fill('2025-01-01')
    await page.getByLabel('End date (exclusive)').fill('2025-01-04')
    await page.getByRole('button', { name: 'Apply filters' }).click()
    await expect(page.getByRole('table', { name: 'Campaign audience preview' })).toContainText(
      firstId,
    )
    await page.getByLabel('Campaign name').fill('Win-back plan')
    await page.getByLabel('Planned contacts').fill('10')
    await page.getByLabel(/Assumed cost per contact/).fill('0.0123')
    await page.getByRole('button', { name: 'Save draft' }).click()
    await expect(page.getByRole('heading', { name: 'Win-back plan' })).toBeVisible()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON for Win-back plan' }).click(),
    ])
    const path = await download.path()
    expect(path).not.toBeNull()
    const content = await readFile(path!, 'utf8')
    expect(content).not.toContain(firstId)
    expect(JSON.parse(content)).toMatchObject({
      status: 'draft',
      planned_contacts: 10,
      estimated_cost: '0.1230',
    })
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
