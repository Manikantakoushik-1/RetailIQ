import { useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { Menu, X, PanelLeft, Sun, Moon, Monitor, ChevronRight, Command } from 'lucide-react'
import { navigation, allRoutes } from '@/lib/navigation'
import { useTheme } from '@/lib/theme-provider'
import { Button } from './ui/button'
import { ShellActions } from './shell-actions'
import { useSidebarPreference } from '@/lib/shell-preferences'

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <>
      <div className="brand">
        <img src="/retailiq.svg" alt="" width="40" height="40" />
        <div>
          <strong>
            RetailIQ<span>.</span>
          </strong>
          <small>Customer intelligence</small>
        </div>
      </div>
      <div className="workspace-label">
        <div className="workspace-avatar">R</div>
        <div>
          <strong>Retail workspace</strong>
          <small>Local development</small>
        </div>
      </div>
      <nav aria-label="Main navigation" className="nav-groups">
        {navigation.map((group) => (
          <div key={group.label} className="nav-group">
            <p>{group.label}</p>
            {group.items.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                title={item.label}
                aria-label={item.label}
                end={item.path === '/'}
                onClick={onNavigate}
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                <item.icon size={17} aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <Command size={16} aria-hidden="true" />
        <div>
          <strong>Foundation build</strong>
          <small>Design system · v0.1.0</small>
        </div>
      </div>
    </>
  )
}
export function ThemeSelector() {
  const { theme, setTheme } = useTheme()
  return (
    <div className="theme-switch" role="group" aria-label="Color theme">
      {(
        [
          { value: 'light', icon: Sun, label: 'Light' },
          { value: 'dark', icon: Moon, label: 'Dark' },
          { value: 'system', icon: Monitor, label: 'System' },
        ] as const
      ).map(({ value, icon: Icon, label }) => (
        <button
          type="button"
          key={value}
          title={label}
          aria-label={`${label} theme`}
          aria-pressed={theme === value}
          onClick={() => setTheme(value)}
        >
          <Icon size={17} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}
export function Shell() {
  const location = useLocation()
  const title = allRoutes.find((r) => r.path === location.pathname)?.label ?? 'Page not found'
  const dialog = useRef<HTMLDialogElement>(null)
  const main = useRef<HTMLElement>(null)
  const previousPath = useRef(location.pathname)
  const [collapsed, setCollapsed] = useSidebarPreference()
  useEffect(() => {
    if (previousPath.current !== location.pathname) {
      previousPath.current = location.pathname
      main.current?.focus()
    }
    document.title = `${title} | RetailIQ`
  }, [location.pathname, title])
  useEffect(() => {
    const media = window.matchMedia('(min-width: 901px)')
    const close = () => {
      if (media.matches && dialog.current?.open) dialog.current.close()
    }
    media.addEventListener('change', close)
    return () => media.removeEventListener('change', close)
  }, [])
  return (
    <div className={`app-shell${collapsed ? ' sidebar-collapsed' : ''}`}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault()
          main.current?.focus({ preventScroll: true })
          main.current?.scrollIntoView?.({ block: 'start' })
        }}
      >
        Skip to content
      </a>
      <aside className="desktop-sidebar">
        <Sidebar />
      </aside>
      <dialog ref={dialog} id="mobile-navigation" className="mobile-drawer" aria-label="Navigation">
        <Button
          variant="ghost"
          className="drawer-close"
          aria-label="Close navigation"
          onClick={() => dialog.current?.close()}
        >
          <X size={20} />
        </Button>
        <Sidebar onNavigate={() => dialog.current?.close()} />
      </dialog>
      <div className="app-body">
        <header className="topbar">
          <div className="breadcrumb">
            <Button
              variant="ghost"
              className="mobile-menu"
              aria-label="Open navigation"
              aria-haspopup="dialog"
              aria-controls="mobile-navigation"
              onClick={() => dialog.current?.showModal()}
            >
              <Menu size={21} />
            </Button>
            <Button
              variant="ghost"
              className="desktop-toggle"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-pressed={collapsed}
              onClick={() => setCollapsed((v) => !v)}
            >
              <PanelLeft size={19} />
            </Button>
            <Link className="breadcrumb-root" to="/" aria-label="Workspace overview">
              Workspace
            </Link>
            <ChevronRight className="breadcrumb-chevron" size={15} aria-hidden="true" />
            <strong>{title}</strong>
          </div>
          <div className="top-actions">
            <ShellActions />
            <span className="environment">
              <i />
              Development
            </span>
            <ThemeSelector />
          </div>
        </header>
        <main id="main-content" ref={main} tabIndex={-1} className="main-content">
          <Outlet />
        </main>
        <footer className="app-footer">
          RetailIQ <span>·</span> Customer intelligence platform <span>·</span> Foundation release
        </footer>
      </div>
    </div>
  )
}
