import { useEffect, useId, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ArrowUpRight, Search, X } from 'lucide-react'
import { useNavigate, useLocation } from 'react-router-dom'
import { allRoutes } from '@/lib/navigation'
import { moveSelection, searchRoutes } from '@/lib/command-search'
import { Button } from './ui/button'

export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const navigated = useRef(false)
  const listId = useId()
  const navigate = useNavigate()
  const location = useLocation()
  const results = searchRoutes(allRoutes, query)
  const active = results.length ? Math.min(index, results.length - 1) : -1

  function changeOpen(next: boolean) {
    if (next) {
      navigated.current = false
      setQuery('')
      setIndex(0)
    }
    setOpen(next)
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey
      )
        return
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return
      if (open) {
        event.preventDefault()
        searchRef.current?.focus()
        return
      }
      // Do not open a second modal over a native drawer or another Radix overlay.
      if (
        document.querySelector(
          'dialog[open], [role="dialog"][data-state="open"], [role="menu"][data-state="open"]',
        )
      )
        return
      event.preventDefault()
      navigated.current = false
      setQuery('')
      setIndex(0)
      setOpen(true)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [open])

  useEffect(() => {
    if (open && active >= 0) {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [active, listId, open, query])

  function choose(path: string) {
    navigated.current = path !== location.pathname
    setOpen(false)
    if (navigated.current) navigate(path)
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild>
        <Button
          variant="outline"
          className="riq-search-trigger"
          aria-label="Search navigation"
          title="Search navigation (Ctrl or Command + K)"
          aria-keyshortcuts="Control+k Meta+k"
        >
          <Search size={17} aria-hidden="true" />
          <span>Search navigation</span>
          <kbd>Ctrl K</kbd>
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="riq-overlay" />
        <Dialog.Content
          className="riq-dialog riq-command"
          onOpenAutoFocus={(event) => {
            if (searchRef.current) {
              event.preventDefault()
              searchRef.current.focus()
            }
          }}
          onCloseAutoFocus={(event) => {
            if (navigated.current) {
              event.preventDefault()
              document.getElementById('main-content')?.focus()
            }
          }}
        >
          <div className="riq-dialog-heading">
            <Dialog.Title>Navigate RetailIQ</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" aria-label="Close navigation search">
                <X size={18} aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="riq-muted">
            Find a workspace page. Customer and product search will be available after data
            integration.
          </Dialog.Description>
          <div className="riq-command-input">
            <Search size={19} aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-label="Find a page"
              aria-autocomplete="list"
              aria-expanded={true}
              aria-controls={listId}
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              autoComplete="off"
              placeholder="Try customers, churn, or settings…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setIndex(0)
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  setIndex(
                    moveSelection(active, event.key === 'ArrowDown' ? 1 : -1, results.length),
                  )
                } else if (event.key === 'Enter' && active >= 0) {
                  event.preventDefault()
                  choose(results[active].path)
                }
              }}
            />
          </div>
          <div className="riq-command-list" id={listId} role="listbox" aria-label="Matching pages">
            {results.map((route, i) => (
              <div
                key={route.path}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className="riq-command-result"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(route.path)}
              >
                <span className="riq-command-icon">
                  <route.icon size={18} aria-hidden="true" />
                </span>
                <span className="riq-command-copy">
                  <strong>{route.label}</strong>
                  <small>{route.detail}</small>
                </span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </div>
            ))}
          </div>
          <p role="status" className="riq-command-count">
            {results.length
              ? `${results.length} ${results.length === 1 ? 'page' : 'pages'}`
              : 'No matching pages. Try a different search.'}
          </p>
          <div className="riq-command-footer">
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> Navigate
            </span>
            <span>
              <kbd>Enter</kbd> Open
            </span>
            <span>
              <kbd>Esc</kbd> Close
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
