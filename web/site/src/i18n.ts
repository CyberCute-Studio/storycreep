// The site's messages (PRD FR-I18N-01): every text that a page shows comes
// from the catalog that the site shares with the web app, under keys that
// start with site., which catalog extraction reads from the pages' calls of
// t (server/internal/i18n/extract). The site is built in the source locale
// until FR-PUB-08 adds Czech routes in v1.

import { createI18n, SOURCE_LOCALE } from "@storycreep/shared/i18n";

/** The locale that the site is built in, as its pages' lang says. */
export const lang = SOURCE_LOCALE;

const translate = createI18n(lang).getFixedT(lang);

/** Returns the message of key, formatted with values. */
export function t(key: string, values?: Record<string, unknown>): string {
  return translate(key, values ?? {});
}
