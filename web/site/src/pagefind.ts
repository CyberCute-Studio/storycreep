// The documentation's search (PRD FR-PUB-06 AC2, plan note N116): Pagefind
// indexes the pages that the build wrote, at their served paths, and writes
// its index, and the script that searches it in the browser, into the
// site's directory, under pagefind/, which the search page reads, without a
// service of anyone else's. The index holds each page's
// data-pagefind-body, the documentation's article, so the marketing pages
// are not in it. Pagefind keeps an index of each language apart, by each
// page's lang, and the search page searches the index of its own language
// (PRD FR-PUB-08): the Czech one holds the Czech pages of the documentation,
// those that show the English content of a page that has no translation
// among them, at their Czech paths, so that a Czech reader stays on the
// Czech pages.

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AstroIntegration } from "astro";
import * as pagefind from "pagefind";
import { pagePath, siteFiles } from "./check.ts";
import { DOCS_PATH, SEARCH_INDEX_DIR, SEARCH_PATH } from "./docs.ts";
import { sourcePathOf } from "./locales.ts";

/**
 * The files that Pagefind writes and the site does not serve: its user
 * interfaces, which the search page does without, as it draws its results
 * itself, its highlighting script, and its web worker, which the search
 * page does without too, so that its WebAssembly runs in the page, whose
 * Content-Security-Policy allows it, and not in a worker, whose script the
 * server would serve under the policy of every other file.
 */
const unservedRE =
  /^(?:pagefind-(?:ui|modular-ui|component-ui)\.(?:js|css)|pagefind-highlight\.js|pagefind-worker\.js)$/;

/**
 * Indexes the documentation's pages of the site that the build wrote to
 * dir, and writes the index to its pagefind/ directory. It throws an error
 * that fails the build if Pagefind refuses a page, or indexes none.
 */
export async function writeSearchIndex(dir: string): Promise<number> {
  // createIndex starts Pagefind's process, which close ends however the
  // indexing ends, even if no index was made.
  try {
    const { index, errors } = await pagefind.createIndex({});
    if (index === undefined) {
      throw new Error(`Pagefind did not start: ${errors.join("; ")}`);
    }
    let indexed = 0;
    for (const file of siteFiles(dir)) {
      if (!file.endsWith(".html")) {
        continue;
      }
      const path = sourcePathOf(pagePath(file));
      const docs = path === DOCS_PATH || path.startsWith(`${DOCS_PATH}/`);
      if (!docs || path === SEARCH_PATH) {
        continue;
      }
      const added = await index.addHTMLFile({
        url: pagePath(file),
        content: readFileSync(join(dir, file), "utf8"),
      });
      if (added.errors.length > 0) {
        throw new Error(`Pagefind refused ${file}: ${added.errors.join("; ")}`);
      }
      indexed++;
    }
    if (indexed === 0) {
      throw new Error("the site has no page of the documentation to index");
    }
    const out = join(dir, SEARCH_INDEX_DIR);
    const written = await index.writeFiles({ outputPath: out });
    if (written.errors.length > 0) {
      throw new Error(
        `Pagefind did not write its index: ${written.errors.join("; ")}`,
      );
    }
    for (const file of siteFiles(out)) {
      if (unservedRE.test(file)) {
        rmSync(join(out, file));
      }
    }
    return indexed;
  } finally {
    await pagefind.close();
  }
}

/**
 * The integration that writes the search's index once the build has written
 * the site. If it fails, it removes what the build wrote, as the site's
 * check does (astro.config.ts), so that a binary built with the webdist tag
 * afterwards embeds no site without its index, but serves the site's
 * placeholder.
 */
export function searchIndex(): AstroIntegration {
  return {
    name: "storycreep:search-index",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const written = fileURLToPath(dir);
        let indexed: number;
        try {
          indexed = await writeSearchIndex(written);
        } catch (err) {
          rmSync(written, { recursive: true, force: true });
          throw new Error(
            `${err instanceof Error ? err.message : String(err)}, and the site's build was removed`,
            { cause: err },
          );
        }
        logger.info(`the search's index holds ${indexed} page(s)`);
      },
    },
  };
}
