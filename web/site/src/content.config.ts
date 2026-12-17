// The site's content collections: the documentation's pages (PRD FR-PUB-06,
// docs.ts), Markdown or MDX, each with the title and the description that
// its page and a search result show (FR-PUB-02), and the section of the
// navigation that lists it, at its order there; and their translations into
// each language of the site but English (FR-PUB-08, docs.ts's TRANSLATIONS),
// each with the title and the description of its language, whose place in
// the navigation is the English page's of its path.

import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { SECTIONS, TRANSLATIONS } from "./docs.ts";

const pattern = "**/*.{md,mdx}";

/** The directory of a collection's pages, as glob reads it, from the site's directory. */
function base(dir: string): string {
  return `./${dir.replace(/^web\/site\//, "")}`;
}

const docs = defineCollection({
  loader: glob({ pattern, base: "./src/content/docs" }),
  schema: z.object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    section: z.enum(SECTIONS),
    order: z.number().int(),
  }),
});

// A translation that names a section or an order is refused, as its place
// is its English page's.
const translation = z
  .object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
  })
  .strict();

export const collections = {
  docs,
  [TRANSLATIONS.cs.collection]: defineCollection({
    loader: glob({ pattern, base: base(TRANSLATIONS.cs.dir) }),
    schema: translation,
  }),
};
