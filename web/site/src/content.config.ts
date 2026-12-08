// The site's content collections: the documentation's pages (PRD FR-PUB-06,
// docs.ts), Markdown or MDX, each with the title and the description that
// its page and a search result show (FR-PUB-02), and the section of the
// navigation that lists it, at its order there.

import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { SECTIONS } from "./docs.ts";

const docs = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/docs" }),
  schema: z.object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    section: z.enum(SECTIONS),
    order: z.number().int(),
  }),
});

export const collections = { docs };
