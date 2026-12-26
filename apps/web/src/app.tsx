import { lazy, Component, type ReactNode } from 'react'
import { Route, Routes } from 'react-router-dom'
import { Shell } from '@/components/shell'
import { Overview } from '@/pages/overview'
import { PlannedPage, SettingsPage, NotFound } from '@/pages/other'
import { allRoutes } from '@/lib/navigation'
import { Button } from '@/components/ui/button'
import { DeferredPage } from '@/components/deferred-page'
const DesignSystemPage = lazy(async () => ({
  default: (await import('@/pages/design-system')).DesignSystemPage,
}))
const AnalyticsPlayground = lazy(() => import('@/pages/analytics-playground'))
const LiveAnalytics = lazy(() => import('@/pages/live-analytics'))
const DataImports = lazy(() => import('@/pages/data-imports'))
const Customers = lazy(() => import('@/pages/customers'))
const Churn = lazy(() => import('@/pages/churn'))
const Recommendations = lazy(() => import('@/pages/recommendations'))
const BusinessInsights = lazy(() => import('@/pages/business-insights'))
const ModelOperations = lazy(() => import('@/pages/model-operations'))
const Campaigns = lazy(() => import('@/pages/campaigns'))
const Products = lazy(() => import('@/pages/products'))
const Value = lazy(() => import('@/pages/value'))
export function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Overview />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route
          path="design-system"
          element={
            <DeferredPage title="Component library">
              <DesignSystemPage />
            </DeferredPage>
          }
        />
        <Route
          path="analytics-demo"
          element={
            <DeferredPage title="Analytics playground">
              <AnalyticsPlayground />
            </DeferredPage>
          }
        />
        <Route
          path="analytics"
          element={
            <DeferredPage title="Analytics">
              <LiveAnalytics />
            </DeferredPage>
          }
        />
        <Route
          path="imports"
          element={
            <DeferredPage title="Data imports">
              <DataImports />
            </DeferredPage>
          }
        />
        <Route
          path="customers"
          element={
            <DeferredPage title="Customers">
              <Customers />
            </DeferredPage>
          }
        />
        <Route
          path="churn"
          element={
            <DeferredPage title="Churn intelligence">
              <Churn />
            </DeferredPage>
          }
        />
        <Route
          path="value"
          element={
            <DeferredPage title="Customer value">
              <Value />
            </DeferredPage>
          }
        />
        <Route
          path="recommendations"
          element={
            <DeferredPage title="Product recommendations">
              <Recommendations />
            </DeferredPage>
          }
        />
        <Route
          path="products"
          element={
            <DeferredPage title="Products">
              <Products />
            </DeferredPage>
          }
        />
        <Route
          path="campaigns"
          element={
            <DeferredPage title="Campaigns">
              <Campaigns />
            </DeferredPage>
          }
        />
        <Route
          path="model-operations"
          element={
            <DeferredPage title="Model operations">
              <ModelOperations />
            </DeferredPage>
          }
        />
        <Route
          path="business-insights"
          element={
            <DeferredPage title="Business insights">
              <BusinessInsights />
            </DeferredPage>
          }
        />
        {allRoutes
          .filter(
            (r) =>
              r.path !== '/' &&
              r.path !== '/settings' &&
              r.path !== '/design-system' &&
              r.path !== '/analytics-demo' &&
              r.path !== '/analytics' &&
              r.path !== '/imports' &&
              r.path !== '/customers' &&
              r.path !== '/churn' &&
              r.path !== '/value' &&
              r.path !== '/recommendations' &&
              r.path !== '/products' &&
              r.path !== '/campaigns' &&
              r.path !== '/model-operations' &&
              r.path !== '/business-insights',
          )
          .map((r) => (
            <Route
              key={r.path}
              path={r.path.slice(1)}
              element={<PlannedPage title={r.label} detail={r.detail} />}
            />
          ))}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <main className="fatal-error">
        <h1>RetailIQ could not load</h1>
        <p>Reload to recover the workspace.</p>
        <Button onClick={() => window.location.reload()}>Reload application</Button>
      </main>
    ) : (
      this.props.children
    )
  }
}
