import { useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Bell, Building2, ChevronDown, Inbox } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { CommandPalette } from './command-palette'
import { Modal } from './ui/overlays'
import { Button } from './ui/button'

export function ShellActions() {
  const navigate = useNavigate()
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  return (
    <div className="riq-shell-actions">
      <CommandPalette />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            variant="ghost"
            className="riq-header-icon"
            aria-label="Workspace controls"
            title="Workspace controls"
          >
            <Building2 size={18} aria-hidden="true" />
            <ChevronDown className="riq-workspace-chevron" size={12} aria-hidden="true" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className="riq-menu riq-workspace-menu"
            align="end"
            sideOffset={8}
            collisionPadding={10}
          >
            <DropdownMenu.Label className="riq-workspace-menu-label">
              <strong>Retail workspace</strong>
              <small>Local development · organization switching not connected</small>
            </DropdownMenu.Label>
            <DropdownMenu.Separator className="riq-menu-divider" />
            <DropdownMenu.Item className="riq-menu-item" onSelect={() => navigate('/settings')}>
              Workspace settings
            </DropdownMenu.Item>
            <DropdownMenu.Item className="riq-menu-item" onSelect={() => navigate('/imports')}>
              Data imports
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Modal
        trigger={
          <Button
            variant="ghost"
            className="riq-header-icon"
            aria-label="Notifications"
            title="Notifications"
          >
            <Bell size={18} aria-hidden="true" />
          </Button>
        }
        title="Notifications"
        description="Notification delivery will be connected in a later phase."
        open={notificationsOpen}
        onOpenChange={setNotificationsOpen}
      >
        <div className="riq-empty">
          <Inbox size={26} aria-hidden="true" />
          <h3>No notification service connected</h3>
          <p>
            Import progress and system alerts will appear here once those services are implemented.
          </p>
        </div>
      </Modal>
    </div>
  )
}
