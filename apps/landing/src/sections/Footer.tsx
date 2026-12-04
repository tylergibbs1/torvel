import { Logo } from "@torvel/ui";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap footer-inner">
        <span className="brand">
          <Logo size={20} tone="mono" label="Torvel" />
          <span className="brand-name" aria-hidden>
            Torvel
          </span>
        </span>
        <p>
          Torvel is free software under the Apache-2.0 licence, provided as is. Simulation results
          are model outputs: validate the model against the real system before acting on them.
        </p>
        <p>
          AnyLogic is a trademark of its owner. Torvel is built clean-room and is not affiliated
          with it.
        </p>
      </div>
    </footer>
  );
}
