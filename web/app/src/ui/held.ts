// What a form of an entity shows while the user edits it (PRD FR-RT-02 AC3):
// the entity as the page has it, which the project's document, or a read of
// the page's, changes as it changes elsewhere, until the user is in the
// form, with the focus, or has changed something in it, and then as it was
// once they came in, so that such a change does not take away the focus, a
// selection, or what the user typed, until the focus leaves the form with
// nothing changed, or the form lets go of it, as once it is saved. The form
// is shown anew, with controls of its own, once what it shows changes (key),
// as with another revision of the entity, or without one, as by a batch of
// the page's own that the server has yet to answer, or that the device keeps
// while it is offline, as a drag of the node that the form is of (alike),
// and the focus, if it was in the form, is on the control in its place that
// had it, or that opened what had it in a portal, which goes with the form
// shown anew, so that the form holds what it shows for as long as the focus is
// in it, rather than lose the focus to the page, and hold what it showed
// once the user has left it (FR-RT-02 AC3). What the user changes while a
// save of the form is under way is no part of what it saves, which the form
// is told by changedSince, and goes on holding then, rather than be shown
// anew without it.

import {
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { focusIsNowhere } from "../shell/focus";

/** What a form shows of an entity, and how it holds it. */
export interface Held<T> {
  /** What the form shows. */
  shown: T;
  /** The key of the form, which shows it anew once what it shows changes. */
  key: string;
  /** The form, as useFocusRefusal finds its fields. */
  form: RefObject<HTMLFormElement | null>;
  /** The props of the form, which hold what it shows as the user comes in, and let go of it as they leave. */
  props: {
    ref: (form: HTMLFormElement | null) => void;
    onFocus: (event: FocusEvent<HTMLFormElement>) => void;
    onChange: () => void;
    onBlur: (event: FocusEvent<HTMLFormElement>) => void;
  };
  /**
   * Holds value, what the user changed over the entity as it is now, as
   * once a save was refused for a change made elsewhere since, which the
   * form shows anew, and which the focus leaving it does not let go.
   */
  hold: (value: T) => void;
  /**
   * Holds the entity as the page has it now while the focus is in the form,
   * and lets go of it otherwise, as once a save found nothing changed, of a
   * form whose controls show written, which stays as it is under the user
   * where the entity is of the same revision.
   */
  holdNow: (written: T) => void;
  /**
   * Lets go of what the form holds, which it shows anew as the page has it,
   * but for a form whose controls show written, if given, as what it saved,
   * which stays as it is where the page has that at the same revision, and,
   * while the focus is in it, whatever now is at that revision: the entity as
   * the page has it, which the form may not have rendered yet, as once the
   * page read it again.
   */
  release: (written?: T, now?: T) => void;
  /** Notes that the form is sent, as it is now. */
  sent: () => void;
  /** Reports whether the user changed something in the form since it was sent. */
  changedSince: () => boolean;
}

/**
 * Returns what of a form the focus may be in, each by its place, which the
 * one in its stead in the form shown anew has too: a control by its name,
 * whatever else came to the form or went from it meanwhile, and one without,
 * as a button, by how many of its kind it comes after, as the form has them
 * as it goes (useHeld's ref); an editable text, as a rich text's, which is no
 * form control, likewise: the elements that are editable, or say that they
 * are not, of which none that holds them does (the editing hosts, rather than
 * the atoms within them that ProseMirror marks); and the controls of its
 * toolbars, as a rich text's, which one that may not be changed has none of.
 * A hidden field takes no focus.
 */
function placesOf(form: HTMLFormElement): Map<string, Element> {
  const places = new Map<string, Element>();
  const add = (kind: string, element: Element) => {
    for (let nth = 0; ; nth++) {
      const place = `${kind}:${nth}`;
      if (!places.has(place)) {
        places.set(place, element);
        return;
      }
    }
  };
  for (const element of form.elements) {
    if (element.matches('input[type="hidden"]')) {
      continue;
    }
    const toolbar = element.closest('[role="toolbar"]');
    if (toolbar !== null && form.contains(toolbar)) {
      add("toolbar", element);
    } else {
      const name = element.getAttribute("name");
      add(name === null ? element.localName : `name:${name}`, element);
    }
  }
  for (const element of form.querySelectorAll("[contenteditable]")) {
    if (!element.parentElement?.closest("[contenteditable]")) {
      add("text", element);
    }
  }
  return places;
}

/** Returns the place of element among those of form (placesOf), or "", which is none's, of one that has none. */
function placeIn(form: HTMLFormElement, element: Element): string {
  for (const [place, at] of placesOf(form)) {
    if (at === element) {
      return place;
    }
  }
  return "";
}

/** The props of an editor's form that tell the keys that went down in it from one held as it opened (useOwnKeys). */
export interface OwnKeys {
  onKeyDownCapture: (event: KeyboardEvent) => void;
  onKeyUpCapture: (event: KeyboardEvent) => void;
}

/**
 * Returns the props of an editor's form that keep the keys that went down
 * in it, by their places, whose repeats, as the user holds one, are the
 * user's typing: a key held as the form opened, as the Enter on what opened
 * it, goes on repeating into what the form gave the focus, where its
 * repeats do nothing until it goes up, rather than submit the form, or add
 * a paragraph for each, which the user never typed. The canvas's editor of
 * a text and the script view's forms share it.
 */
export function useOwnKeys(): OwnKeys {
  const pressed = useRef(new Set<string>());
  return {
    onKeyDownCapture: (event) => {
      if (!event.repeat) {
        pressed.current.add(event.code);
      } else if (!pressed.current.has(event.code)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onKeyUpCapture: (event) => {
      pressed.current.delete(event.code);
    },
  };
}

/**
 * Returns what a form of given, an entity, shows, and how it holds it. alike
 * reports whether two states of the entity at one revision are the same to
 * the form, as in the fields that it shows: the form is shown anew once they
 * are not. Without it, only another revision shows the form anew. taken,
 * where it is given, is what a form of the entity held as it went, changed by
 * the user, which this one starts from, and holds as that one did: what it
 * showed, and whether the user had changed something since it was sent.
 */
export function useHeld<T extends { rev: number }>(
  given: T,
  alike: (a: T, b: T) => boolean = () => true,
  taken?: { value: T; changedSince: boolean },
): Held<T> {
  const form = useRef<HTMLFormElement>(null);
  // The entity as the page had it as the form let go of it, until the form
  // is given it, or a later one: the form, shown anew, holds what it shows
  // if the focus is in it, which would else be the one from before.
  const [ahead, setAhead] = useState<T>();
  const entity = ahead !== undefined && ahead.rev > given.rev ? ahead : given;
  if (ahead !== undefined && entity === given) {
    setAhead(undefined);
  }
  // What the form holds, and whether it is what the user changed over the
  // entity (hold), which the form shows anew, as a key of its own, once it
  // lets go of it, though the entity is of the same revision.
  // Each such is of a key of its own, as one over an entity of the same
  // revision as the one before.
  const [held, setHeld] = useState<{ value: T; typed: number } | undefined>(
    taken && { value: taken.value, typed: 1 },
  );
  const typings = useRef(taken === undefined ? 0 : 1);
  // Whether the user has changed something in the form since it held the
  // entity, which the focus leaving it then does not let go; and since the
  // form was sent.
  const changed = useRef(taken !== undefined);
  const since = useRef(taken?.changedSince ?? false);
  // The place (placesOf) of the form's control that has the focus, while one
  // has, or that opened what has it in a portal; and that control, where it
  // has the focus itself.
  const focused = useRef<string>(undefined);
  const had = useRef<Element>(undefined);
  // The place of the control that the focus last left, until the form lets
  // go, which the focus in what that control opened in a portal, as a rich
  // text's link dialog, is at (props.onFocus).
  const left = useRef<string>(undefined);
  // The letting go of the form that the focus leaving it waits with
  // (props.onBlur).
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const shown = held?.value ?? entity;
  // What the form's controls were last made of, or show since, as what a save
  // wrote (wrote), and how often they were made anew without another revision.
  const [made, setMade] = useState({ value: shown, times: 0 });
  const anew = made.value.rev === shown.rev && !alike(made.value, shown);
  if (anew || made.value.rev !== shown.rev) {
    setMade({ value: shown, times: made.times + (anew ? 1 : 0) });
  }
  const wrote = (written: T | undefined) => {
    if (written !== undefined) {
      setMade((before) => ({ ...before, value: written }));
    }
  };
  // Lets go of what the form holds, but for a form whose controls show
  // written, of the revision of now, the entity as the page has it, while the
  // user is in it, or in what a control of it opened in a portal: the form
  // keeps its key, and the focus, which stays where it is, does not come into
  // it again, which would hold it (props.onFocus), so that the next change of
  // the entity would show it anew under them. It goes on showing written
  // where the page has something else, as by a drag that has no answer yet,
  // until they leave it. One shown anew, of another revision, holds what it
  // shows once the focus is back in it (ref), and not where the control that
  // had it can take it no more, as no leaving would let go of it then.
  const holdShown = (written: T | undefined, now: T | undefined) => {
    const within =
      form.current?.contains(document.activeElement) === true ||
      (focused.current !== undefined && !focusIsNowhere(document));
    if (!within || written === undefined || written.rev !== now?.rev) {
      setHeld(undefined);
      return;
    }
    const value = alike(written, now) ? now : written;
    setHeld((before) => ({ value, typed: before?.typed ?? 0 }));
  };
  // The form shown anew has the focus where it had it: its controls before
  // went with it, without the form being told that the focus left them, as
  // React tells of no blur while it changes the page. One that can take it no
  // more, as a disabled one, leaves the user out of the form, as does a focus
  // that is elsewhere, where the user took it once the control that had it
  // had gone from the form as it was.
  const ref = useCallback((node: HTMLFormElement | null) => {
    const before = form.current;
    form.current = node;
    const at = focused.current;
    if (node === null) {
      // The form goes, with the focus still in it: its control's place is the
      // one that it has now, as others may have come before it, or gone,
      // since the focus came to it.
      const control = before?.ownerDocument.activeElement;
      if (at !== undefined && control && before?.contains(control)) {
        focused.current = placeIn(before, control);
      }
      return;
    }
    if (at === undefined || node.contains(node.ownerDocument.activeElement)) {
      return;
    }
    const control = placesOf(node).get(at);
    if (control instanceof HTMLElement && focusIsNowhere(node.ownerDocument)) {
      control.focus();
    }
    if (!node.contains(node.ownerDocument.activeElement)) {
      focused.current = undefined;
    }
  }, []);
  const holdEntity = () =>
    setHeld((before) => before ?? { value: entity, typed: 0 });
  // Has the form let go, once the focus has not come back into it, or into
  // what a control of it opened, of what it holds, where the user changed
  // nothing in it.
  const letGo = useCallback(() => {
    clearTimeout(leaving.current);
    leaving.current = setTimeout(() => {
      leaving.current = undefined;
      left.current = undefined;
      if (!changed.current) {
        setHeld(undefined);
      }
    });
  }, []);
  // The control that has the focus may go from the form as it is, as an
  // attribute's field once another session deletes the attribute, of which
  // neither the browser nor React tells the form: the user has left it then,
  // as if the focus had. One of a form shown anew while the window has no
  // focus has the focus without the browser telling so (props.onFocus) until
  // the user is back. What a control opened in a portal is none of these: as
  // it closes, it gives the focus back to the control, if only with the next
  // frame, as a rich text's dialogs do, and the form holds on until then.
  useEffect(() => {
    if (
      focused.current !== undefined &&
      had.current?.isConnected === false &&
      !form.current?.contains(document.activeElement)
    ) {
      focused.current = undefined;
      had.current = undefined;
      letGo();
    }
  });
  return {
    shown,
    key: `${shown.rev}${held?.typed ? `+${held.typed}` : ""}${made.times > 0 ? `.${made.times}` : ""}`,
    form,
    props: {
      ref,
      onFocus: (event) => {
        clearTimeout(leaving.current);
        leaving.current = undefined;
        const at = placeIn(event.currentTarget, event.target as Element);
        had.current = event.currentTarget.contains(event.target as Node)
          ? (event.target as Element)
          : undefined;
        // The focus in what a control opened in a portal, outside the
        // form's elements, is at that control, which the form shown anew,
        // without what was opened, gives it back to, rather than to the page.
        focused.current =
          at === "" && !event.currentTarget.contains(event.target as Node)
            ? (left.current ?? at)
            : at;
        holdEntity();
      },
      onChange: () => {
        changed.current = true;
        since.current = true;
        holdEntity();
      },
      onBlur: (event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }
        // The page itself lost the focus, as to another tab or window, and
        // the control that had it has it again once the user is back, as
        // the form held what it showed meanwhile.
        if (event.target === event.currentTarget.ownerDocument.activeElement) {
          return;
        }
        // The form shown anew meanwhile, as once a save ends, leaves the
        // focus where the user took it.
        left.current = focused.current;
        focused.current = undefined;
        // What a control of the form opened in a portal, as a rich text's
        // link dialog or a menu, is outside the form's elements, but React
        // tells the form of the focus in it (onFocus), right after this, as
        // the focus moves: the form lets go only once it has not, rather
        // than let go and hold again, which would show it anew, without
        // what was opened, where what it shows changed meanwhile.
        letGo();
      },
    },
    hold: (value) => {
      changed.current = true;
      typings.current++;
      setHeld({ value, typed: typings.current });
    },
    holdNow: (written) => {
      changed.current = false;
      wrote(written);
      holdShown(written, entity);
    },
    release: (written, now) => {
      changed.current = false;
      wrote(written);
      setAhead(now);
      holdShown(written, now);
    },
    sent: () => {
      since.current = false;
    },
    changedSince: () => since.current,
  };
}
