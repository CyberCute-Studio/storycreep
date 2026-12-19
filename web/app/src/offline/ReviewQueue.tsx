// The review queue of the sync panel (PRD FR-OFF-04, plan note N99): each
// change made offline that the server refused for what it does, with what
// changed of each entity on the server and in the change, both versions side
// by side on demand, the later changes held behind it, as they touch what it
// touches, and what the user may decide of it: keep mine or keep theirs of a
// conflict, restore and apply, or discard, of one whose entity is in the
// trash, discard of one whose entity is gone, and send again or discard of
// any other refusal. Nothing is applied or discarded until the user decides,
// and the device keeps the queue until then, over a reload too. A change that
// the user discards is kept apart on the device, which lists it below, with
// an export of them as JSON, so that it can still be inspected (AC2), and a
// clear of them, which asks first, as it cannot be undone.

import { ApiError, type CommandBody } from "@storycreep/shared/api";
import { formatDateTime } from "@storycreep/shared/i18n";
import {
  plainTextOf,
  segmentsOf,
  tryParseRichText,
} from "@storycreep/shared/richtext";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { AlertDialog } from "radix-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { sessionQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import { excerpt } from "../canvas/text";
import { placeOf } from "../document/doc";
import { useDocumentState, useProjectDocument } from "../document/react";
import {
  choicesOf,
  type DroppedBatch,
  droppedKept,
  type ReviewChoice,
  type ReviewEntity,
  type ReviewItem,
} from "../document/review";
import type { ProjectDocument } from "../document/store";
import { Button, pressedClass } from "../ui/Button";
import { ConfirmButtons, ConfirmFrame } from "../ui/Dialog";
import { droppedExport, droppedFileName, saveJson } from "./pending";

/** Returns the review queue of the document of projectId, as it changes. */
function useReviewItems(doc: ProjectDocument): ReviewItem[] {
  // Read anew as the queue changes, as what the page sends changes, and as
  // the document's view does, whose entities the server's versions are.
  const version = useDocumentState(doc, (s) => s.queueVersion);
  const sending = useDocumentState(doc, (s) => s.sending);
  const view = useDocumentState(doc, (s) => s.view);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version, sending, and view tell that what the review queue reads changed
  return useMemo(() => doc.reviewItems(), [doc, version, sending, view]);
}

/** Returns the names of the types of commands, each once, as the sync panel lists them. */
function typesOf(commands: readonly { type: string }[]): string[] {
  return [...new Set(commands.map((c) => c.type))];
}

/** The types of commands, each in code, as the sync panel lists a change's. */
function Types({ commands }: { commands: readonly { type: string }[] }) {
  return (
    <>
      {typesOf(commands).map((type, i) => (
        <span key={type}>
          {i > 0 && ", "}
          <code>{type}</code>
        </span>
      ))}
    </>
  );
}

/** What rich text, as a value of a reference, names, which the review shows as it is written, in braces. */
const valueNames = {
  value: (ref: string) => ref,
  component: (id: string) => id,
};

/**
 * Returns value, a field's, as the review shows it: a text as it is, a
 * rich text as its plain text, an expression as its source, none as a dash,
 * and anything else as JSON.
 */
export function shownValue(value: unknown, t: TFunction): string {
  if (value === undefined || value === null || value === "") {
    return t("review.value.none");
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  const rich = tryParseRichText(value);
  if (rich.doc !== undefined) {
    const text = plainTextOf(segmentsOf(rich.doc, valueNames));
    return text === "" ? t("review.value.none") : text;
  }
  if (
    typeof value === "object" &&
    "source" in value &&
    typeof value.source === "string"
  ) {
    return value.source === "" ? t("review.value.none") : value.source;
  }
  return JSON.stringify(value);
}

/** The most characters of an annotation's text that names it in the review. */
const openingLength = 60;

/** Returns the opening of text, an annotation's, on one line, or undefined for none. */
function openingOf(text: unknown): string | undefined {
  const { doc } = tryParseRichText(text);
  return doc === undefined
    ? undefined
    : excerpt(
        plainTextOf(segmentsOf(doc, valueNames)).replace(/\s+/g, " ").trim(),
        openingLength,
      );
}

/**
 * Returns the label of the entity of a review item: its kind, and its name or
 * title, if it has one, or, of an annotation, which has neither, the opening of
 * its label or its text, which tells it from the board's others.
 */
function useEntityLabel(entity: ReviewEntity): string {
  const { t } = useTranslation();
  const place = placeOf(entity.id);
  // Each key as a literal, which extraction reads (i18n.ts's TestCatalogs).
  const kinds = {
    project: t("review.entity.project"),
    folders: t("review.entity.folder"),
    boards: t("review.entity.board"),
    nodes: t("review.entity.node"),
    connections: t("review.entity.connection"),
    annotations: t("review.entity.annotation"),
    variables: t("review.entity.variable"),
    componentTypes: t("review.entity.component_type"),
    components: t("review.entity.component"),
    output: t("review.entity.output"),
    attribute: t("review.entity.attribute"),
  };
  const kind =
    place === undefined
      ? t("review.entity.other")
      : place.of === "kind"
        ? kinds[place.kind]
        : kinds[place.of];
  const annotated = place?.of === "kind" && place.kind === "annotations";
  const named = [entity.theirs, entity.base, entity.mine]
    .map((e) => e?.name ?? e?.title ?? (annotated ? openingOf(e?.text) : ""))
    .find((n): n is string => typeof n === "string" && n !== "");
  return named === undefined
    ? kind
    : t("review.entity.named", { kind, name: named });
}

/** An entity of a review item: what changed of it on the server and in the change, and both versions side by side on demand. */
function EntityView({ entity, side }: { entity: ReviewEntity; side: boolean }) {
  const { t } = useTranslation();
  const label = useEntityLabel(entity);
  const about =
    entity.state === "deleted"
      ? t("review.entity.deleted")
      : entity.state === "gone"
        ? t("review.entity.gone")
        : entity.mine === undefined
          ? t("review.entity.mine_deletes")
          : t("review.entity.changed");
  // Side by side, every field of either version that the review compares;
  // otherwise those that either changed.
  const fields = side ? entity.compared : entity.fields;
  return (
    <div className="space-y-2">
      <p>
        <span className="font-medium">{label}</span> {about}
      </p>
      {fields.length > 0 && (
        <table className="w-full table-fixed border-collapse text-left">
          <thead>
            <tr>
              <th scope="col" className="w-1/5 border-b border-border py-1">
                {t("review.field")}
              </th>
              <th scope="col" className="border-b border-border py-1">
                {t("review.mine")}
              </th>
              <th scope="col" className="border-b border-border py-1">
                {t("review.theirs")}
              </th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.field} className="align-top">
                <th scope="row" className="py-1 pr-2 font-normal">
                  <code>{f.field}</code>
                </th>
                <td className="whitespace-pre-wrap break-words py-1 pr-2">
                  {entity.mine === undefined
                    ? t("review.value.deleted")
                    : shownValue(f.mine, t)}
                  {f.changedMine && (
                    <span className="block text-fg-muted">
                      {t("review.changed_mine")}
                    </span>
                  )}
                </td>
                <td className="whitespace-pre-wrap break-words py-1">
                  {entity.theirs === undefined
                    ? t("review.value.gone")
                    : shownValue(f.theirs, t)}
                  {f.changedTheirs && (
                    <span className="block text-fg-muted">
                      {t("review.changed_theirs")}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Returns what the button of choice says. */
function useChoiceLabel(): (choice: ReviewChoice) => string {
  const { t } = useTranslation();
  const labels: Record<ReviewChoice, string> = {
    mine: t("review.choice.mine"),
    theirs: t("review.choice.theirs"),
    restore: t("review.choice.restore"),
    again: t("review.choice.again"),
    discard: t("review.choice.discard"),
  };
  return (choice) => labels[choice];
}

/** A change of the review queue, with what the user may decide of it. */
function ItemView({ doc, item }: { doc: ProjectDocument; item: ReviewItem }) {
  const { t, i18n } = useTranslation();
  const label = useChoiceLabel();
  const [side, setSide] = useState(false);
  const [failed, setFailed] = useState(false);
  // A sentence, as a refusal's message is, which the item's text goes on
  // after.
  const reason =
    (item.error === undefined
      ? undefined
      : refusalOf(
          new ApiError(new Response(null, { status: item.status }), item.error),
          t,
        ).message) ?? t("review.item.status", { status: item.status });
  const about =
    item.kind === "conflict"
      ? t("review.item.conflict")
      : item.kind === "deleted"
        ? t("review.item.deleted")
        : item.kind === "gone"
          ? t("review.item.gone")
          : t("review.item.refused", { reason });
  // A decision under way, which a second press of a choice, before the item
  // says that it is being recorded, does not make again, as the document
  // would refuse it.
  const deciding = useRef(false);
  const [busy, setBusy] = useState(false);
  const decide = (choice: ReviewChoice) => {
    if (deciding.current) {
      return;
    }
    deciding.current = true;
    setBusy(true);
    setFailed(false);
    doc
      .resolve(item.id, choice)
      .catch(() => setFailed(true))
      .finally(() => {
        deciding.current = false;
        setBusy(false);
      });
  };
  const heading = `review-item-${item.id}`;
  return (
    <li
      className="space-y-3 rounded-md border border-danger px-3 py-2"
      aria-labelledby={heading}
    >
      <p id={heading}>
        {t("sync.batch.made", {
          time: formatDateTime(i18n.language, new Date(item.time)),
        })}{" "}
        {about}
      </p>
      <p className="text-fg-muted">
        {t("sync.batch.commands", { count: item.commands.length })}{" "}
        <Types commands={item.commands} />
      </p>
      {item.entities.map((entity) => (
        <EntityView key={entity.id} entity={entity} side={side} />
      ))}
      {item.held.length > 0 && (
        <div className="space-y-1">
          <p>{t("review.held", { count: item.held.length })}</p>
          <ul className="list-disc space-y-1 pl-6 text-fg-muted">
            {item.held.map((held) => (
              <li key={held.id}>
                {t("sync.batch.made", {
                  time: formatDateTime(i18n.language, new Date(held.time)),
                })}{" "}
                <Types commands={held.commands} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-danger">
          {t("review.failed")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {choicesOf(item.kind).map((choice, i) => (
          <Button
            key={choice}
            variant={i === 0 ? "primary" : "secondary"}
            disabled={item.resolving || busy}
            onClick={() => decide(choice)}
          >
            {label(choice)}
          </Button>
        ))}
        {item.entities.length > 0 && (
          <Button
            aria-pressed={side}
            className={pressedClass}
            onClick={() => setSide((s) => !s)}
          >
            {t("review.side_by_side")}
          </Button>
        )}
      </div>
    </li>
  );
}

/** The review queue of the pages of projectId, as the sync panel lists it, or nothing while it is empty. */
export function ReviewQueue({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const doc = useProjectDocument(projectId);
  const items = useReviewItems(doc);
  if (items.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="sync-review" className="space-y-2">
      <h3 id="sync-review" className="font-semibold">
        {t("sync.panel.review_title")}
      </h3>
      <ul className="space-y-2">
        {items.map((item) => (
          <ItemView key={item.id} doc={doc} item={item} />
        ))}
      </ul>
    </section>
  );
}

/**
 * Returns the changes of doc's project that the user discarded from the
 * review queue, read anew as the queue changes, and as the tab is shown or
 * focused again, as another tab's document, which holds the queue, may have
 * discarded or cleared some meanwhile, which this tab's queue does not tell
 * of; or an error where the device could not be read.
 */
function useDropped(
  doc: ProjectDocument,
): { dropped: DroppedBatch[] } | { failed: true } {
  const version = useDocumentState(doc, (s) => s.queueVersion);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") {
        setShown((n) => n + 1);
      }
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, []);
  const [read, setRead] = useState<
    { dropped: DroppedBatch[] } | { failed: true }
  >({ dropped: [] });
  // biome-ignore lint/correctness/useExhaustiveDependencies: version and shown tell that the discarded changes may have changed
  useEffect(() => {
    let current = true;
    doc.droppedBatches().then(
      (dropped) => {
        if (current) {
          setRead({ dropped });
        }
      },
      () => {
        if (current) {
          setRead({ failed: true });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [doc, version, shown]);
  return read;
}

/** The changes of projectId that the user discarded from the review queue, which the device keeps, or nothing while it keeps none. */
export function DiscardedChanges({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation();
  const doc = useProjectDocument(projectId);
  const queryClient = useQueryClient();
  const read = useDropped(doc);
  const [clearFailed, setClearFailed] = useState(false);
  // Whether the user is asked to confirm the clear, which cannot be undone,
  // and whether it is under way.
  const [asking, setAsking] = useState(false);
  const [clearing, setClearing] = useState(false);
  if ("failed" in read) {
    return (
      <section aria-labelledby="sync-discarded" className="space-y-2">
        <h3 id="sync-discarded" className="font-semibold">
          {t("review.discarded.title")}
        </h3>
        <p role="alert" className="text-danger">
          {t("review.discarded.unreadable")}
        </p>
      </section>
    );
  }
  const { dropped } = read;
  if (dropped.length === 0) {
    return null;
  }
  const exportDropped = () => {
    const now = new Date().toISOString();
    const session = queryClient.getQueryData(sessionQuery.queryKey);
    saveJson(
      droppedFileName(now),
      droppedExport(session?.user_id ?? "", projectId, dropped, now),
    );
  };
  const clear = () => {
    setClearFailed(false);
    setClearing(true);
    doc
      .clearDropped()
      .catch(() => setClearFailed(true))
      .finally(() => {
        setClearing(false);
        setAsking(false);
      });
  };
  return (
    <section aria-labelledby="sync-discarded" className="space-y-2">
      <h3 id="sync-discarded" className="font-semibold">
        {t("review.discarded.title")}
      </h3>
      <p>{t("review.discarded.intro", { count: droppedKept })}</p>
      <ul className="space-y-2">
        {dropped.map((batch) => (
          <DroppedItem key={batch.id} batch={batch} language={i18n.language} />
        ))}
      </ul>
      {clearFailed && (
        <p role="alert" className="text-danger">
          {t("review.discarded.clear_failed")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={exportDropped}>{t("review.discarded.export")}</Button>
        <Button onClick={() => setAsking(true)}>
          {t("review.discarded.clear")}
        </Button>
      </div>
      <AlertDialog.Root
        open={asking}
        onOpenChange={(open) => {
          if (!open && !clearing) {
            setAsking(false);
          }
        }}
      >
        <ConfirmFrame
          title={t("review.discarded.confirm_title", {
            count: dropped.length,
          })}
          description={t("review.discarded.confirm_body")}
        >
          <ConfirmButtons
            cancel={t("review.discarded.confirm_cancel")}
            confirm={t("review.discarded.confirm")}
            pending={clearing}
            onConfirm={clear}
          />
        </ConfirmFrame>
      </AlertDialog.Root>
    </section>
  );
}

/** A change that the user discarded from the review queue, as the panel lists it. */
function DroppedItem({
  batch,
  language,
}: {
  batch: DroppedBatch;
  language: string;
}) {
  const { t } = useTranslation();
  const made = formatDateTime(language, new Date(batch.time));
  const at = formatDateTime(language, new Date(batch.dropped_at));
  return (
    <li className="space-y-1 rounded-md border border-border px-3 py-2">
      <p>
        {batch.choice === "theirs"
          ? t("review.discarded.theirs", { made, at })
          : t("review.discarded.discarded", { made, at })}
      </p>
      <p className="text-fg-muted">
        {t("sync.batch.commands", { count: batch.commands.length })}{" "}
        <Types commands={batch.commands as readonly CommandBody[]} />
      </p>
    </li>
  );
}
