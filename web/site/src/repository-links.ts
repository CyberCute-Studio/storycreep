// A remark plugin that shows a document of the repository as a page of the
// documentation (docs.ts, REPOSITORY_DOCUMENTS): the page's title is its
// frontmatter's, which the page shows as its heading, so the document's own
// first heading goes; and each relative link of the document, which leads
// to a file of the repository on GitHub, leads to that file's page of the
// documentation if it has one, or else to the file on GitHub, as the
// build's settings name it (settings.ts), so that the document has one
// source, which reads alike on GitHub and on the site. A page of the
// documentation's collection links to a file of the repository alike, with
// a relative link, so that no page names GitHub's address itself (PRD
// FR-PUB-01 AC4), and so does a translation of one of them, which is beside
// it (docs.ts), though it links to another page of the documentation by its
// path, as a relative link to a file of the translations fails the build;
// its links to the site's paths, as /docs/godot, stay.

import { posix, relative, sep } from "node:path";
import {
  DOCS_PATH,
  docsPathOf,
  localeOfContent,
  REPOSITORY_DOCUMENTS,
  TRANSLATIONS,
} from "./docs.ts";
import { DEFAULT_REPOSITORY, type Links, repositoryFile } from "./settings.ts";

/** A node of a Markdown syntax tree, of the kinds that the plugin reads. */
interface MarkdownNode {
  type: string;
  depth?: number;
  url?: string;
  children?: MarkdownNode[];
}

/** What the plugin reads of the file that the Markdown processor renders. */
interface MarkdownFile {
  path?: string;
}

/** A URL with a scheme, as https: or mailto:. */
const schemeRE = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Returns the URL that a link of the repository's document file, a path of
 * the repository with slashes, to url leads to on the site: the build's
 * repository's address of an absolute link to the repository's, url itself
 * if it is another absolute URL or an anchor of the page, the
 * documentation's page of the file that it names, with its anchor, or else
 * the file on GitHub. It throws on a link out of the repository, and on a
 * link to a file of a translation of the documentation's pages (docs.ts,
 * TRANSLATIONS), which no page shows at a path of its file's.
 */
export function siteURL(file: string, url: string, links: Links): string {
  // An absolute link to the repository, or to a page of it, leads to the
  // build's own repository's.
  const rest = url.startsWith(DEFAULT_REPOSITORY)
    ? url.slice(DEFAULT_REPOSITORY.length)
    : undefined;
  if (rest !== undefined && (rest === "" || /^[/?#]/.test(rest))) {
    return links.github.replace(/\/+$/, "") + rest;
  }
  if (url === "" || url.startsWith("#") || schemeRE.test(url)) {
    return url;
  }
  const hashAt = url.indexOf("#");
  const path = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : url.slice(hashAt);
  const target = url.startsWith("/")
    ? posix.normalize(path.slice(1))
    : posix.normalize(posix.join(posix.dirname(file), path));
  if (target.startsWith("../") || target === "..") {
    throw new Error(
      `${file}: the link ${url} leads out of the repository, which the documentation cannot show`,
    );
  }
  // A translation's file, which a link copied from the English page beside
  // it names, as narrative-model.md, is shown at its page's path, which the
  // link names instead.
  const named = target.replace(/\/$/, "");
  for (const { dir } of Object.values(TRANSLATIONS)) {
    if (named === dir || named.startsWith(`${dir}/`)) {
      throw new Error(
        `${file}: the link ${url} leads to a file of the documentation's translations, rather than to a page: link to the page by its path, as ${DOCS_PATH}/narrative-model, which a page of another language leads to its own`,
      );
    }
  }
  const page = docsPathOf(named);
  return page === undefined
    ? repositoryFile(links, target.replace(/^\.$/, "").replace(/\/$/, "")) +
        hash
    : page + hash;
}

/** Calls visit with each node of node's tree, node first. */
function walk(node: MarkdownNode, visit: (n: MarkdownNode) => void): void {
  visit(node);
  for (const child of node.children ?? []) {
    walk(child, visit);
  }
}

/**
 * Returns the remark plugin that rewrites the documents of the repository
 * whose root is repository as the documentation shows them, with links
 * that lead where links says: it leaves every other file as it is.
 */
export function repositoryLinks(options: { repository: string; links: Links }) {
  return () => (tree: MarkdownNode, file: MarkdownFile) => {
    if (file.path === undefined) {
      return;
    }
    const path = relative(options.repository, file.path).split(sep).join("/");
    const document = REPOSITORY_DOCUMENTS[path] !== undefined;
    if (!document && localeOfContent(path) === undefined) {
      return;
    }
    if (document) {
      const children = tree.children ?? [];
      const first = children.findIndex((n) => n.type !== "html");
      if (
        first !== -1 &&
        children[first].type === "heading" &&
        children[first].depth === 1
      ) {
        children.splice(first, 1);
      }
    }
    walk(tree, (node) => {
      if (node.type === "image" || node.type === "imageReference") {
        throw new Error(
          `${path}: the document has an image, which the documentation's page of it cannot show`,
        );
      }
      if (
        (node.type === "link" || node.type === "definition") &&
        node.url !== undefined &&
        // A page of the collection links to the site's own paths.
        (document || !node.url.startsWith("/"))
      ) {
        node.url = siteURL(path, node.url, options.links);
      }
    });
  };
}
