// The sitemap (PRD FR-PUB-02 AC2, NFR-SEO-03): every public page of the
// site, which are the pages of this directory but the not-found pages and
// the documentation's search pages, with the documentation's pages that
// pages of parameters make, each in English and in every other language
// that it is written in, but not a copy of an English page that has no
// translation, which names the English page as its canonical URL
// (publicPaths, in routes.ts, PRD FR-PUB-08), and no route of the tool. The
// build's check holds it to the pages that the build wrote (check.ts).

import type { APIRoute } from "astro";
import { publicPaths } from "../routes";
import { PUBLIC_ORIGIN } from "../settings";

/** Escapes text for XML. */
function xml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export const GET: APIRoute = async () => {
  const urls = (await publicPaths())
    .map((path) => `  <url><loc>${xml(PUBLIC_ORIGIN + path)}</loc></url>`)
    .join("\n");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    { headers: { "Content-Type": "application/xml" } },
  );
};
