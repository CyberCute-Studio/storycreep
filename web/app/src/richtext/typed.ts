// What a form keeps of a rich text of its entity, as the inspector's forms of a
// connection's label and of a note's text do: what its editor gave last, of
// the form shown by its key, as an expression's field keeps its source
// (expr/fields.ts).

import type { RichTextDoc } from "@storycreep/shared/api";
import { tryParseRichText } from "@storycreep/shared/richtext";
import { useRef } from "react";
import type { Held } from "../ui/held";
import type { RichTextValue } from "./convert";

/** What a form keeps of a rich text, of the form that held shows (useTypedText). */
export interface TypedRichText {
  /** What the text's editor tells of each change (RichTextEditor's onChange), which it tells the form of too. */
  readonly onChange: (value: RichTextValue, held: () => RichTextDoc) => void;
  /** Returns what the editor gave last, of the form shown, or undefined where the user has not changed the text. */
  readonly value: () => RichTextValue | undefined;
  /** Returns the document that the editor holds, of the form shown, though the server would refuse it, or undefined where the user has not changed the text, which may be one that this version of the app cannot read. */
  readonly held: () => RichTextDoc | undefined;
}

/**
 * Returns what a form keeps of a rich text, of the form that held shows, whose
 * key what it keeps is of, starting from kept, the document that the text's
 * editor held as the form went, if the user had changed it.
 */
export function useTypedText(
  held: Pick<Held<unknown>, "key" | "props">,
  kept?: RichTextDoc,
): TypedRichText {
  const typed = useRef<
    { key: string; value: RichTextValue; held: () => RichTextDoc } | undefined
  >(undefined);
  const started = useRef(false);
  if (!started.current) {
    started.current = true;
    if (kept !== undefined) {
      typed.current = {
        key: held.key,
        value: tryParseRichText(kept),
        held: () => kept,
      };
    }
  }
  const now = () =>
    typed.current?.key === held.key ? typed.current : undefined;
  return {
    onChange: (value, doc) => {
      typed.current = { key: held.key, value, held: doc };
      held.props.onChange();
    },
    value: () => now()?.value,
    held: () => now()?.held(),
  };
}
