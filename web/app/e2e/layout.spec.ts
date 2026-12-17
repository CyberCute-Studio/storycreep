import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { layoutProblems } from "./layout.ts";

// The layout check of the screenshot suite (PRD FR-I18N-03 AC2, layout.ts),
// on pages of its own: each kind of problem that a longer Czech string makes
// is found, and the same layout with the shorter English string that fits it
// is not, nor is a deliberate truncation, a list that scrolls, what the page
// shows to assistive technology alone, the user's own text, or the page
// under a modal dialog; and, on the app itself, an
// overlong Czech word planted in one of its buttons is found too.

/** Shows body as the page, in a document of the device's width, as the app's is. */
async function show(page: Page, body: string): Promise<void> {
  await page.setContent(
    `<!doctype html><html lang="cs"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body { margin: 0; padding: 8px; font: 16px/1.5 sans-serif; }</style></head><body>${body}</body></html>`,
  );
}

/** A button of a fixed width that keeps its label on one line. */
const fixedButton = (label: string) =>
  `<button style="width: 7rem; white-space: nowrap">${label}</button>`;

/** A label of a fixed height, of one line, that clips what is below it. */
const clippedLabel = (label: string) =>
  `<p style="width: 10rem; height: 1.5rem; margin: 0; overflow: hidden">${label}</p>`;

/** A row of two buttons, the second placed over the row where the first ends in English. */
const placedRow = (first: string, second: string) =>
  `<div style="position: relative; height: 3rem"><button style="white-space: nowrap">${first}</button><button style="position: absolute; top: 0; left: 5rem">${second}</button></div>`;

/** A row of tabs that keep their labels on one line and their width. */
const tabRow = (labels: string[]) =>
  `<div style="display: flex; gap: 1rem">${labels.map((l) => `<button style="flex: none; white-space: nowrap">${l}</button>`).join("")}</div>`;

const czechTabs = [
  "Proměnné a jejich výchozí hodnoty",
  "Komponenty a typy komponent projektu",
  "Závislosti mezi tabulemi projektu",
  "Kontrola projektu a nalezené problémy",
  "Vydané verze a jejich poznámky",
  "Komentáře a vlákna diskuse",
];
const englishTabs = [
  "Variables",
  "Components",
  "Links",
  "Checks",
  "Releases",
  "Notes",
];

// Verifies: FR-I18N-03/AC2
test("finds each kind of breakage that a longer Czech string makes, and not the English string that fits", async ({
  page,
}) => {
  await show(page, fixedButton("Zobrazit klávesové zkratky"));
  expect(await layoutProblems(page)).toEqual([
    {
      kind: "text-overflow",
      element: 'button "Zobrazit klávesové zkratky"',
      text: "Zobrazit klávesové zkratky",
      detail: expect.stringMatching(/ px of content in a box \d+ px wide$/),
    },
  ]);
  await show(page, fixedButton("Shortcuts"));
  expect(await layoutProblems(page)).toEqual([]);

  const saved = "Změny se uloží, jakmile se zařízení znovu připojí";
  await show(page, clippedLabel(saved));
  expect(await layoutProblems(page)).toEqual([
    {
      kind: "text-overflow",
      element: `p "${saved}"`,
      text: saved,
      detail: expect.stringMatching(/ px of content in a box \d+ px high$/),
    },
  ]);
  await show(page, clippedLabel("Saved offline"));
  expect(await layoutProblems(page)).toEqual([]);

  await show(page, placedRow("Zkopírovat odkaz do schránky", "Smazat"));
  expect(await layoutProblems(page)).toEqual([
    {
      kind: "covered",
      element: 'button "Zkopírovat odkaz do schránky"',
      text: "Zkopírovat odkaz do schránky",
      detail: 'under button "Smazat"',
    },
  ]);
  await show(page, placedRow("Copy", "Delete"));
  expect(await layoutProblems(page)).toEqual([]);

  await show(page, tabRow(czechTabs));
  expect(await layoutProblems(page)).toEqual([
    {
      kind: "page-wider",
      element: expect.stringMatching(/^button "/),
      text: expect.any(String),
      detail: expect.stringMatching(/ px wide in a window \d+ px wide$/),
    },
  ]);
  await show(page, tabRow(englishTabs));
  expect(await layoutProblems(page)).toEqual([]);
});

test("leaves out a truncation with an ellipsis, a list that scrolls, what assistive technology alone is shown, the user's own text, and the page under a modal dialog", async ({
  page,
}) => {
  const long = "Změny se uloží, jakmile se zařízení znovu připojí";
  // What is shown to assistive technology alone, as the app's link that
  // skips to the content, padded as it is once it has the focus, is
  // clipped to nothing (sr-only).
  await show(
    page,
    `<a href="#main" style="position: absolute; width: 1px; height: 1px; padding: 0.5rem 1rem; overflow: hidden; clip-path: inset(50%); white-space: nowrap">Přeskočit na obsah</a><main id="main">${long}</main>`,
  );
  expect(await layoutProblems(page)).toEqual([]);

  // An ellipsis shows that the label goes on.
  await show(
    page,
    `<p style="width: 8rem; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">${long}</p>`,
  );
  expect(await layoutProblems(page)).toEqual([]);

  // A list taller than its box scrolls to the rest, whose buttons below
  // its fold no other element covers.
  const items = Array.from(
    { length: 20 },
    (_, i) => `<li><button style="width: 100%">${i + 1}. ${long}</button></li>`,
  ).join("");
  await show(
    page,
    `<ul style="height: 8rem; width: 12rem; margin: 0; padding: 0; list-style: none; overflow: auto">${items}</ul><button>Další</button>`,
  );
  expect(await layoutProblems(page)).toEqual([]);

  // A field's value, and a rich text's, are what the user wrote.
  const word = "Nejneobhospodařovávatelnějšímu";
  await show(
    page,
    `<input style="width: 5rem" value="${word}"><textarea style="width: 5rem; height: 2rem; overflow: hidden">${word} ${word}</textarea><div contenteditable="true" style="width: 5rem; height: 1.5rem; overflow: hidden"><p>${word}</p></div>`,
  );
  expect(await layoutProblems(page)).toEqual([]);

  // A modal dialog covers the page under it, whose controls no press
  // reaches while it is open.
  await show(
    page,
    `<main><button>Uložit</button><button>Zrušit</button></main><div style="position: fixed; inset: 0; background: rgb(0 0 0 / 50%)"></div><div role="dialog" aria-modal="true" aria-label="Nový projekt" style="position: fixed; top: 4rem; left: 1rem; background: white; padding: 1rem"><button>Vytvořit projekt</button></div>`,
  );
  expect(await layoutProblems(page)).toEqual([]);
});

test("finds an overlong Czech word planted in a button of the app", async ({
  page,
}) => {
  await page.goto("/app/login");
  const submit = page.locator('main form button[type="submit"]');
  await expect(submit).toBeVisible();
  expect(await layoutProblems(page)).toEqual([]);
  // A word longer than any window is wide, which no break opportunity splits.
  const word = "nejneobhospodařovávatelnějšímu".repeat(6);
  await submit.evaluate((button, text) => {
    button.textContent = text;
  }, word);
  expect(await layoutProblems(page)).toContainEqual({
    kind: "page-wider",
    element: `form > button "${word.slice(0, 60)}"`,
    text: word.slice(0, 60),
    detail: expect.stringMatching(/ px wide in a window \d+ px wide$/),
  });
});
