import {
  ArrowUpRight,
  Database,
  ShieldCheck,
  Users,
  BrainCircuit,
  Target,
  ChartNoAxesCombined,
  Layers3,
  ArrowRight,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '@/components/ui/card'
import { ServiceStatus } from '@/components/service-status'
const capabilities = [
  {
    title: 'Customer profiles',
    icon: Users,
    text: 'Customer 360 and segmentation',
    path: '/customers',
    availability: 'Available for imported datasets',
  },
  {
    title: 'Business analytics',
    icon: ChartNoAxesCombined,
    text: 'Revenue and retention insights',
    path: '/analytics',
    availability: 'Available for imported datasets',
  },
  {
    title: 'Churn intelligence',
    icon: BrainCircuit,
    text: 'Risk scores and explainability',
    path: '/churn',
    availability: 'Requires an active churn model',
  },
  {
    title: 'Recommendations',
    icon: Target,
    text: 'Personalized product discovery',
    path: '/recommendations',
    availability: 'Requires an active recommendation model',
  },
]
export function Overview() {
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span /> Workspace overview
          </p>
          <h1>Intelligence starts here.</h1>
          <p>Your unified workspace for customer analytics and machine learning.</p>
        </div>
        <Link className="button button-outline" to="/imports">
          <Database size={17} /> Data imports <ArrowUpRight size={15} />
        </Link>
      </div>
      <section className="hero">
        <div className="hero-copy">
          <span className="hero-tag">
            <Layers3 size={15} /> Retail intelligence
          </span>
          <h2>
            Turn transactions into
            <br className="hero-break" /> better decisions.
          </h2>
          <p>
            Analyze imported sales, returns and customer activity. Explore churn, customer value and
            product recommendations when models are available.
          </p>
          <Link className="hero-link" to="/business-insights">
            Open business insights <ArrowRight size={17} />
          </Link>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-outer" />
          <div className="orbit orbit-mid" />
          <div className="orbit orbit-inner" />
          <div className="hero-core">
            <img src="/retailiq.svg" alt="" />
          </div>
          <div className="orbit-icon oi-one">
            <Users size={24} />
          </div>
          <div className="orbit-icon oi-two">
            <BrainCircuit size={25} />
          </div>
          <div className="orbit-icon oi-three">
            <Database size={22} />
          </div>
          <div className="orbit-icon oi-four">
            <ChartNoAxesCombined size={22} />
          </div>
        </div>
      </section>
      <div className="section-heading">
        <div>
          <h2>Intelligence modules</h2>
          <p>Explore customer analytics and model-backed intelligence.</p>
        </div>
      </div>
      <div className="capability-grid">
        {capabilities.map(({ title, icon: Icon, text, path, availability }) => (
          <Link key={path} to={path} className="capability">
            <span className="icon-tile">
              <Icon size={22} aria-hidden="true" />
            </span>
            <ArrowUpRight size={16} className="cap-arrow" aria-hidden="true" />
            <strong>{title}</strong>
            <span>{text}</span>
            <small>{availability}</small>
          </Link>
        ))}
      </div>
      <div className="bottom-grid">
        <ServiceStatus />
        <Card className="foundation-panel" aria-labelledby="foundation-heading">
          <div className="panel-heading">
            <div className="icon-tile">
              <ShieldCheck size={21} />
            </div>
            <div>
              <h2 id="foundation-heading">Workspace capabilities</h2>
              <p>Local analytics and model workflows</p>
            </div>
          </div>
          <div className="milestone">
            <span className="milestone-dot done" />
            Repository &amp; architecture <small>Completed</small>
          </div>
          <div className="milestone">
            <span className="milestone-dot done" />
            Backend foundation <small>Completed</small>
          </div>
          <div className="milestone">
            <span className="milestone-dot done" />
            Frontend foundation <small>Completed</small>
          </div>
          <div className="milestone">
            <span className="milestone-dot done" />
            Data analytics <small>Available locally</small>
          </div>
        </Card>
      </div>
    </>
  )
}
