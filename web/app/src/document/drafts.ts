// What the forms of the canvas's inspector held, typed and not saved, as they
// went (PRD FR-EDIT-02, plan note N141): as the user selected something else,
// closed the inspector, or opened another page, as another session deleted
// what the form was of, or as the board could be changed no longer. Each
// stays in the page's memory until its form is shown again, which starts from
// it (content/form.tsx), or the user discards it, on any board of the tab,
// whichever of the project's documents the page has by then, or until the
// page is signed in to another account, or signed out (Documents), or the tab
// is closed or reloaded, as what the forms of the comments hold does. The
// canvas says of which items it holds any (canvas/Unsaved.tsx).

import { createStore, type StoreApi } from "zustand/vanilla";

/** A text that the user typed in a form, with its field's label. */
export interface TypedText {
  label: string;
  text: string;
}

/** What a form held, typed and not saved, as it went. */
export interface Draft {
  projectId: string;
  boardId: string;
  /** The ID of what the canvas selects to show the form: a node, a connection, or an annotation. */
  item: string;
  /** The ID of what the form is of: the item, or a branch's output. */
  entity: string;
  /** The name of what the form is of, as it was as the form went. */
  name: string;
  /** The texts that the user typed, which the page shows once the form cannot be shown again. */
  texts: readonly TypedText[];
  /** Whether a save of the form is under way: until it ends, there is nothing to say of the draft, nor to discard, as a refusal leaves what the save sent. */
  saving: boolean;
  /** What the form shown again starts from, which it alone reads (content/form.tsx). */
  held: unknown;
}

/** The drafts of the page. */
export interface Drafts {
  /** Each by its form's key, the last that went last. */
  kept: ReadonlyMap<string, Draft>;
  /** The item that the user asked to go back to on another board, whose canvas selects it as it shows. */
  asked?: { boardId: string; item: string };
  /** How many times the account changed, by which a form that goes only after that, as it does, is told from one of the account's. */
  accounts: number;
}

export type DraftStore = StoreApi<Drafts>;

/** Returns a store that holds no draft. */
export function createDrafts(): DraftStore {
  return createStore<Drafts>(() => ({ kept: new Map(), accounts: 0 }));
}

/** Has store hold draft under key, as the last that went. */
export function keepDraft(store: DraftStore, key: string, draft: Draft): void {
  store.setState(({ kept }) => {
    const next = new Map(kept);
    next.delete(key);
    return { kept: next.set(key, draft) };
  });
}

/** Has store hold draft under key in the place of the one that it holds, as once the save that was under way as that one went has ended. */
export function replaceDraft(
  store: DraftStore,
  key: string,
  draft: Draft,
): void {
  store.setState(({ kept }) => ({ kept: new Map(kept).set(key, draft) }));
}

/** Has store hold none of the drafts of keys. */
export function dropDrafts(store: DraftStore, keys: readonly string[]): void {
  if (!keys.some((key) => store.getState().kept.has(key))) {
    return;
  }
  store.setState(({ kept }) => ({
    kept: new Map([...kept].filter(([key]) => !keys.includes(key))),
  }));
}

/** Has store hold nothing, as once the page is of another account, nor anything of a form of the account before (Drafts.accounts). */
export function clearDrafts(store: DraftStore): void {
  store.setState(
    ({ accounts }) => ({ kept: new Map(), accounts: accounts + 1 }),
    true,
  );
}
