import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { analyzeBundle, collectAssets, summarizeAssets, budgets } from '../scripts/check-bundle.mjs'

const analyticKey = 'src/pages/analytics-playground.tsx'
const showcaseKey = 'src/pages/design-system.tsx'
const liveKey = 'src/pages/live-analytics.tsx'
const importsKey = 'src/pages/data-imports.tsx'
const customersKey = 'src/pages/customers.tsx'
const churnKey = 'src/pages/churn.tsx'
const valueKey = 'src/pages/value.tsx'
const recommendationKey = 'src/pages/recommendations.tsx'
const productsKey = 'src/pages/products.tsx'
const modelOpsKey = 'src/pages/model-operations.tsx'
const insightsKey = 'src/pages/business-insights.tsx'
const campaignsKey = 'src/pages/campaigns.tsx'
function manifest() {
  return {
    'index.html': {
      file: 'index.js',
      css: ['index.css'],
      imports: ['shared'],
      dynamicImports: [
        analyticKey,
        showcaseKey,
        liveKey,
        importsKey,
        customersKey,
        churnKey,
        valueKey,
        recommendationKey,
        productsKey,
        campaignsKey,
        modelOpsKey,
        insightsKey,
      ],
    },
    shared: { file: 'shared.js', css: ['shared.css'] },
    [analyticKey]: {
      file: 'analytics.js',
      css: ['analytics.css'],
      imports: ['shared'],
      isDynamicEntry: true,
    },
    [showcaseKey]: { file: 'showcase.js', imports: ['shared'], isDynamicEntry: true },
    [liveKey]: { file: 'live.js', imports: ['shared'], isDynamicEntry: true },
    [importsKey]: { file: 'imports.js', imports: ['shared'], isDynamicEntry: true },
    [insightsKey]: { file: 'business-insights.js', imports: ['shared'], isDynamicEntry: true },
    [modelOpsKey]: { file: 'model-operations.js', imports: ['shared'], isDynamicEntry: true },
    [campaignsKey]: { file: 'campaigns.js', imports: ['shared'], isDynamicEntry: true },
    [productsKey]: { file: 'products.js', imports: ['shared'], isDynamicEntry: true },
    [recommendationKey]: { file: 'recommendations.js', imports: ['shared'], isDynamicEntry: true },
    [valueKey]: { file: 'value.js', imports: ['shared'], isDynamicEntry: true },
    [churnKey]: { file: 'churn.js', imports: ['shared'], isDynamicEntry: true },
    [customersKey]: { file: 'customers.js', imports: ['shared'], isDynamicEntry: true },
  }
}
const readAsset = (name) => Buffer.from(`fixture data ${name}`)

test('initial assets follow only static imports', () => {
  assert.deepEqual([...collectAssets(manifest(), 'index.html').files].sort(), [
    'index.css',
    'index.js',
    'shared.css',
    'shared.js',
  ])
})
test('shared assets are not counted twice in lazy route transfer', () => {
  const result = analyzeBundle(manifest(), readAsset)
  assert.deepEqual(
    result.analytics,
    summarizeAssets(new Set(['analytics.js', 'analytics.css']), readAsset),
  )
  assert.equal(result.failures.length, 0)
})
test('bundle check rejects eager analytics and showcase imports', () => {
  for (const key of [
    analyticKey,
    showcaseKey,
    liveKey,
    importsKey,
    customersKey,
    churnKey,
    valueKey,
    recommendationKey,
    productsKey,
    campaignsKey,
    modelOpsKey,
    insightsKey,
  ]) {
    const input = manifest()
    input['index.html'].imports.push(key)
    assert.throws(() => analyzeBundle(input, readAsset), /deferred route/)
  }
})
test('bundle check fails closed for a missing manifest dependency', () => {
  const input = manifest()
  input['index.html'].imports.push('missing')
  assert.throws(() => analyzeBundle(input, readAsset), /Missing manifest chunk/)
})
test('budget violations fail even if other budgets pass', () => {
  const result = analyzeBundle(manifest(), readAsset, { ...budgets, initialJs: 1, analytics: 1 })
  assert.equal(result.failures.length, 2)
})

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const boot = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
function theme(preference, systemDark, storageFails = false) {
  const root = {
    style: {},
    classList: {
      toggle: (name, value) => {
        assert.equal(name, 'dark')
        root.dark = value
      },
    },
  }
  runInNewContext(boot, {
    document: { documentElement: root },
    window: { matchMedia: () => ({ matches: systemDark }) },
    localStorage: {
      getItem: (key) => {
        assert.equal(key, 'retailiq-theme')
        if (storageFails) throw new Error('storage denied')
        return preference
      },
    },
  })
  return [root.dark, root.style.colorScheme]
}
test('prepaint theme honors explicit light and dark preferences', () => {
  assert.deepEqual(theme('light', true), [false, 'light'])
  assert.deepEqual(theme('dark', false), [true, 'dark'])
})
test('prepaint theme defaults to system for absent or invalid preference', () => {
  assert.deepEqual(theme(null, true), [true, 'dark'])
  assert.deepEqual(theme('invalid', false), [false, 'light'])
})
test('prepaint theme remains usable when storage is unavailable', () => {
  assert.deepEqual(theme(null, true, true), [true, 'dark'])
})
