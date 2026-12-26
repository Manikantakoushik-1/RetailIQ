import {
  type LucideIcon,
  LayoutDashboard,
  Users,
  ChartNoAxesCombined,
  BrainCircuit,
  Package,
  Database,
  Settings,
  Target,
  Wallet,
  SlidersHorizontal,
  Activity,
  Lightbulb,
} from 'lucide-react'
type NavItem = { label: string; path: string; icon: LucideIcon; detail: string }
export const navigation: { label: string; items: NavItem[] }[] = [
  {
    label: 'Workspace',
    items: [
      {
        label: 'Overview',
        path: '/',
        icon: LayoutDashboard,
        detail: 'Your intelligence workspace.',
      },
      {
        label: 'Customers',
        path: '/customers',
        icon: Users,
        detail: 'Customer profiles and behavior.',
      },
      {
        label: 'Analytics',
        path: '/analytics',
        icon: ChartNoAxesCombined,
        detail: 'Revenue and operational insights.',
      },
      {
        label: 'Products',
        path: '/products',
        icon: Package,
        detail: 'Product performance and cross-selling.',
      },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      {
        label: 'Business insights',
        path: '/business-insights',
        icon: Lightbulb,
        detail: 'Generate an evidence-based decision brief.',
      },
      {
        label: 'Churn intelligence',
        path: '/churn',
        icon: BrainCircuit,
        detail: 'Predict inactivity and explain model outputs.',
      },
      {
        label: 'Customer value',
        path: '/value',
        icon: Wallet,
        detail: 'Forecast future customer spending.',
      },
      {
        label: 'Recommendations',
        path: '/recommendations',
        icon: Target,
        detail: 'Personalized product recommendations.',
      },
      {
        label: 'Campaigns',
        path: '/campaigns',
        icon: SlidersHorizontal,
        detail: 'Plan retention audiences and campaign drafts.',
      },
    ],
  },
  {
    label: 'Administration',
    items: [
      {
        label: 'Data imports',
        path: '/imports',
        icon: Database,
        detail: 'Ingest and validate transaction files.',
      },
      {
        label: 'Model operations',
        path: '/model-operations',
        icon: Activity,
        detail: 'Inspect model versions and historical feature diagnostics.',
      },
      {
        label: 'Settings',
        path: '/settings',
        icon: Settings,
        detail: 'Manage local appearance preferences.',
      },
    ],
  },
]
navigation.push({
  label: 'Design system',
  items: [
    {
      label: 'Component library',
      path: '/design-system',
      icon: Settings,
      detail: 'Reusable UI components.',
    },
  ],
})
navigation
  .find((group) => group.label === 'Design system')
  ?.items.push({
    label: 'Analytics playground',
    path: '/analytics-demo',
    icon: ChartNoAxesCombined,
    detail: 'Synthetic chart and table demonstrations.',
  })
export const allRoutes = navigation.flatMap((group) => [...group.items])
