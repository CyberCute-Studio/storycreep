// The script of the documentation's search page (PRD FR-PUB-06 AC2, plan
// note N116), the one script of the site: it searches the index that the
// build wrote (pagefind.ts) for the query of the page's address, which the
// search form of every page of the documentation sends, in the version
// that the form names, and lists the pages that it finds, with the query in
// the page's own form, which searches that version again. Pagefind's own
// script, which it loads from the site, runs its WebAssembly in the page,
// whose Content-Security-Policy allows it, rather than in a worker. Without
// the script, the page says that searching needs it.

/** A result of Pagefind's search, whose data it loads when asked. */
interface PagefindResult {
  data(): Promise<{ url: string; excerpt: string; meta: { title?: string } }>;
}

/** What the page calls of Pagefind's script. */
interface Pagefind {
  options(options: Record<string, unknown>): Promise<void>;
  search(
    query: string,
    options: { filters: Record<string, string> },
  ): Promise<{ results: PagefindResult[] } | null>;
}

/** The script of the search, which the build writes beside its index. */
const PAGEFIND_SCRIPT = "/pagefind/pagefind.js";

/** The most results that the page lists. */
const MAX_RESULTS = 20;

/** The version of the current documentation, as its pages' filter names it (versions.ts). */
const CURRENT_VERSION = "current";

/**
 * Returns an excerpt of Pagefind's, HTML whose matches are <mark>, as nodes:
 * its text, and its matches as <mark>, and nothing else of it, so that no
 * markup of a page's text becomes markup of this one.
 */
function excerptNodes(excerpt: string): Node[] {
  const parsed = new DOMParser().parseFromString(
    `<p>${excerpt}</p>`,
    "text/html",
  );
  return [...(parsed.body.firstChild?.childNodes ?? [])].map((n) => {
    if (n.nodeName === "MARK") {
      const mark = document.createElement("mark");
      mark.textContent = n.textContent;
      return mark;
    }
    return document.createTextNode(n.textContent ?? "");
  });
}

/** Returns the item of a result's list. */
function resultItem(result: {
  url: string;
  excerpt: string;
  meta: { title?: string };
}): HTMLLIElement {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = result.url;
  link.textContent = result.meta.title ?? result.url;
  const excerpt = document.createElement("p");
  excerpt.append(...excerptNodes(result.excerpt));
  item.append(link, excerpt);
  return item;
}

/**
 * Shows the query in the search form of the page, which the build wrote
 * without one, so that it can be refined, and keeps the form to the
 * version that was searched, as an archive's form does (layouts/Docs.astro).
 */
function keepInForm(query: string, version: string): void {
  const input = document.getElementById("docs-q");
  if (input instanceof HTMLInputElement) {
    input.value = query;
    if (version !== CURRENT_VERSION && input.form !== null) {
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = "v";
      field.value = version;
      input.form.append(field);
    }
  }
}

/** Runs the search of the page's address, and lists its results. */
async function search(): Promise<void> {
  const status = document.getElementById("search-status");
  const list = document.getElementById("search-results");
  const notice = document.getElementById("search-needs-script");
  if (status === null || list === null || notice === null) {
    return;
  }
  notice.hidden = true;
  const params = new URLSearchParams(location.search);
  const query = (params.get("q") ?? "").trim();
  const version = params.get("v") ?? CURRENT_VERSION;
  keepInForm(params.get("q") ?? "", version);
  // The messages are the page's, in its language, as data of the status.
  // The query is put in with a function, as a string would have its $&
  // and $' read as patterns.
  const say = (message: string | undefined) => {
    status.textContent = (message ?? "").replace("{query}", () => query);
    status.hidden = false;
  };
  if (query === "") {
    say(status.dataset.empty);
    return;
  }
  say(status.dataset.searching);
  try {
    const pagefind = (await import(
      /* @vite-ignore */ PAGEFIND_SCRIPT
    )) as Pagefind;
    await pagefind.options({ noWorker: true });
    const found = await pagefind.search(query, { filters: { version } });
    const results = await Promise.all(
      (found?.results ?? []).slice(0, MAX_RESULTS).map((r) => r.data()),
    );
    list.replaceChildren(...results.map(resultItem));
    say(results.length === 0 ? status.dataset.none : status.dataset.found);
  } catch {
    say(status.dataset.failed);
  }
}

void search();
