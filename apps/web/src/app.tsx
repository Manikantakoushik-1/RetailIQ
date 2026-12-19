import { lazy, Suspense, Component, type ReactNode } from 'react'
import { Route, Routes } from 'react-router-dom'
import { Shell } from '@/components/shell'
import { Overview } from '@/pages/overview'
import { PlannedPage, SettingsPage, NotFound } from '@/pages/other'
import { allRoutes } from '@/lib/navigation'
import { Button } from '@/components/ui/button'
import { DesignSystemPage } from '@/pages/design-system'
const AnalyticsPlayground = lazy(() => import('@/pages/analytics-playground'))
export function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Overview />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="design-system" element={<DesignSystemPage />} />
        <Route
          path="analytics-demo"
          element={
            <Suspense fallback={<p role="status">Loading analytics playground…</p>}>
              <AnalyticsPlayground />
            </Suspense>
          }
        />
        {allRoutes
          .filter(
            (r) =>
              r.path !== '/' &&
              r.path !== '/settings' &&
              r.path !== '/design-system' &&
              r.path !== '/analytics-demo',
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
