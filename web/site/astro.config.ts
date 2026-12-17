// The public site (PRD FR-PUB-01, ADR-012): static HTML, built from the
// shared design tokens, with no JavaScript of its own but the search page's
// (FR-PUB-06 AC2, plan note N116), and none of the tool's, which the
// server's binary embeds and serves (FR-PUB-01 AC3), and its documentation,
// /docs, whose pages are Markdown and MDX (src/content.config.ts).

import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { unified } from "@astrojs/markdown-remark";
import mdx from "@astrojs/mdx";
import tailwindcss from "@tailwindcss/vite";
import type { AstroIntegration } from "astro";
import { defineConfig } from "astro/config";
import { checkFeeds, checkSite } from "./src/check.ts";
import { searchIndex } from "./src/pagefind.ts";
import { scrollableBlocks } from "./src/rehype-scroll.ts";
import { repositoryLinks } from "./src/repository-links.ts";
import { links, PUBLIC_ORIGIN } from "./src/settings.ts";

// Astro's telemetry, which would send what the build does to Astro's
// server, is off, however the build is started (scripts/astro.ts).
process.env.ASTRO_TELEMETRY_DISABLED = "1";

/** The repository's root directory. */
const repository = fileURLToPath(new URL("../..", import.meta.url));

/**
 * Where the build goes: the directory that the server's binary embeds when
 * it is built with the webdist tag (server/internal/webassets).
 */
const outDir = fileURLToPath(
  new URL("../../server/internal/webassets/dist/site", import.meta.url),
);

/**
 * The build's test of the site that it wrote (src/check.ts), its pages and
 * files and the changelog's feeds, which fails the build on any problem it
 * finds, and removes what the build wrote, so that a binary built with the
 * webdist tag afterwards embeds no site that the check refused, but serves
 * the site's placeholder.
 */
function siteCheck(): AstroIntegration {
  return {
    name: "storycreep:site-check",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const written = fileURLToPath(dir);
        const problems = [
          ...checkSite(written, PUBLIC_ORIGIN),
          ...(await checkFeeds(written, PUBLIC_ORIGIN)),
        ];
        if (problems.length > 0) {
          // Astro empties the directory as each build starts anyway.
          rmSync(written, { recursive: true, force: true });
          throw new Error(
            `the site has ${problems.length} problem(s), and its build was removed:\n${problems.map((p) => `  ${p.file}: ${p.message}`).join("\n")}`,
          );
        }
        logger.info("the site passes its checks");
      },
    },
  };
}

export default defineConfig({
  site: PUBLIC_ORIGIN,
  outDir,
  // The server serves a page at its path without .html and without a
  // trailing slash, as /features for features.html, which the canonical
  // URLs name.
  trailingSlash: "never",
  build: {
    format: "file",
    // The server's Content-Security-Policy allows the site's own files and
    // no inline style.
    inlineStylesheets: "never",
  },
  // The pages link to each other with plain links: no script prefetches
  // them.
  prefetch: false,
  devToolbar: { enabled: false },
  // The search's index is written before the check, which reads it.
  integrations: [mdx(), searchIndex(), siteCheck()],
  markdown: {
    // The remark pipeline, whose plugin shows the repository's documents
    // as pages of the documentation (src/repository-links.ts).
    processor: unified({
      remarkPlugins: [repositoryLinks({ repository, links: links() })],
      rehypePlugins: [scrollableBlocks({ repository })],
    }),
    // Code is shown as it is written: a highlighter colours it with style
    // attributes, which the server's Content-Security-Policy refuses.
    syntaxHighlight: false,
  },
  vite: {
    plugins: [tailwindcss()],
    define: {
      // The repository's root, where the pages read the release notes from
      // (settings.ts).
      __STORYCREEP_REPOSITORY__: JSON.stringify(repository),
    },
    build: {
      // No file becomes a data: URL, which the server's
      // Content-Security-Policy refuses.
      assetsInlineLimit: 0,
    },
  },
});
