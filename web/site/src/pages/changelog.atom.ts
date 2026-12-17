// The changelog's Atom feed (PRD FR-PUB-09, plan note N135): every release
// note that /changelog lists, read as the page reads them (releases.ts), so
// a new note is in the feed at the next build with no change here, in the
// language of its path (feed.ts), whose messages the catalog gives. The
// build's check validates it against Atom's schema (check.ts, atom.ts).

import type { APIRoute } from "astro";
import { atomFeed, FEED_TYPE } from "../feed";
import { i18nOf } from "../i18n";
import { readReleases } from "../releases";
import { PUBLIC_ORIGIN, releaseNotesDir } from "../settings";

export const GET: APIRoute = async ({ url }) => {
  const { locale, t } = i18nOf(url);
  const releases = await readReleases(releaseNotesDir());
  return new Response(atomFeed(releases, locale, t, PUBLIC_ORIGIN), {
    headers: { "Content-Type": FEED_TYPE },
  });
};
