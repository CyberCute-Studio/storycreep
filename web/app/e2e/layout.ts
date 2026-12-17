// The layout check of the screenshot suite (PRD FR-I18N-03 AC2): what of a
// page a longer string, as a Czech one, breaks, found in the page itself
// rather than against pixels of a baseline, so that a screen whose content
// changes keeps its test, and a failure names the element that broke. It
// reports these kinds of problem, and no other:
//
// - page-wider: the document is wider than the window, so that the page
//   itself scrolls sideways. The problem names the outermost element that
//   reaches past the window's right edge, the one that widens the page.
// - text-overflow: a visible element that lays out text of its own (a text
//   node that is not all white space, directly or through inline elements,
//   as a span or a link, which are of its lines) whose content is wider than
//   its box (scrollWidth > clientWidth + 1), or taller where the box clips
//   it (overflow-y hidden or clip, and scrollHeight > clientHeight + 1). Not
//   one that scrolls on that axis (overflow auto or scroll), where the rest
//   is a scroll away, nor one whose text-overflow is ellipsis, a truncation
//   that shows itself.
// - covered: a visible control (a button, a link, a field, or an element of
//   a control's role) with its centre in the window, and in view of what
//   scrolls it, whose centre another element covers: what the browser finds
//   at that point (elementFromPoint), which a press there would press, is
//   neither the control, nor inside it, nor a label of it, nor an element
//   that holds it. While a modal dialog or a menu is open, only the controls
//   of the topmost one are checked, as it covers the page under it.
//
// Visible is rendered, with its visibility and opacity (checkVisibility),
// and not within a box that shows nothing of what it holds, as what the page
// shows to assistive technology alone (sr-only): one clipped to nothing
// (clip-path inset(50%), or clip rect(0 0 0 0)), or a box of 1 px or less
// across or down that clips what it holds. Left out of text-overflow are canvas
// elements; form fields (input, textarea, and select), whose values are the
// user's data; content-editable regions, the rich-text editor's text, which
// is the user's too; and anything aria-hidden or inert, as Radix hides the
// page under a dialog. Left out of covered is anything aria-hidden or
// inert, which the page holds under a dialog or a sheet, where no press
// reaches it.
//
// It does not see a row wider than a box that scrolls it, as a row of
// controls that keep their labels on one line in a dialog, a docked panel,
// the command palette, or a menu, each of which scrolls down (overflow-y
// auto), and so sideways too: the row has no text of its own for
// text-overflow to measure, its controls past the box's edge are a scroll
// away, which covered leaves out, and the page is no wider. No screen of
// the suite has such a row, which only its screenshot would show.

import type { Page } from "@playwright/test";

/** A kind of problem of a page's layout, which the file's header describes. */
export type LayoutProblemKind = "page-wider" | "text-overflow" | "covered";

/** A problem of a page's layout. */
export interface LayoutProblem {
  kind: LayoutProblemKind;
  /**
   * Where the element is, in short: the dialog, menu, or landmark that holds
   * it, if any, and then its tag, its role, and its accessible name, as near
   * as its attributes tell, or else its first 60 characters of text.
   */
  element: string;
  /** The element's text, its first 60 characters. */
  text: string;
  /** How much wider than the window the page is, or what covers a control. */
  detail?: string;
}

/** Returns the problems of page's layout as it is now, of the kinds of the file's header. */
export async function layoutProblems(page: Page): Promise<LayoutProblem[]> {
  return page.evaluate((): LayoutProblem[] => {
    const root = document.documentElement;
    // The window, without its scroll bars, over which nothing is pressed.
    const width = root.clientWidth;
    const height = root.clientHeight;
    const problems: LayoutProblem[] = [];

    /** Returns text with its runs of white space as one space, cut to 60 characters. */
    const short = (text: string) =>
      text.replace(/\s+/g, " ").trim().slice(0, 60);
    const textOf = (el: Element) => short(el.textContent ?? "");
    /** The name that el's attributes give it, as a landmark's. */
    const labelOf = (el: Element) => {
      const label = el.getAttribute("aria-label");
      if (label !== null && label.trim() !== "") {
        return short(label);
      }
      const by = el.getAttribute("aria-labelledby");
      return by === null
        ? ""
        : short(
            by
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent ?? "")
              .join(" "),
          );
    };
    /** The labels of a field or a button, which a press on presses it. */
    const labelsOf = (el: Element): Element[] =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLButtonElement
        ? [...(el.labels ?? [])]
        : [];
    /** el's accessible name, as near as its attributes, its labels, and its text tell. */
    const nameOf = (el: Element) =>
      labelOf(el) || short(labelsOf(el).map(textOf).join(" ")) || textOf(el);
    const describe = (el: Element, name: string) => {
      const role = el.getAttribute("role");
      return `${el.tagName.toLowerCase()}${role === null ? "" : `[role=${role}]`}${name === "" ? "" : ` "${name}"`}`;
    };
    // What a reader finds an element by: the dialog, menu, or landmark that
    // holds it, named by its attributes alone, as a landmark's text is the
    // whole of what it holds.
    const holders =
      'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="toolbar"], [role="region"], [role="navigation"], [role="complementary"], nav, aside, header, main, form, section[aria-label], section[aria-labelledby]';
    const pathOf = (el: Element) => {
      const holder = el.parentElement?.closest(holders);
      const own = describe(el, nameOf(el));
      return holder === null || holder === undefined
        ? own
        : `${describe(holder, labelOf(holder))} > ${own}`;
    };

    // Whether an element is within a box that shows nothing of what it
    // holds, by the element itself or one that holds it: one clipped to
    // nothing, as sr-only clips it (clip-path inset(50%)), as an older
    // pattern does (clip rect(0 0 0 0)), or as a box of 1 px or less across
    // or down that clips what it holds does, as a region collapsed to
    // nothing.
    const hidden = new Map<Element, boolean>();
    const clippedAway = (el: Element | null): boolean => {
      if (el === null || el === document.body || el === root) {
        return false;
      }
      let known = hidden.get(el);
      if (known === undefined) {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        known =
          style.clipPath === "inset(50%)" ||
          style.clip === "rect(0px, 0px, 0px, 0px)" ||
          ((box.width <= 1 || box.height <= 1) &&
            (style.overflowX !== "visible" || style.overflowY !== "visible")) ||
          clippedAway(el.parentElement);
        hidden.set(el, known);
      }
      return known;
    };
    const visible = (el: Element) =>
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      !clippedAway(el);
    const unreachable = (el: Element) =>
      el.closest('[aria-hidden="true"], [inert]') !== null;

    // page-wider, with the outermost element past the window's right edge,
    // in the order of the document: the one that the page widens for.
    if (root.scrollWidth > width + 1) {
      let widest: Element = root;
      for (const el of document.body.querySelectorAll("*")) {
        const parent = el.parentElement;
        if (
          parent !== null &&
          el.getBoundingClientRect().right > width + 1 &&
          parent.getBoundingClientRect().right <= width + 1 &&
          visible(el)
        ) {
          widest = el;
          break;
        }
      }
      problems.push({
        kind: "page-wider",
        element: pathOf(widest),
        text: textOf(widest),
        detail: `${root.scrollWidth} px wide in a window ${width} px wide`,
      });
    }

    // text-overflow, of the box that lays out each text: its nearest
    // element that is not inline, which a span or a link is of.
    const display = new Map<Element, string>();
    const displayOf = (el: Element) => {
      let known = display.get(el);
      if (known === undefined) {
        known = getComputedStyle(el).display;
        display.set(el, known);
      }
      return known;
    };
    const boxes = new Set<Element>();
    const texts = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
      if ((node.textContent ?? "").trim() === "") {
        continue;
      }
      let box = node.parentElement;
      while (
        box !== null &&
        box !== document.body &&
        (displayOf(box) === "inline" || displayOf(box) === "contents")
      ) {
        box = box.parentElement;
      }
      if (box !== null && box !== document.body) {
        boxes.add(box);
      }
    }
    const scrolls = (overflow: string) =>
      overflow === "auto" || overflow === "scroll";
    const clips = (overflow: string) =>
      overflow === "hidden" || overflow === "clip";
    for (const box of boxes) {
      if (
        box.closest("canvas, input, textarea, select") !== null ||
        (box instanceof HTMLElement && box.isContentEditable) ||
        unreachable(box) ||
        !visible(box)
      ) {
        continue;
      }
      const style = getComputedStyle(box);
      if (style.textOverflow === "ellipsis") {
        continue;
      }
      const wider =
        box.scrollWidth > box.clientWidth + 1 && !scrolls(style.overflowX);
      const taller =
        box.scrollHeight > box.clientHeight + 1 && clips(style.overflowY);
      if (wider || taller) {
        problems.push({
          kind: "text-overflow",
          element: pathOf(box),
          text: textOf(box),
          detail: wider
            ? `${box.scrollWidth} px of content in a box ${box.clientWidth} px wide`
            : `${box.scrollHeight} px of content in a box ${box.clientHeight} px high`,
        });
      }
    }

    // covered, of the controls of the topmost modal dialog or menu, if one
    // is open, as it covers the page's, or else of the page's.
    const controls =
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], [role="combobox"]';
    const layers = [
      ...document.querySelectorAll('[aria-modal="true"], [role="menu"]'),
    ].filter(visible);
    const top = layers.at(-1) ?? document.body;
    // Whether an element that scrolls has scrolled the point x, y of el
    // out of its view, as an item of a list below the list's fold, which a
    // scroll brings back. What scrolls an element is what holds the box
    // that it is placed in: for one placed absolutely its nearest
    // positioned holder (offsetParent), and for one that is fixed nothing.
    const scrolledAway = (el: Element, x: number, y: number) => {
      for (let placed = el; ; ) {
        const position = getComputedStyle(placed).position;
        const holder =
          position === "fixed"
            ? null
            : position === "absolute" && placed instanceof HTMLElement
              ? placed.offsetParent
              : placed.parentElement;
        if (holder === null || holder === document.body || holder === root) {
          return false;
        }
        const style = getComputedStyle(holder);
        const view = holder.getBoundingClientRect();
        if (
          (scrolls(style.overflowX) && (x < view.left || x >= view.right)) ||
          (scrolls(style.overflowY) && (y < view.top || y >= view.bottom))
        ) {
          return true;
        }
        placed = holder;
      }
    };
    for (const control of top.querySelectorAll(controls)) {
      if (unreachable(control) || !visible(control)) {
        continue;
      }
      const box = control.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (
        box.width === 0 ||
        box.height === 0 ||
        x < 0 ||
        y < 0 ||
        x >= width ||
        y >= height ||
        scrolledAway(control, x, y)
      ) {
        continue;
      }
      const over = document.elementFromPoint(x, y);
      if (
        over === null ||
        control.contains(over) ||
        over.contains(control) ||
        labelsOf(control).some((label) => label.contains(over))
      ) {
        continue;
      }
      problems.push({
        kind: "covered",
        element: pathOf(control),
        text: textOf(control),
        detail: `under ${pathOf(over)}`,
      });
    }
    return problems;
  });
}
