// The inspector of the annotation selected on a board's canvas (PRD
// FR-EDIT-12, plan note N140): a group frame's label, or a note's text, whole,
// which the canvas draws as much of as the note has room for, and its place
// and its size, which a drag changes too, as fields that need no drag (WCAG
// 2.5.7). The place of a frame moves what it holds with it, as its drag does,
// in the one command of the form's batch. On a board that the user may not
// change it shows the annotation's text alone.

import type { Annotation, RichTextDoc } from "@storycreep/shared/api";
import {
  emptyRichText,
  plainTextOf,
  segmentsOf,
} from "@storycreep/shared/richtext";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { refusalOf } from "../auth/refusal";
import {
  ConflictNotice,
  changedOf,
  SaveStatus,
  trimmedOf,
  typedTexts,
  useEntityForm,
  useKeepTyped,
  valueIn,
} from "../content/form";
import { hundredths } from "../document/hundredths";
import { useProjectDocument } from "../document/react";
import { equal } from "../document/reconcile";
import { payloadField } from "../project/dialogs";
import type { Command } from "../project/queries";
import { RichTextEditor } from "../richtext/RichTextEditor";
import { useTypedText } from "../richtext/typed";
import { Button } from "../ui/Button";
import { TextField, useFocusRefusal } from "../ui/Field";
import { Alert } from "../ui/Page";
import type { CanvasActions } from "./actions";
import { annotationText, labelDoc, moveAllBatch, noNames } from "./annotations";
import { numberOf, onBoard, positionLimit, shifted, sizeLimit } from "./edit";
import { annotationName } from "./labels";
import { excerpt } from "./text";

/** The most characters of a frame's label (package annotation). */
const maxLabelChars = 200;

const annotationField = payloadField("text", "size.width", "size.height");

/** What the annotation's form holds, as it reads it of its fields, but for a note's text, which its editor gives it. */
interface AnnotationValues {
  /** What a note's editor held as the form went, where the user changed it (useKeepTyped). */
  text?: RichTextDoc;
  label: string;
  x: string;
  y: string;
  width: string;
  height: string;
}

function valuesOf(annotation: Annotation): AnnotationValues {
  return {
    label: annotation.kind === "frame" ? annotationText(annotation.text) : "",
    x: String(annotation.position.x),
    y: String(annotation.position.y),
    width: String(annotation.size.width),
    height: String(annotation.size.height),
  };
}

/** The form of an annotation, which it sends in one batch, as every form of an entity does (useEntityForm). */
function AnnotationForm({
  projectId,
  annotation,
  heldBy,
}: {
  projectId: string;
  annotation: Annotation;
  /** Returns the IDs of what the annotation of id holds, which its place moves with it (Scene's heldBy). */
  heldBy: (id: string) => { nodes: string[]; annotations: string[] };
}) {
  const { t } = useTranslation();
  const doc = useProjectDocument(projectId);
  const form = useEntityForm<Annotation, AnnotationValues>(
    projectId,
    annotation,
    ["text", "position", "size"],
    (view, id) => view.annotations.get(id),
    { form: "annotation", boardId: annotation.board_id, item: annotation.id },
  );
  const { commands, held, shown, against } = form;
  const [invalid, setInvalid] = useState<
    Partial<Record<keyof AnnotationValues, string>>
  >({});
  // What the note's editor holds, of the form shown alone.
  const noteText = useTypedText(held, form.kept?.text);
  const refusal = refusalOf(form.error, t, annotationField);
  useFocusRefusal(held.form, commands.error);
  const frame = shown.kind === "frame";
  const values = form.kept ?? valuesOf(shown);
  /** Returns what the fields of element, the form's, hold. */
  const read = (element: HTMLFormElement): AnnotationValues => ({
    label: frame
      ? trimmedOf(valueIn(element, "label"), valuesOf(against).label)
      : "",
    x: valueIn(element, "x"),
    y: valueIn(element, "y"),
    width: valueIn(element, "width"),
    height: valueIn(element, "height"),
  });
  /** Returns what Save sends of typed, what the form's fields hold, as changes of against, or what it refuses of it. */
  const savingOf = (typed: AnnotationValues, against: Annotation) => {
    const was = valuesOf(against);
    const problems: typeof invalid = {};
    const numbers = {
      x: numberOf(typed.x),
      y: numberOf(typed.y),
      width: numberOf(typed.width),
      height: numberOf(typed.height),
    };
    for (const field of ["x", "y"] as const) {
      const n = numbers[field];
      if (n === undefined || Math.abs(n) > positionLimit) {
        problems[field] = t("inspector.error.position");
      }
    }
    for (const field of ["width", "height"] as const) {
      const n = numbers[field];
      if (n === undefined || n < 1 || n > sizeLimit) {
        problems[field] = t("inspector.error.size");
      }
    }
    const note = noteText.value();
    if (!frame && note !== undefined && note.doc === undefined) {
      problems.text = t("inspector.error.text");
    }
    if (Object.keys(problems).length > 0) {
      return { problems };
    }
    // The numbers as the server keeps them, as the node's form reads its own.
    const place = onBoard({
      x: numbers.x as number,
      y: numbers.y as number,
    });
    const size = {
      width: hundredths(numbers.width as number),
      height: hundredths(numbers.height as number),
    };
    const changed = changedOf(
      {
        label: typed.label,
        x: String(place.x),
        y: String(place.y),
        width: String(size.width),
        height: String(size.height),
      },
      was,
    );
    const now = doc.store.getState().view.annotations.get(shown.id) ?? against;
    // A note's editor gives its text only once the user changes it: one that
    // it has not given is the one that the form shows, as what the user
    // wrote before a save of it was refused, which the form shows anew.
    const written = note?.doc ?? shown.text;
    const text: RichTextDoc | undefined = frame
      ? changed.label === undefined
        ? undefined
        : labelDoc(typed.label)
      : equal(written, against.text)
        ? undefined
        : written;
    // A place, and a size, are each one field of the server's, of two
    // numbers: the one that the user did not change is the annotation's as
    // the page has it now (NodeForm).
    const sized =
      changed.width === undefined && changed.height === undefined
        ? undefined
        : {
            width: changed.width === undefined ? now.size.width : size.width,
            height:
              changed.height === undefined ? now.size.height : size.height,
          };
    const moved =
      changed.x === undefined && changed.y === undefined
        ? undefined
        : {
            x: changed.x === undefined ? now.position.x : place.x,
            y: changed.y === undefined ? now.position.y : place.y,
          };
    const changes: Command[] = [];
    if (moved !== undefined) {
      changes.push(...moveOf(now, moved));
    }
    if (text !== undefined || sized !== undefined) {
      changes.push({
        type: "annotation.update",
        payload: {
          id: shown.id,
          ...(text === undefined ? {} : { text }),
          ...(sized === undefined ? {} : { size: sized }),
        },
        expected_rev: { [against.id]: against.rev },
      });
    }
    return {
      problems,
      changes,
      typed: {
        ...(text === undefined ? {} : { text }),
        ...(sized === undefined ? {} : { size: sized }),
        ...(moved === undefined ? {} : { position: moved }),
      },
      shows: { position: place, size },
    };
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const saving = savingOf(read(event.currentTarget), against);
    setInvalid(saving.problems);
    if (saving.changes === undefined) {
      form.refused();
      return;
    }
    form.save(saving.changes, saving.typed, { shows: saving.shows });
  };
  /** Returns the batch that moves the annotation, as the page has it now, to to, with what it holds, by as much. */
  const moveOf = (now: Annotation, to: Annotation["position"]): Command[] => {
    const view = doc.store.getState().view;
    const places = new Map([[now.id, to]]);
    const { nodes, annotations } = heldBy(now.id);
    for (const other of [
      ...nodes.map((id) => view.nodes.get(id)),
      ...annotations.map((id) => view.annotations.get(id)),
    ]) {
      if (other !== undefined) {
        places.set(other.id, {
          x: shifted(other.position.x, to.x - now.position.x),
          y: shifted(other.position.y, to.y - now.position.y),
        });
      }
    }
    return moveAllBatch(view, places, new Map([[against.id, against.rev]]));
  };
  useKeepTyped(form, () => {
    const element = held.form.current;
    const typed = element === null ? values : read(element);
    const kept = noteText.held();
    const text = kept ?? shown.text;
    const changed = changedOf(typed, valuesOf(against));
    return {
      values: { ...typed, text: kept },
      unsaved: (against) => savingOf(typed, against).changes?.length !== 0,
      name: annotationName(shown, t),
      texts: [
        ...(frame || equal(text, against.text)
          ? []
          : [
              {
                label: t("inspector.annotation.text"),
                text: plainTextOf(segmentsOf(text, noNames)),
              },
            ]),
        ...typedTexts(changed, {
          label: t("inspector.annotation.label"),
          x: t("inspector.x"),
          y: t("inspector.y"),
          width: t("inspector.width"),
          height: t("inspector.height"),
        }),
      ],
    };
  });
  const fieldName = (field: string) =>
    field === "text"
      ? frame
        ? t("inspector.annotation.label")
        : t("inspector.annotation.text")
      : field === "size"
        ? t("inspector.size")
        : t("inspector.position");
  const number = (name: "x" | "y" | "width" | "height", label: string) => (
    <TextField
      label={label}
      name={name}
      autoComplete="off"
      spellCheck={false}
      defaultValue={values[name]}
      error={
        invalid[name] ??
        (name === "width" || name === "height"
          ? refusal?.fields[`size.${name}`]
          : undefined)
      }
    />
  );
  return (
    <div className="space-y-4">
      <Alert
        message={form.overlaps.length > 0 ? undefined : refusal?.message}
      />
      <ConflictNotice
        form={form}
        fieldName={fieldName}
        shownValue={(field, value) =>
          field === "text"
            ? excerpt(annotationText(value as RichTextDoc))
            : undefined
        }
      />
      <SaveStatus form={form} />
      <form
        key={held.key}
        {...held.props}
        className="space-y-4"
        onSubmit={submit}
        noValidate
      >
        {frame ? (
          <TextField
            label={t("inspector.annotation.label")}
            name="label"
            autoComplete="off"
            maxLength={maxLabelChars}
            defaultValue={values.label}
            error={refusal?.fields.text}
          />
        ) : (
          <RichTextEditor
            label={t("inspector.annotation.text")}
            references={false}
            defaultValue={form.kept?.text ?? shown.text}
            error={invalid.text ?? refusal?.fields.text}
            onChange={noteText.onChange}
          />
        )}
        <fieldset className="space-y-2">
          <legend className="font-medium">{t("inspector.position")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {number("x", t("inspector.x"))}
            {number("y", t("inspector.y"))}
          </div>
          {frame && (
            <p className="text-sm text-fg-muted">
              {t("inspector.annotation.moves_contents")}
            </p>
          )}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="font-medium">{t("inspector.size")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {number("width", t("inspector.width"))}
            {number("height", t("inspector.height"))}
          </div>
        </fieldset>
        <Button type="submit" variant="primary" disabled={form.pending}>
          {frame
            ? t("inspector.annotation.save_frame")
            : t("inspector.annotation.save_note")}
        </Button>
      </form>
    </div>
  );
}

/** The inspector of the annotation selected: its form and its deletion, or, on a board that the user may not change, its text. */
export function AnnotationInspector({
  projectId,
  annotation,
  editable,
  actions,
  onDelete,
}: {
  projectId: string;
  annotation: Annotation;
  editable: boolean;
  actions: CanvasActions;
  /** Deletes the annotation, whose inspector goes with it. */
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  if (!editable) {
    return equal(annotation.text, emptyRichText()) ? (
      <p className="text-fg-muted">{t("inspector.annotation.empty")}</p>
    ) : (
      <RichTextEditor
        key={annotation.rev}
        label={
          annotation.kind === "frame"
            ? t("inspector.annotation.label")
            : t("inspector.annotation.text")
        }
        references={false}
        editable={false}
        defaultValue={annotation.text}
      />
    );
  }
  return (
    <div className="space-y-6">
      <AnnotationForm
        projectId={projectId}
        annotation={annotation}
        heldBy={actions.heldBy}
      />
      <section className="space-y-2">
        <h3 className="text-lg font-semibold">{t("inspector.actions")}</h3>
        {annotation.kind === "frame" && (
          <p className="text-sm text-fg-muted">
            {t("inspector.annotation.delete_hint")}
          </p>
        )}
        <Button variant="danger" onClick={onDelete}>
          {t("canvas.delete")}
        </Button>
      </section>
    </div>
  );
}
