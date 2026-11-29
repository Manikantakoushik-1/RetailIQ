import { useEffect, useState } from 'react'

export const SIDEBAR_KEY = 'retailiq-sidebar-collapsed'

export function useSidebarPreference() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === 'true'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, String(collapsed))
    } catch {
      // The sidebar still works if browser storage is unavailable.
    }
  }, [collapsed])
  return [collapsed, setCollapsed] as const
}
