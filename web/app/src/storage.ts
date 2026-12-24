// The browser's own storage, as a page may use it, or not, where the browser
// refuses it.

/**
 * Returns the tab's session storage, which keeps the undo histories over a
 * reload (PRD FR-EDIT-08 AC3), and which demo is the tab's (FR-PUB-03), or
 * undefined where the browser refuses it, as with the site's data blocked,
 * where they last as long as the page.
 */
export function tabStorage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}
