// robots.txt with the public site on (PRD FR-PUB-02, NFR-SEO-03): crawlers
// may read the site, but not the tool or the API, and are told where the
// sitemap is. With the site off, the server answers robots.txt itself, and
// disallows everything (FR-PUB-04, server/internal/httpserver/site.go).

import type { APIRoute } from "astro";
import { PUBLIC_ORIGIN } from "../settings";

export const GET: APIRoute = () =>
  new Response(
    [
      "User-agent: *",
      "Disallow: /app/",
      "Disallow: /api/",
      "",
      `Sitemap: ${PUBLIC_ORIGIN}/sitemap.xml`,
      "",
    ].join("\n"),
    { headers: { "Content-Type": "text/plain" } },
  );
