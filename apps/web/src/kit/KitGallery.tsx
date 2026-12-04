import { type ThemeName, ToastProvider, TooltipProvider } from "@torvel/ui";
import { demo, docs, SPECIMEN_IDS, SPECIMENS, type SpecimenId } from "./specimens.tsx";

/** One kit component: its docs and a live specimen rendered in the given theme. */
export function SpecimenCard({ id, theme }: { id: SpecimenId; theme: ThemeName }) {
  const doc = docs[id];
  const Specimen = SPECIMENS[id];
  return (
    <article
      data-theme={theme}
      data-handle={`kit:${id}:${theme}`}
      className="flex flex-col gap-1.5 rounded-xl bg-canvas p-1.5 text-fg"
    >
      <div className="flex min-h-28 items-center surface-card px-5 py-6">
        <Specimen />
      </div>
      <dl className="grid grid-cols-[--spacing(16)_1fr] gap-x-3 gap-y-1.5 px-3.5 py-3 text-12">
        <dt className="text-faint">{demo.what}</dt>
        <dd>{doc.what}</dd>
        <dt className="text-faint">{demo.usage}</dt>
        <dd className="text-muted-foreground">{doc.usage}</dd>
        <dt className="text-faint">{demo.do}</dt>
        <dd className="text-muted-foreground">{doc.do}</dd>
        <dt className="text-faint">{demo.dont}</dt>
        <dd className="text-muted-foreground">{doc.dont}</dd>
      </dl>
    </article>
  );
}

/** Dev-only gallery at /kit: every component, dark and light side by side. */
export function KitGallery() {
  return (
    <TooltipProvider>
      <ToastProvider>
        <div className="h-full overflow-y-auto bg-canvas text-fg">
          <div className="mx-auto flex max-w-300 flex-col gap-10 px-8 py-10">
            <header className="flex flex-col gap-1">
              <h1 className="text-20 font-semibold">{demo.gallery}</h1>
              <p className="text-13 text-muted-foreground">{demo.galleryBody}</p>
            </header>
            {SPECIMEN_IDS.map((id) => (
              <section key={id} className="flex flex-col gap-3" aria-labelledby={`kit-${id}`}>
                <h2 id={`kit-${id}`} className="text-15 font-semibold">
                  {docs[id].name}
                </h2>
                <div className="grid grid-cols-2 gap-4">
                  <SpecimenCard id={id} theme="dark" />
                  <SpecimenCard id={id} theme="light" />
                </div>
              </section>
            ))}
          </div>
        </div>
      </ToastProvider>
    </TooltipProvider>
  );
}
