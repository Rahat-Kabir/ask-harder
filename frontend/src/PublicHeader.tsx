import { Link, NavLink } from 'react-router-dom'

export function PublicHeader() {
  return (
    <header className="public-header">
      <div className="public-header-inner">
        <Link to="/" rel="home" className="brand" aria-label="Ask Harder home">
          <img
            src="/logo-horizontal-light.svg"
            alt="Ask Harder"
            className="brand-logo"
          />
        </Link>
        <nav className="public-nav" aria-label="Public">
          <NavLink to="/sample">Sample report</NavLink>
          <NavLink to="/methodology">Methodology</NavLink>
          <Link to="/login" className="public-nav-action">
            Sign in
          </Link>
        </nav>
      </div>
    </header>
  )
}
