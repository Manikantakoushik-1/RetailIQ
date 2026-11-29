export type SearchableRoute = { label: string; path: string; detail: string }

// Each token must match the route's label, path or description.
export function searchRoutes<T extends SearchableRoute>(routes: readonly T[], query: string): T[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return routes.filter((route) => {
    const text = `${route.label} ${route.path} ${route.detail}`.toLowerCase()
    return terms.every((term) => text.includes(term))
  })
}

export function moveSelection(index: number, direction: 1 | -1, count: number): number {
  if (count <= 0) return -1
  if (index < 0 || index >= count) return direction === 1 ? 0 : count - 1
  return (index + direction + count) % count
}
