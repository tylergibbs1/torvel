import { Footer } from "./sections/Footer.tsx";
import { Header } from "./sections/Header.tsx";
import { Hero } from "./sections/Hero.tsx";
import { Agents, Closing, Experiments, OpenSource, Tour } from "./sections/Sections.tsx";
import { Views } from "./sections/Views.tsx";

/** The whole page; scripts/prerender.ts renders it to static HTML at build time. */
export function App() {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main">
        <Hero />
        <Tour />
        <Views />
        <Experiments />
        <Agents />
        <OpenSource />
        <Closing />
      </main>
      <Footer />
    </>
  );
}
