import { Logo } from "@torvel/ui";
import { FloorLine } from "./FloorLine.tsx";

const LINKS = [
  { href: "#tour", label: "Features" },
  { href: "#experiments", label: "Experiments" },
  { href: "#agents", label: "Agents" },
  { href: "#open", label: "Open source" },
  { href: "/releases.xml", label: "Release feed" },
];

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap footer-inner">
        <div className="footer-top">
          <span className="brand">
            <Logo size={20} tone="mono" label="Torvel" />
            <span className="brand-name" aria-hidden>
              Torvel
            </span>
          </span>
          <nav aria-label="Footer" className="footer-nav">
            {LINKS.map((l) => (
              <a key={l.href} href={l.href} className="footer-link">
                {l.label}
              </a>
            ))}
          </nav>
        </div>
        <p>
          Torvel is free software under the Apache-2.0 licence, provided as is. Simulation results
          are model outputs: validate the model against the real system before acting on them.
        </p>
        <p>
          AnyLogic is a trademark of its owner. Torvel is built clean-room and is not affiliated
          with it.
        </p>
      </div>
      <div className="wrap footer-art">
        <FloorLine />
      </div>
    </footer>
  );
}
