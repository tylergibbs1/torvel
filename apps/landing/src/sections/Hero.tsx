import { HeroStage } from "../demos/HeroStage.tsx";

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="wrap hero-copy">
        <h1 id="hero-title">Run it before you build it.</h1>
        <div className="hero-aside">
          <p className="lede">
            Torvel is an open-source simulation workbench for the engineers who plan factories and
            warehouses. Draw the line, run it, and find the bottleneck before you buy a machine or
            move a wall.
          </p>
          <div className="actions">
            <a href="#follow" className="button button-primary">
              Follow along
            </a>
            <a href="#tour" className="text-link">
              See what it does
            </a>
          </div>
          <p className="status-line">
            In early development. Free under Apache-2.0, and it runs on your machine.
          </p>
        </div>
      </div>
      <div className="wrap hero-demo">
        <HeroStage />
      </div>
    </section>
  );
}
