import { Component, Suspense, type ReactNode } from 'react'
import { Button } from './ui/button'

class RouteErrorBoundary extends Component<
  { children: ReactNode; title: string },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return (
        <section className="riq-route-status" aria-label={this.props.title}>
          <h1>{this.props.title}</h1>
          <p role="alert">
            This page could not load. Reload to retrieve the latest application files.
          </p>
          <Button onClick={() => window.location.reload()}>Reload application</Button>
        </section>
      )
    }
    return this.props.children
  }
}

export function DeferredPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <RouteErrorBoundary key={title} title={title}>
      <Suspense
        fallback={
          <div className="riq-route-status" role="status">
            Loading {title.toLowerCase()}…
          </div>
        }
      >
        {children}
      </Suspense>
    </RouteErrorBoundary>
  )
}
