import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import BirdsPage from './pages/BirdsPage'
import GlobePage from './pages/GlobePage'
import HomePage from './pages/HomePage'
import LocationPage from './pages/LocationPage'
import PlanPage from './pages/PlanPage'

function NavItem({ to, label }: { to: string; label: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) => `site-nav-item ${isActive ? 'active' : ''}`}
      end={to === '/'}
    >
      {label}
    </NavLink>
  )
}

export default function App() {
  return (
    <div className="app-router-shell">
      <header className="site-nav">
        <div className="site-brand">🪶 羽·迹</div>
        <nav>
          <NavItem to="/" label="半球地图" />
          <NavItem to="/birds" label="鸟种百科" />
          <NavItem to="/plan" label="行程规划" />
          <NavItem to="/classic" label="经典地图" />
        </nav>
      </header>

      <Routes>
        <Route path="/" element={<GlobePage />} />
        <Route path="/classic" element={<HomePage />} />
        <Route path="/location/:id" element={<LocationPage />} />
        <Route path="/birds" element={<BirdsPage />} />
        <Route path="/plan" element={<PlanPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  )
}
