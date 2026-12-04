import { Icon, Logo } from "@torvel/ui";

const NAV = [
  { href: "#tour", label: "Features" },
  { href: "#experiments", label: "Experiments" },
  { href: "#agents", label: "Agents" },
  { href: "#open", label: "Open source" },
];

export function Header() {
  return (
    <header className="site-header" id="top">
      <div className="wrap header-row">
        <a href="/" className="brand">
          <Logo size={24} label="Torvel" />
          <span className="brand-name" aria-hidden>
            Torvel
          </span>
        </a>
        <nav aria-label="Sections" className="nav">
          {NAV.map((n) => (
            <a key={n.href} href={n.href}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="header-actions">
          <button
            type="button"
            className="icon-button"
            data-theme-toggle
            aria-label="Switch between dark and light"
          >
            <Icon name="theme" size={16} />
          </button>
          <a href="#follow" className="button button-primary button-sm">
            Follow along
          </a>
        </div>
      </div>
    </header>
  );
}
