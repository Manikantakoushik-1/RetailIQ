import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

async function checkAccessibility(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(tags).analyze()
  expect(
    results.violations.map(({ id, description, nodes }) => ({
      id,
      description,
      targets: nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
    })),
  ).toEqual([])
}

test.beforeEach(async ({ page }) => {
  // The browser suite tests frontend semantics, not the live API.
  await page.route('**/api/v1/status', (route) =>
    route.fulfill({
      json: { service: 'RetailIQ', version: '0.1.0', status: 'ok' },
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Request-ID',
        'X-Request-ID': 'browser-test',
      },
    }),
  )
})

const routes = [
  { path: '/', heading: 'Intelligence starts here.' },
  { path: '/design-system', heading: 'Component library' },
  { path: '/analytics-demo', heading: 'Analytics playground' },
]

for (const theme of ['light', 'dark'] as const) {
  for (const route of routes) {
    test(`axe: ${route.path} in ${theme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await page.goto(route.path)
      await expect(page.getByRole('heading', { name: route.heading, exact: true })).toBeVisible()
      if (route.path === '/')
        await expect(page.getByText('Connected', { exact: true })).toBeVisible()
      if (route.path === '/analytics-demo')
        await expect(page.locator('.riq-chart-host svg').first()).toBeVisible()
      if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/)
      else await expect(page.locator('html')).not.toHaveClass(/dark/)
      await checkAccessibility(page)
    })
  }
}

test('keyboard skip link and command palette retain usable focus', async ({ page }) => {
  await page.goto('/customers')
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  expect(new URL(page.url()).hash).toBe('')

  const trigger = page.getByRole('button', { name: 'Search navigation Ctrl K' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('combobox', { name: 'Find a page' })).toBeFocused()
  await checkAccessibility(page)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('mobile navigation, table scrolling and focus are usable at 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/customers')
  const open = page.getByRole('button', { name: 'Open navigation' })
  await open.click()
  const drawer = page.getByRole('dialog', { name: 'Navigation' })
  await expect(drawer).toBeVisible()
  await checkAccessibility(page)
  await drawer.getByRole('link', { name: 'Analytics playground' }).click()
  await expect(page.getByRole('heading', { name: 'Analytics playground' })).toBeVisible()
  await expect(drawer).not.toBeVisible()
  await expect(page.getByRole('main')).toBeFocused()
  const region = page.getByRole('region', { name: 'Demo orders scroll area' })
  await region.focus()
  await expect(region).toBeFocused()
  expect(await region.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await checkAccessibility(page)
})

test('chart instances survive filtering and theme changes; values reconcile', async ({ page }) => {
  await page.goto('/analytics-demo')
  const charts = page.locator('.riq-chart-host')
  await expect(charts).toHaveCount(2)
  await expect(charts.first().locator('svg')).toBeVisible()
  const ids = await charts.evaluateAll((elements) =>
    elements.map((node) => node.getAttribute('_echarts_instance_')),
  )
  expect(ids.every(Boolean)).toBe(true)
  await page.getByLabel('Month', { exact: true }).selectOption('2025-01')
  await page.getByLabel('Country', { exact: true }).selectOption('United Kingdom')
  await expect(page.getByText('£301.00', { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Dark theme' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  expect(
    await charts.evaluateAll((elements) =>
      elements.map((node) => node.getAttribute('_echarts_instance_')),
    ),
  ).toEqual(ids)
  await page.getByText('View chart values', { exact: true }).first().click()
  await expect(page.getByRole('table', { name: 'Monthly revenue values' })).toContainText('£301.00')
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await expect(page.getByText('£8,334.00', { exact: true }).first()).toBeVisible()
})

test('deferred chunks are fetched only when their pages are opened', async ({ page }) => {
  const requested = new Set<string>()
  page.on('request', (request) => requested.add(new URL(request.url()).pathname))
  await page.goto('/')
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
  const loaded = (pattern: RegExp) => [...requested].some((path) => pattern.test(path))
  const analytics = /\/assets\/analytics-playground-[^/]+\.js$/
  const showcase = /\/assets\/design-system-[^/]+\.js$/
  expect(loaded(analytics)).toBe(false)
  expect(loaded(showcase)).toBe(false)
  await page.getByRole('link', { name: 'Component library' }).click()
  await expect(page.getByRole('heading', { name: 'Component library' })).toBeVisible()
  expect(loaded(showcase)).toBe(true)
  expect(loaded(analytics)).toBe(false)
  await page.getByRole('link', { name: 'Analytics playground' }).click()
  await expect(page.getByRole('heading', { name: 'Analytics playground' })).toBeVisible()
  expect(loaded(analytics)).toBe(true)
})
