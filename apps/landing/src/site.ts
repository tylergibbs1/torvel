/** The site's address and the small text files built from it (scripts/prerender.ts). */
export const SITE = { url: "https://torvellabs.com/", updated: "2026-12-03" } as const;

/** Release feed entries, newest first. Add one when there is real news, never filler. */
export const RELEASES: readonly { id: string; date: string; title: string; text: string }[] = [
  {
    id: "site-launch",
    date: "2026-12-03T00:00:00Z",
    title: "Torvel has a home page",
    text: "Torvel is in early development. The first public release, and where to get the source, will be announced in this feed.",
  },
];

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function robots(): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${SITE.url}sitemap.xml\n`;
}

export function sitemap(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE.url}</loc><lastmod>${SITE.updated}</lastmod></url>
</urlset>
`;
}

/** An Atom feed: the only way the site tells people about releases, with nothing to sign up for. */
export function feed(): string {
  const entries = RELEASES.map(
    (r) => `  <entry>
    <id>${SITE.url}releases/${r.id}</id>
    <title>${xml(r.title)}</title>
    <updated>${r.date}</updated>
    <link href="${SITE.url}"/>
    <content type="text">${xml(r.text)}</content>
  </entry>`,
  ).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Torvel releases</title>
  <id>${SITE.url}releases.xml</id>
  <link rel="self" href="${SITE.url}releases.xml"/>
  <link href="${SITE.url}"/>
  <updated>${RELEASES[0]?.date ?? `${SITE.updated}T00:00:00Z`}</updated>
  <author><name>Torvel contributors</name></author>
${entries}
</feed>
`;
}
