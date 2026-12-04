import { ConveyorView, ProcessMini } from "../demos/TourViews.tsx";

/** One model, three views: two drawn stills and a real screenshot of the 3D view. */
export function Views() {
  return (
    <section className="section" id="views" aria-labelledby="views-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="views-title">One model, three views</h2>
          <p>
            The flowchart, the floor plan and the 3D scene are the same model. Edit a station in one
            and the other two show it, because there is nothing to keep in sync. If you have built
            models in AnyLogic, the blocks, panels and run controls will feel familiar.
          </p>
        </div>
        <div className="views-grid">
          <article className="tile">
            <div className="tile-art tile-art-center">
              <ProcessMini />
            </div>
            <h3>Flowchart</h3>
            <p>
              Source, Queue, Service, Delay, Select Output and Sink. Type a distribution such as{" "}
              <code>triangular(2, 3, 5) min</code> and it is checked as you type.
            </p>
          </article>
          <article className="tile">
            <div className="tile-art tile-art-center tile-art-plan">
              <ConveyorView />
            </div>
            <h3>Floor plan</h3>
            <p>
              Place stations to scale on a metric grid, with the conveyors and paths parts travel
              between them.
            </p>
          </article>
          <article className="tile tile-wide">
            <div className="tile-art tile-art-shot">
              <img
                src="/media/3d-dark-900.webp"
                srcSet="/media/3d-dark-900.webp 900w, /media/3d-dark-1600.webp 1600w"
                sizes="(min-width: 1100px) 1040px, 100vw"
                width={1600}
                height={1000}
                loading="lazy"
                decoding="async"
                alt="The 3D view of the sample production line seven hours in: cutting is down, raw stock is piled with parts and the assembly buffer is full."
              />
            </div>
            <h3>3D</h3>
            <p>
              Watch the same run in 3D. Machines take the colour of their state, and you can scrub
              back through model time to see when the buffer started to fill.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}
