import { readFileSync } from 'node:fs'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const KiB = 1024
export const budgets = Object.freeze({
  initialJs: 150 * KiB,
  initialCss: 12 * KiB,
  initialTotal: 165 * KiB,
  analytics: 220 * KiB,
  showcase: 30 * KiB,
  liveAnalytics: 40 * KiB,
  dataImports: 35 * KiB,
  customers: 45 * KiB,
  churn: 30 * KiB,
  value: 30 * KiB,
  recommendations: 30 * KiB,
  products: 30 * KiB,
  campaigns: 45 * KiB,
  modelOperations: 35 * KiB,
  businessInsights: 35 * KiB,
})

// Follow static imports only. Dynamic imports are measured separately.
export function collectAssets(manifest, entry) {
  const files = new Set()
  const chunks = new Set()
  function visit(key) {
    if (chunks.has(key)) return
    const chunk = manifest[key]
    if (!chunk || typeof chunk.file !== 'string') throw new Error(`Missing manifest chunk: ${key}`)
    chunks.add(key)
    files.add(chunk.file)
    for (const asset of [...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(asset)
    for (const dependency of chunk.imports ?? []) visit(dependency)
  }
  visit(entry)
  return { files, chunks }
}

export function summarizeAssets(files, readAsset) {
  const totals = { js: 0, css: 0, total: 0, raw: 0 }
  for (const name of files) {
    const bytes = readAsset(name)
    const compressible = /\.(?:js|mjs|css|html|svg|json)$/i.test(name)
    const transfer = compressible ? gzipSync(bytes).length : bytes.length
    totals.raw += bytes.length
    totals.total += transfer
    if (/\.m?js$/i.test(name)) totals.js += transfer
    if (/\.css$/i.test(name)) totals.css += transfer
  }
  return totals
}

export function analyzeBundle(manifest, readAsset, limits = budgets) {
  const initial = collectAssets(manifest, 'index.html')
  const initialSizes = summarizeAssets(
    new Set([...initial.files, 'index.html', 'retailiq.svg']),
    readAsset,
  )
  const failures = []
  function requireBudget(label, actual, limit) {
    if (actual > limit) failures.push(`${label}: ${actual} bytes exceeds ${limit} bytes`)
  }
  requireBudget('Initial JavaScript', initialSizes.js, limits.initialJs)
  requireBudget('Initial CSS', initialSizes.css, limits.initialCss)
  requireBudget('Initial total', initialSizes.total, limits.initialTotal)
  function measureLazy(entry, label, limit) {
    if (!manifest[entry]?.isDynamicEntry || initial.chunks.has(entry)) {
      throw new Error(`${label} must remain a deferred route`)
    }
    const lazy = collectAssets(manifest, entry)
    const extra = new Set([...lazy.files].filter((file) => !initial.files.has(file)))
    if (!extra.has(manifest[entry].file)) throw new Error(`${label} is in the initial bundle`)
    const sizes = summarizeAssets(extra, readAsset)
    requireBudget(label, sizes.total, limit)
    return sizes
  }
  return {
    initial: initialSizes,
    analytics: measureLazy(
      'src/pages/analytics-playground.tsx',
      'Analytics incremental',
      limits.analytics,
    ),
    showcase: measureLazy('src/pages/design-system.tsx', 'Showcase incremental', limits.showcase),
    liveAnalytics: measureLazy(
      'src/pages/live-analytics.tsx',
      'Live analytics incremental',
      limits.liveAnalytics,
    ),
    dataImports: measureLazy(
      'src/pages/data-imports.tsx',
      'Data imports incremental',
      limits.dataImports,
    ),
    customers: measureLazy('src/pages/customers.tsx', 'Customers incremental', limits.customers),
    churn: measureLazy('src/pages/churn.tsx', 'Churn incremental', limits.churn),
    value: measureLazy('src/pages/value.tsx', 'Value incremental', limits.value),
    recommendations: measureLazy(
      'src/pages/recommendations.tsx',
      'Recommendations incremental',
      limits.recommendations,
    ),
    products: measureLazy('src/pages/products.tsx', 'Products incremental', limits.products),
    campaigns: measureLazy('src/pages/campaigns.tsx', 'Campaigns incremental', limits.campaigns),
    businessInsights: measureLazy(
      'src/pages/business-insights.tsx',
      'Business insights incremental',
      limits.businessInsights,
    ),
    modelOperations: measureLazy(
      'src/pages/model-operations.tsx',
      'Model operations incremental',
      limits.modelOperations,
    ),
    failures,
  }
}

function main() {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8'))
  const result = analyzeBundle(manifest, (name) => {
    const absolute = resolve(dist, name)
    const rel = relative(dist, absolute)
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error('Manifest asset path escapes dist')
    }
    return readFileSync(absolute)
  })
  const format = (bytes) => `${(bytes / KiB).toFixed(2)} KiB`
  console.table(
    Object.fromEntries(
      [
        'initial',
        'analytics',
        'showcase',
        'liveAnalytics',
        'dataImports',
        'customers',
        'churn',
        'value',
        'recommendations',
        'products',
        'campaigns',
        'modelOperations',
        'businessInsights',
      ].map((key) => [
        key,
        {
          JavaScript: format(result[key].js),
          CSS: format(result[key].css),
          'Estimated transfer': format(result[key].total),
          Uncompressed: format(result[key].raw),
        },
      ]),
    ),
  )
  if (result.failures.length) {
    for (const failure of result.failures) console.error(`[FAIL] ${failure}`)
    process.exitCode = 1
  } else {
    console.log('All bundle budgets passed. Deferred routes verified.')
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
