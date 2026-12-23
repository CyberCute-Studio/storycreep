// Where the demo's banner leads (PRD FR-PUB-03): to the hosted service, or
// to signing up on the instance that serves the demo, and to the public
// site's pages, which the demo is served beside.

/**
 * The address of the hosted service, which the build reads from
 * STORYCREEP_SITE_HOSTED_URL, as the public site's does
 * (web/site/src/settings.ts), or an empty text for none (vite.config.ts).
 */
declare const __STORYCREEP_HOSTED_URL__: string;

/** The page where a visitor signs up: the hosted service, if the build names one, or else the sign-up page of the instance. */
export const signUpURL = __STORYCREEP_HOSTED_URL__ || "/app/signup";

/** The languages of the public site besides English, whose pages are under their tags (LOCALES, in web/site/src/locales.ts, which links.test.ts holds this to). */
export const siteLanguages: readonly string[] = ["cs"];

/** Returns the address of the public site's page at path, in the language of locale where the site has it. */
export function sitePage(locale: string, path: string): string {
  if (!siteLanguages.includes(locale)) {
    return path;
  }
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}
