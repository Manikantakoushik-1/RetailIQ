import { ArrowLeft, Layers3, Palette } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '@/components/ui/card'
import { ThemeSelector } from '@/components/shell'
export function PlannedPage({ title, detail }: { title: string; detail: string }) {
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span /> Planned module
          </p>
          <h1>{title}</h1>
          <p>{detail}</p>
        </div>
      </div>
      <Card className="empty-state">
        <div className="icon-tile">
          <Layers3 size={28} />
        </div>
        <h2>Not available yet</h2>
        <p>
          This route is ready for its future implementation. No live business data or predictions
          are available in Module 0.4.
        </p>
        <Link className="button button-outline" to="/">
          <ArrowLeft size={16} /> Back to overview
        </Link>
      </Card>
    </>
  )
}
export function SettingsPage() {
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span /> Workspace
          </p>
          <h1>Settings</h1>
          <p>Personalize your local development workspace.</p>
        </div>
      </div>
      <Card className="settings-panel">
        <div className="panel-heading">
          <div className="icon-tile">
            <Palette size={22} />
          </div>
          <div>
            <h2>Appearance</h2>
            <p>Choose light, dark or system theme. Saved in this browser.</p>
          </div>
        </div>
        <ThemeSelector />
      </Card>
    </>
  )
}
export function NotFound() {
  return (
    <Card className="empty-state">
      <h1>Page not found</h1>
      <p>There is no RetailIQ page at this address.</p>
      <Link className="button button-outline" to="/">
        <ArrowLeft size={16} /> Back to overview
      </Link>
    </Card>
  )
}
