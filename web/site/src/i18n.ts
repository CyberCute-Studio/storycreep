// The site's messages (PRD FR-I18N-01, FR-PUB-08): every text that a page
// shows comes from the catalog that the site shares with the web app, under
// keys that start with site., which catalog extraction reads from the
// pages' calls of t (server/internal/i18n/extract), in the language of the
// page's path (locales.ts). A message that a language's catalog lacks is
// shown in English.

import { createI18n } from "@storycreep/shared/i18n";
import { type Locale, localeOfPath } from "./locales.ts";

/** A page's language, and the messages of its catalog. */
export interface SiteI18n {
  /** The language, as the page's lang names it. */
  locale: Locale;
  /** Returns the message of key in the language, formatted with values. */
  t: (key: string, values?: Record<string, unknown>) => string;
}

/** The messages of each language, once a page has asked for them. */
const made = new Map<Locale, SiteI18n>();

/** Returns the messages of locale. */
export function i18nFor(locale: Locale): SiteI18n {
  let i18n = made.get(locale);
  if (i18n === undefined) {
    const translate = createI18n(locale).getFixedT(locale);
    i18n = { locale, t: (key, values) => translate(key, values ?? {}) };
    made.set(locale, i18n);
  }
  return i18n;
}

/** Returns the messages of the page at url, in the language of its path. */
export function i18nOf(url: URL): SiteI18n {
  return i18nFor(localeOfPath(url.pathname));
}
