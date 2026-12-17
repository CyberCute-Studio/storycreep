// The documentation's navigation (PRD FR-PUB-06): its sections and their
// pages, of the current documentation or of an archive (versions.ts), in a
// language of the site, the menu of the versions that the site has of a
// page, and the languages that each page is written in (PRD FR-PUB-08, plan
// note N134): a page of the collection in English and in each language whose
// collection of translations has its path (docs.ts), the documentation's
// home page, its search page, and the generated references, whose text is
// the catalog's, in every language, and an archived page in English alone.

import { getCollection } from "astro:content";
import { DOCS_PATH, SECTIONS, type Section, TRANSLATIONS } from "./docs.ts";
import { i18nFor, type SiteI18n } from "./i18n.ts";
import { LOCALES, type Locale, SOURCE } from "./locales.ts";
import { apiPages, apiTitle } from "./reference/openapi.ts";
import { schemaPages, schemasTitle } from "./reference/schemas.ts";
import { siteRelease } from "./settings.ts";
import {
  type Archive,
  archivesDir,
  CURRENT_VERSION,
  readArchives,
  servedArchives,
} from "./versions.ts";

/**
 * A page of the collection, as content.config.ts declares it, which the
 * types that Astro generates as it builds say too: tsc, which CI runs before
 * the build, reads this.
 */
export interface DocsEntry {
  id: string;
  data: { title: string; description: string; section: Section; order: number };
}

/**
 * A translation of a page of the collection, which takes its place in the
 * navigation from the English page of its path.
 */
export interface TranslatedEntry {
  id: string;
  data: { title: string; description: string };
}

/** Returns the pages of the documentation's collection. */
async function docsEntries(): Promise<DocsEntry[]> {
  return (await getCollection("docs")) as DocsEntry[];
}

/**
 * Returns the translations of the collection's pages into locale, by their
 * paths, none for English. It throws an error that fails the build on a
 * translation of a path that no English page has.
 */
async function translatedEntries(
  locale: Locale,
): Promise<Map<string, TranslatedEntry>> {
  if (locale === SOURCE) {
    return new Map();
  }
  const { collection } = TRANSLATIONS[locale];
  const entries = (await getCollection(collection)) as TranslatedEntry[];
  const english = new Set((await docsEntries()).map((e) => e.id));
  for (const e of entries) {
    if (!english.has(e.id)) {
      throw new Error(
        `${TRANSLATIONS[locale].dir}/${e.id}: no page of the documentation has the path that this page translates`,
      );
    }
  }
  return new Map(entries.map((e) => [e.id, e]));
}

/** A page that the navigation lists. */
export interface NavPage {
  /** The page's path under /docs, as reference/configuration. */
  path: string;
  title: string;
  description: string;
  section: Section;
  order: number;
  /**
   * The language of the page's title and description where it is not the
   * navigation's, as English in the Czech navigation of a page that has no
   * Czech translation.
   */
  lang?: Locale;
}

/** A section of the navigation, with its pages in their order. */
export interface NavSection {
  section: Section;
  label: string;
  pages: {
    href: string;
    title: string;
    description: string;
    path: string;
    lang?: Locale;
  }[];
}

/** A version of a page, as the menu of versions lists it. */
export interface VersionLink {
  label: string;
  href: string;
  /** Set on the version of the page that the menu is on. */
  current: boolean;
}

/** The label of each section, from the site's catalog. */
function sectionLabel(section: Section, { t }: SiteI18n): string {
  switch (section) {
    case "start":
      return t("site.docs.sections.start");
    case "run":
      return t("site.docs.sections.run");
    case "write":
      return t("site.docs.sections.write");
    case "godot":
      return t("site.docs.sections.godot");
    case "reference":
      return t("site.docs.sections.reference");
  }
}

/**
 * The pages of the references that the build generates (reference/), which
 * the navigation lists among the collection's pages.
 */
function generated(i18n: SiteI18n): NavPage[] {
  const { t } = i18n;
  return [
    {
      path: "reference/schemas",
      title: schemasTitle(i18n),
      description: t("site.docs.schemas.description"),
      section: "reference",
      order: 20,
    },
    {
      path: "reference/api",
      title: apiTitle(i18n),
      description: t("site.docs.api.description"),
      section: "reference",
      order: 30,
    },
  ];
}

/**
 * Returns the pages that the current documentation's navigation in locale
 * lists: each page of the collection with its translation's title and
 * description, or with the English page's where it has none.
 */
export async function currentNavPages(locale: Locale): Promise<NavPage[]> {
  const [entries, translated] = await Promise.all([
    docsEntries(),
    translatedEntries(locale),
  ]);
  return [
    ...entries.map((e): NavPage => {
      const translation = translated.get(e.id);
      return {
        path: e.id,
        title: translation?.data.title ?? e.data.title,
        description: translation?.data.description ?? e.data.description,
        section: e.data.section,
        order: e.data.order,
        lang:
          translation === undefined && locale !== SOURCE ? SOURCE : undefined,
      };
    }),
    ...generated(i18nFor(locale)),
  ];
}

/**
 * Returns the navigation in locale of pages, whose links lead under base,
 * /docs or an archive's /docs/<version>: its sections in their order, each
 * with its pages in their order, and none that lists no page. The links
 * lead to the English pages, which the page that shows them leads to their
 * versions in locale (localiseLinks, in locales.ts).
 */
export function navigation(
  pages: NavPage[],
  base: string,
  locale: Locale,
): NavSection[] {
  const i18n = i18nFor(locale);
  return SECTIONS.map((section) => ({
    section,
    label: sectionLabel(section, i18n),
    pages: pages
      .filter((p) => p.section === section)
      .sort(
        (a, b) => a.order - b.order || a.title.localeCompare(b.title, locale),
      )
      .map((p) => ({
        href: `${base}/${p.path}`,
        title: p.title,
        description: p.description,
        path: p.path,
        lang: p.lang,
      })),
  })).filter((s) => s.pages.length > 0);
}

/** The archives that the build serves, once archives has read them, with where it read them from. */
let served:
  | { dir: string; release: string | undefined; archives: Archive[] }
  | undefined;

/**
 * Returns the archives that the build serves (versions.ts), the newest
 * first, which it reads once, as every page of the documentation asks for
 * them.
 */
export function archives(): Archive[] {
  const dir = archivesDir();
  const release = siteRelease();
  if (served?.dir !== dir || served.release !== release) {
    served = {
      dir,
      release,
      archives: servedArchives(readArchives(dir), release),
    };
  }
  return served.archives;
}

/** Returns the label in locale of the current documentation's version: its release, or development. */
export function currentLabel(locale: Locale): string {
  return siteRelease() ?? i18nFor(locale).t("site.docs.version.development");
}

/**
 * Returns the menu in locale of versions of the page at path under /docs,
 * on the version on, CURRENT_VERSION or an archive's: each version's page of
 * the same path if it has one, and else its home page.
 */
export function versionLinks(
  path: string,
  on: string,
  currentPaths: ReadonlySet<string>,
  served: Archive[],
  locale: Locale,
): VersionLink[] {
  const href = (base: string, has: boolean) =>
    has && path !== "" ? `${base}/${path}` : base;
  return [
    {
      label: currentLabel(locale),
      href: href(DOCS_PATH, currentPaths.has(path)),
      current: on === CURRENT_VERSION,
    },
    ...served.map((a) => ({
      label: a.version,
      href: href(
        `${DOCS_PATH}/${a.version}`,
        a.pages.some((p) => p.path === path),
      ),
      current: on === a.version,
    })),
  ];
}

/** Returns the paths under /docs of the current documentation's pages, the home page's "" among them. */
export async function currentPaths(): Promise<Set<string>> {
  const entries = await docsEntries();
  return new Set([
    "",
    ...entries.map((e) => e.id),
    ...apiPages(),
    ...schemaPages(),
  ]);
}

/**
 * Returns the languages that the page at path under /docs is written in,
 * English first: a page of the collection's in English and in each language
 * that has its translation, an archived page's in English alone, and every
 * other page's, which the catalog writes, as the search page and the
 * generated references, in every language. A page that a language does not
 * have in this list shows the English there (plan note N134).
 */
export async function docsLanguages(path: string): Promise<Locale[]> {
  const entries = await docsEntries();
  if (entries.some((e) => e.id === path)) {
    const languages: Locale[] = [SOURCE];
    for (const locale of LOCALES) {
      if (locale !== SOURCE && (await translatedEntries(locale)).has(path)) {
        languages.push(locale);
      }
    }
    return languages;
  }
  return (await currentPaths()).has(path) || path === "search"
    ? [...LOCALES]
    : [SOURCE];
}

/** What the frame of a page of the documentation shows of the documentation (layouts/Docs.astro). */
export interface Frame {
  nav: NavSection[];
  versions: VersionLink[];
  /** The page's place in the navigation, if it is listed there. */
  listed?: { section: Section; order: number };
  /** The languages that the page is written in (docsLanguages). */
  languages: Locale[];
}

/** Returns the frame in locale of the current documentation's page at path. */
export async function currentFrame(
  path: string,
  locale: Locale,
): Promise<Frame> {
  const [pages, paths, languages] = await Promise.all([
    currentNavPages(locale),
    currentPaths(),
    docsLanguages(path),
  ]);
  const entry = pages.find((p) => p.path === path);
  return {
    nav: navigation(pages, DOCS_PATH, locale),
    versions: versionLinks(path, CURRENT_VERSION, paths, archives(), locale),
    listed:
      entry === undefined
        ? undefined
        : { section: entry.section, order: entry.order },
    languages,
  };
}

/**
 * Returns the frame in locale of the archive's page at path, which is
 * written in English alone, as the archive keeps the English documentation
 * of its release.
 */
export async function archiveFrame(
  archive: Archive,
  path: string,
  locale: Locale,
): Promise<Frame> {
  const pages: NavPage[] = archive.pages.flatMap((p) =>
    p.section !== undefined && p.order !== undefined
      ? [
          {
            path: p.path,
            title: p.title,
            description: p.description,
            section: p.section,
            order: p.order,
            lang: locale === SOURCE ? undefined : SOURCE,
          },
        ]
      : [],
  );
  return {
    nav: navigation(pages, `${DOCS_PATH}/${archive.version}`, locale),
    versions: versionLinks(
      path,
      archive.version,
      await currentPaths(),
      archives(),
      locale,
    ),
    languages: [SOURCE],
  };
}

/**
 * Returns the pages of the archives that the build serves, as getStaticPaths
 * returns them, which the route of each language's pages of them returns
 * (pages/docs/[version]/[...path].astro, and pages/cs/'s).
 */
export function archiveRoutes(): {
  params: { version: string; path: string | undefined };
  props: { archive: Archive; page: Archive["pages"][number] };
}[] {
  return archives().flatMap((archive) =>
    archive.pages.map((page) => ({
      params: {
        version: archive.version,
        path: page.path === "" ? undefined : page.path,
      },
      props: { archive, page },
    })),
  );
}

/** A page of the collection, as the route of a language's pages of it renders it. */
export interface EntryPage {
  params: { slug: string };
  props: { entry: DocsEntry | TranslatedEntry };
}

/**
 * Returns the pages of the collection in locale, as getStaticPaths returns
 * them: each English page's path, with its translation into locale, or else
 * the English page, which its page shows in the frame of locale.
 */
export async function entryPages(locale: Locale): Promise<EntryPage[]> {
  const [entries, translated] = await Promise.all([
    docsEntries(),
    translatedEntries(locale),
  ]);
  return entries.map((entry) => ({
    params: { slug: entry.id },
    props: { entry: translated.get(entry.id) ?? entry },
  }));
}
