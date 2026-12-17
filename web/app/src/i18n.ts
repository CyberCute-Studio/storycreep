// The app's localisation (PRD FR-I18N-01, FR-I18N-02): an i18next instance
// of the shared catalogs, which names the page's language and direction on
// its root element, and again whenever the locale changes. The locale is
// resolved from the user's preference, the browser's languages, and the
// instance's default, in that order (applyLocale), and changes without a
// reload when any of them does, as when the user picks another. In Vite's
// development server, a message that the locale's catalog lacks is marked
// where it is shown in English, and named in the console; the build that the
// server serves shows the English as it is (PRD FR-I18N-03 AC1).

import {
  type Catalog,
  createI18n,
  resolveLocale,
} from "@storycreep/shared/i18n";
import type { i18n as I18n } from "i18next";

/**
 * Whether the app runs in Vite's development server, where a message that a
 * translation lacks is marked: not in the build, nor in Vitest, whose tests
 * check what a user of the build sees.
 */
export const development =
  import.meta.env.DEV && import.meta.env.MODE !== "test";

/**
 * Returns the app's i18next instance, in the locale that languages, the
 * browser's, most preferred first, resolve to, until the user's preference
 * and the instance's default are known, which it names in root's lang and
 * dir. Catalogs other than the shared ones are for tests, and so is
 * markFallback, which marks a message that a translation lacks as the
 * development server does.
 */
export function createAppI18n(
  languages: readonly string[],
  root: HTMLElement,
  catalogs?: Readonly<Record<string, Catalog>>,
  markFallback: boolean = development,
): I18n {
  const i18n = createI18n(
    resolveLocale({ accepted: languages }, catalogs && Object.keys(catalogs)),
    { catalogs, markFallback },
  );
  const apply = (locale: string) => {
    root.lang = locale;
    root.dir = i18n.dir(locale);
  };
  apply(i18n.language);
  i18n.on("languageChanged", apply);
  return i18n;
}

/** The locales that i18n has a catalog of, the source locale first. */
export function supportedLocales(i18n: I18n): string[] {
  const supported = i18n.options.supportedLngs;
  return (Array.isArray(supported) ? supported : []).filter(
    (locale) => locale !== "cimode",
  );
}

/** What the page's locale is resolved from, besides the browser's languages. */
export interface LocaleState {
  /** The locale that the signed-in user prefers, or none if signed out. */
  preference?: string | null;
  /** The instance's default locale. */
  instanceDefault?: string | null;
}

/**
 * Shows the page in the locale that the user's preference, the browser's
 * languages, and the instance's default resolve to (PRD FR-I18N-02), without
 * a reload: i18next tells the components that read it, which show
 * themselves again in it.
 */
export function applyLocale(
  i18n: I18n,
  state: LocaleState,
  languages: readonly string[] = navigator.languages,
): void {
  const locale = resolveLocale(
    { ...state, accepted: languages },
    supportedLocales(i18n),
  );
  if (locale !== i18n.language) {
    void i18n.changeLanguage(locale);
  }
}

/** Returns the name of locale in its own language, as English for en. */
export function languageName(locale: string): string {
  try {
    return (
      new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale
    );
  } catch {
    return locale;
  }
}
