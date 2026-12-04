import { HeroStage } from "../demos/HeroStage.tsx";

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="wrap hero-copy">
        <h1 id="hero-title">Run it before you build it.</h1>
        <p className="lede">
          Torvel is an open-source simulation workbench for the engineers who plan factories and
          warehouses. Draw the line, run it, and find the bottleneck before you buy a machine or
          move a wall.
        </p>
        <div className="actions">
          <a href="#follow" className="button button-primary">
            Follow along
          </a>
          <a href="#tour" className="button button-secondary">
            See what it does
          </a>
        </div>
        <p className="status-line">In early development · Apache-2.0 · Runs on your machine</p>
      </div>
      <div className="wrap wrap-wide hero-demo">
        <HeroStage />
      </div>
    </section>
  );
}
