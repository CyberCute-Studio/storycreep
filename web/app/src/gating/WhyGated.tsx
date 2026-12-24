// "Why is this gated?" (PRD FR-DEP-05, plan item 133, note N149): a section
// of the inspector of a node, and of a connection, as a choice, which says,
// once its button shows it, what must hold for the flow to come there: each
// condition along a path from the board's entry, in plain language, with
// the node, and the choice or the branch's output, that it is of; which of
// them can never hold, where one of every path cannot, or that no path
// leads there; and what the conditions read, with every site that writes
// it. What works it out is analysis/gating.ts, on the project's document,
// with the page's own changes, so that it follows each of them, and works
// offline on a project that the page holds whole; the page first reads what
// it has not read of the project (readWhole). The engine, which has the
// evaluator with it, is read as the explanation is first shown, rather than
// with the board's page.

import type { Node } from "@storycreep/shared/api";
import type { Node as ExprNode, Value } from "@storycreep/shared/expr/compile";
import { Link as RouterLink } from "@tanstack/react-router";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { type Draft, portOf } from "../analysis/draft";
import type {
  Explanation,
  Gate,
  GateTarget,
  Read,
  Step,
} from "../analysis/gating";
import { refusalOf } from "../auth/refusal";
import type { FollowLink } from "../canvas/Links";
import {
  outputLabel,
  plainText,
  referenceNames,
  titleOf,
} from "../canvas/labels";
import { valueNamer } from "../content/textNames";
import { UsageItem, usageKey } from "../content/usages";
import type { Doc } from "../document/doc";
import { useDocumentState, useProjectDocument } from "../document/react";
import type { ProjectDocument } from "../document/store";
import { projectParts, readWhole, unreadOf } from "../document/whole";
import type { Words } from "../expr/messages";
import { Parts } from "../expr/Names";
import { plainOf } from "../expr/plain";
import type { ScopeSources } from "../expr/scope";
import { analyse, isWhole, useSettledAnalysis } from "../offline/analysis";
import { Button } from "../ui/Button";
import { Alert, textLink } from "../ui/Page";

/** What works an explanation out, read once one is first shown. */
type Engine = typeof import("../analysis/gating");

/** How many of the sites that write a value, of the ways that other paths take, and of the values and nodes that the conditions read, the explanation lists at first. */
export const firstShown = 10;

/** What the section is given. */
export interface WhyGatedProps {
  projectId: string;
  /** What it explains: the section is made anew for another. */
  target: GateTarget;
  /** Told of a click of each of its links to a node (Links.tsx). */
  onFollow: FollowLink;
}

/** The section of the inspector that explains why target is gated, which its button shows and hides. */
export function WhyGated({ projectId, target, onFollow }: WhyGatedProps) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const headingId = useId();
  const regionId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h3 id={headingId} className="text-lg font-semibold">
        {t("gating.title")}
      </h3>
      <p className="text-sm text-fg-muted">
        {target.kind === "node"
          ? t("gating.hint_node")
          : t("gating.hint_connection")}
      </p>
      <Button
        ref={toggle}
        aria-expanded={shown}
        aria-controls={regionId}
        onClick={() => setShown((before) => !before)}
      >
        {shown ? t("gating.hide") : t("gating.show")}
      </Button>
      <div id={regionId} className="space-y-4">
        {shown && (
          <Explained
            projectId={projectId}
            target={target}
            onFollow={onFollow}
            toToggle={() => toggle.current?.focus()}
          />
        )}
      </div>
    </section>
  );
}

/**
 * Why the explanation cannot be worked out: the engine's code could not be
 * read ("engine"); a read of the project failed, with its error, or left the
 * same part of it unread twice, as a component that another session changes
 * again and again as it is read ("read"); or the project as the page shows
 * it holds what none does, as two variables of one key, or a text that is
 * part of the game's state, for as long as a change that the server refused
 * waits for the user's review ("inconsistent"), which no try again changes.
 * An explanation of the project as it was before may show meanwhile.
 */
interface Failure {
  readonly why: "engine" | "read" | "inconsistent";
  readonly error?: unknown;
}

/** How many of the project's boards and components the page has read, of those that it had not. */
interface Progress {
  readonly done: number;
  readonly total: number;
}

const noProgress: Progress = { done: 0, total: 0 };

const inconsistentFailure: Failure = { why: "inconsistent" };

/**
 * What is said of a connection that the document holds, and the project does
 * not, as its node, or the output that it leaves, is in the trash: as one
 * that the page made to a node that another session deleted, which the
 * server refused, for as long as it waits for the user's review. Play mode
 * leaves it out too (play/projection.ts).
 */
const gone = { kind: "none", why: "gone" } as const;

/** An explanation, with the draft that it is of. */
interface Worked {
  readonly draft: Draft;
  readonly explanation: Explanation | typeof gone;
}

/**
 * Returns the explanation of target, worked out again once a change of
 * doc's project has settled (useSettledAnalysis), and the last one
 * meanwhile, as while the page reads a part of the project that it lost, so
 * that what shows it keeps the keyboard's focus; whether the page reads what
 * it has not read of the project, which it does as this is first asked for,
 * and again whenever the document is no longer whole, and how far it is;
 * why it cannot be worked out of the project as it is, if it cannot; and
 * what tries again.
 */
function useExplanation(
  doc: ProjectDocument,
  target: GateTarget,
): {
  worked: Worked | undefined;
  reading: boolean;
  progress: Progress;
  failure: Failure | undefined;
  retry: () => void;
} {
  const { kind, id } = target;
  const [attempt, setAttempt] = useState(0);
  const [engine, setEngine] = useState<Engine>();
  const [unloaded, setUnloaded] = useState<Failure>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: each attempt asks for the engine anew, which a page that has it answers at once.
  useEffect(() => {
    let current = true;
    setUnloaded(undefined);
    import("../analysis/gating").then(
      (module) => {
        if (current) {
          setEngine(module);
        }
      },
      (error: unknown) => {
        if (current) {
          setUnloaded({ why: "engine", error });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  const { analysis, inconsistent } = useSettledAnalysis(doc, true);
  // Nothing is left to read of a project that holds what none does, until a
  // part of it is, as a board that another session made meanwhile.
  const unread = analysis === "unread" && !inconsistent;
  const [progress, setProgress] = useState(noProgress);
  const [unreadable, setUnreadable] = useState<Failure>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: each attempt reads on from what the page has read.
  useEffect(() => {
    if (!unread) {
      setUnreadable(undefined);
      return;
    }
    let current = true;
    setProgress(noProgress);
    setUnreadable(undefined);
    // What a read of the project left unread, as a board that another
    // session made while the last of the others was read, which another read
    // reads. What that leaves unread again is a read that failed, so that
    // the page does not read the same for ever.
    const left = new Set<string>();
    const read = async (): Promise<void> => {
      await readWhole(doc, {
        parts: projectParts,
        current: () => current,
        onProgress: (done, total) => {
          if (current) {
            setProgress({ done, total });
          }
        },
      });
      const { view } = doc.store.getState();
      if (!current || analyse(view, isWhole(doc, view)) !== "unread") {
        return;
      }
      const { parts, components } = unreadOf(doc, view);
      const more = [...parts, ...components].filter((id) => !left.has(id));
      if (more.length === 0) {
        setUnreadable({ why: "read" });
        return;
      }
      for (const id of more) {
        left.add(id);
      }
      await read();
    };
    read().catch((error: unknown) => {
      if (current) {
        setUnreadable({ why: "read", error });
      }
    });
    return () => {
      current = false;
    };
  }, [doc, unread, attempt]);

  const last = useRef<Worked>(undefined);
  const worked = useMemo(() => {
    if (
      engine !== undefined &&
      analysis !== undefined &&
      analysis !== "unread"
    ) {
      const { draft, index } = analysis;
      // The page shows the target since before it analysed the project, so
      // one that the draft does not hold is no part of the project.
      const explanation =
        engine.explainGates(draft, index, { kind, id }) ?? gone;
      last.current = { draft, explanation };
    }
    return last.current;
  }, [engine, analysis, kind, id]);
  const failure =
    unloaded ??
    (inconsistent ? inconsistentFailure : unread ? unreadable : undefined);
  return {
    worked,
    reading: unread && failure === undefined,
    progress,
    failure,
    retry: () => setAttempt((before) => before + 1),
  };
}

/** The explanation of target, once the page has what it is worked out from, and what it reads, or why it cannot, until then. */
function Explained({
  projectId,
  target,
  onFollow,
  toToggle,
}: WhyGatedProps & {
  /** Gives the focus to the button that shows and hides this, which Try again, as it goes, would else leave to the page's content. */
  toToggle: () => void;
}) {
  const { t } = useTranslation();
  const doc = useProjectDocument(projectId);
  const { worked, reading, progress, failure, retry } = useExplanation(
    doc,
    target,
  );
  return (
    <>
      {/* A live region that is there from the first, so that a screen reader
          reads the verdict as it comes in place of the reading. While the
          page reads on, as once it read the project anew, a verdict that
          shows already is said to be of before, but not how far the reading
          is, as each step of it would have the verdict read out again. */}
      <p role="status">
        {worked !== undefined ? (
          <>
            <Verdict target={target} explanation={worked.explanation} />
            {reading && ` ${t("gating.outdated")} ${t("play.reading")}`}
          </>
        ) : failure !== undefined ? null : progress.total === 0 ? (
          t("play.reading")
        ) : (
          t("play.reading_count", { ...progress })
        )}
      </p>
      {failure !== undefined && (
        <div className="space-y-2">
          <Alert
            message={[
              failure.why === "engine"
                ? t("gating.unloaded")
                : failure.why === "inconsistent"
                  ? t("gating.inconsistent")
                  : t("gating.failed"),
              failure.why === "read"
                ? refusalOf(failure.error, t)?.message
                : undefined,
              worked === undefined ? undefined : t("gating.outdated"),
            ]
              .filter((m) => m !== undefined)
              .join(" ")}
          />
          {failure.why !== "inconsistent" && (
            <Button
              onClick={() => {
                retry();
                toToggle();
              }}
            >
              {t("play.try_again")}
            </Button>
          )}
        </div>
      )}
      {worked !== undefined && worked.explanation.kind !== "none" && (
        <Details
          projectId={projectId}
          target={target}
          draft={worked.draft}
          explanation={worked.explanation}
          onFollow={onFollow}
        />
      )}
    </>
  );
}

/** What an explanation comes to, in a sentence. */
function Verdict({
  target,
  explanation,
}: {
  target: GateTarget;
  explanation: Worked["explanation"];
}) {
  const { t } = useTranslation();
  const ofNode = target.kind === "node";
  switch (explanation.kind) {
    case "none":
      return explanation.why === "ending"
        ? t("gating.none_ending")
        : explanation.why === "jumper"
          ? t("gating.none_jumper")
          : explanation.why === "target"
            ? ofNode
              ? t("gating.none_target_node")
              : t("gating.none_target_connection")
            : ofNode
              ? t("gating.none_node")
              : explanation.why === "gone"
                ? t("gating.none_gone")
                : t("gating.none_connection");
    case "blocked":
      return ofNode ? t("gating.blocked_node") : t("gating.blocked_connection");
    case "open": {
      if (explanation.steps.length === 0) {
        return t("gating.open_start", { kind: explanation.start.kind });
      }
      const count = explanation.steps.reduce((n, s) => n + s.gates.length, 0);
      return ofNode
        ? t("gating.open_node", { count })
        : t("gating.open_connection", { count });
    }
  }
}

/** What names what an explanation is of, for the parts of it. */
interface Named {
  readonly projectId: string;
  readonly draft: Draft;
  readonly view: Doc;
  /** What the conditions' names are read from: view, with the host functions that its project declares. */
  readonly names: ScopeSources;
  readonly words: Words;
  /** The ID of the board of what is explained, which nothing on it is said to be on. */
  readonly board: string;
  /** A link to the node of id, with its board's name, of another board. */
  readonly node: (id: string) => ReactNode;
  readonly onFollow: FollowLink;
}

/** The path of an explanation, with its conditions, those that keep the flow from the others, and what they read. */
function Details({
  projectId,
  target,
  draft,
  explanation,
  onFollow,
}: WhyGatedProps & {
  draft: Draft;
  explanation: Exclude<Explanation, { kind: "none" }>;
}) {
  const { t, i18n } = useTranslation();
  const doc = useProjectDocument(projectId);
  // What names the nodes, the boards, and the values is the document as it
  // is now, which a rename changes, as everywhere on the page.
  const view = useDocumentState(doc, (state) => state.view);
  const words = useMemo(
    () => ({ t, locale: i18n.language }),
    [t, i18n.language],
  );
  const names = useMemo(
    () => ({ ...view, functions: view.project?.functions }),
    [view],
  );
  const { start, own, steps, reads } = explanation;
  const others = explanation.kind === "blocked" ? explanation.others : [];
  const nodeId =
    target.kind === "node"
      ? target.id
      : (steps.at(-1)?.from ?? explanation.start.node);
  const board = draft.nodes.get(nodeId)?.board_id ?? start.board;
  const entry = draft.boards.get(board)?.entry_node_id;
  const nodeOf = (id: string): Node | undefined =>
    view.nodes.get(id) ?? draft.nodes.get(id);
  const named: Named = {
    projectId,
    draft,
    view,
    names,
    words,
    board,
    onFollow,
    node: (id) => {
      const node = nodeOf(id);
      return node === undefined ? (
        t("boards.untitled_node")
      ) : (
        <>
          <RouterLink
            to="/projects/$projectId/boards/$boardId"
            params={{ projectId, boardId: node.board_id }}
            search={{ node: id }}
            className={textLink}
            onClick={(e) => onFollow(e, node.board_id, id)}
          >
            {titleOf(node, t)}
          </RouterLink>
          {node.board_id !== board && (
            <>
              {" · "}
              {view.boards.get(node.board_id)?.name ??
                t("boards.unknown_board")}
            </>
          )}
        </>
      );
    },
  };
  const gated = steps.filter((step) => step.gates.length > 0);
  return (
    <>
      {steps.length > 0 && (
        <div className="space-y-1">
          <p className="break-words">
            {t("gating.start", {
              kind: start.kind === "entry" && !own ? "elsewhere" : start.kind,
            })}{" "}
            {named.node(start.node)}
          </p>
          {!own && (
            <p className="text-sm text-fg-muted">
              {t("gating.not_own", {
                entry:
                  entry !== undefined && draft.nodes.has(entry)
                    ? "some"
                    : "none",
              })}
            </p>
          )}
        </div>
      )}
      {gated.length > 0 && (
        <Listed title={t("gating.conditions")} ordered>
          {gated.map((step) => (
            <StepItem key={step.from} step={step} named={named} />
          ))}
        </Listed>
      )}
      {explanation.kind === "open" && gated.length > 0 && (
        <p className="text-sm text-fg-muted">{t("gating.limit")}</p>
      )}
      {others.length > 0 && <Others steps={others} named={named} />}
      {reads.length > 0 && <Reads reads={reads} named={named} />}
      {steps.length > 0 && (
        <WholePath
          nodes={[start.node, ...steps.map((step) => step.to)]}
          named={named}
        />
      )}
    </>
  );
}

/** Every node of the path, in order, whose links are made only once the user unfolds them, as a path may lead by most of a board's nodes, and each change of the project makes them anew. */
function WholePath({
  nodes,
  named,
}: {
  nodes: readonly string[];
  named: Named;
}) {
  const { t } = named.words;
  const [unfolded, setUnfolded] = useState(false);
  return (
    <details
      className="space-y-2"
      onToggle={(e) => setUnfolded(e.currentTarget.open)}
    >
      <summary className="min-h-11 cursor-pointer py-3">
        {t("gating.path", { count: nodes.length })}
      </summary>
      {unfolded && (
        <ol className="list-decimal space-y-1 ps-6">
          {nodes.map((id, i) => (
            // The last of a connection's path may be a node that the path
            // came by before.
            // biome-ignore lint/suspicious/noArrayIndexKey: the path's nodes in their order, which change together.
            <li key={i} className="break-words">
              {named.node(id)}
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/** A part of an explanation, a list under its title, with what follows it. */
function Listed({
  title,
  titleId: givenId,
  ordered = false,
  list,
  after,
  children,
}: {
  title: string;
  /** The ID that the title is to have, of a list whose button it describes (useFirst). */
  titleId?: string;
  ordered?: boolean;
  /** The list, of one that is not ordered, whose items a button shows more of (useFirst). */
  list?: RefObject<HTMLUListElement | null>;
  after?: ReactNode;
  children: ReactNode;
}) {
  const ownId = useId();
  const titleId = givenId ?? ownId;
  return (
    <section aria-labelledby={titleId} className="space-y-1">
      <h4 id={titleId} className="font-medium">
        {title}
      </h4>
      {ordered ? (
        <ol aria-labelledby={titleId} className="list-decimal space-y-3 ps-6">
          {children}
        </ol>
      ) : (
        <ul
          ref={list}
          aria-labelledby={titleId}
          className="list-disc space-y-3 ps-5"
        >
          {children}
        </ul>
      )}
      {after}
    </section>
  );
}

/**
 * Returns the first firstShown of items, for a list to show, and, where
 * there are more, the button that has it show them all, which the elements
 * of describedBy, their IDs, describe, as an explanation may have several
 * buttons of one name. The button goes then, and so gives the focus to the
 * first item that it added, where that takes it, as one that may have no
 * link does, or else to the item's first link.
 */
function useFirst<T>(
  items: readonly T[],
  describedBy: string,
  t: Words["t"],
): {
  shown: readonly T[];
  list: RefObject<HTMLUListElement | null>;
  more: ReactNode;
} {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (all) {
      const added = list.current?.children[firstShown];
      const takes = added?.hasAttribute("tabindex")
        ? added
        : added?.querySelector("a");
      if (takes instanceof HTMLElement) {
        takes.focus();
      }
    }
  }, [all]);
  const shown = all ? items : items.slice(0, firstShown);
  return {
    shown,
    list,
    more: shown.length < items.length && (
      <Button aria-describedby={describedBy} onClick={() => setAll(true)}>
        {t("gating.more", { count: items.length - shown.length })}
      </Button>
    ),
  };
}

/** The ways, but for those of the path, whose conditions keep the flow from every other path. */
function Others({ steps, named }: { steps: readonly Step[]; named: Named }) {
  const { t } = named.words;
  const titleId = useId();
  const { shown, list, more } = useFirst(steps, titleId, t);
  return (
    <Listed
      title={t("gating.others")}
      titleId={titleId}
      list={list}
      after={more}
    >
      {shown.map((step) => (
        <StepItem key={step.connection?.id} step={step} named={named} />
      ))}
    </Listed>
  );
}

/** A way of a path that has conditions: the nodes that it leads from and to, the choice or the branch's output that it is by, and what must hold of each condition. */
function StepItem({ step, named }: { step: Step; named: Named }) {
  const { draft, view } = named;
  const { t } = named.words;
  const c = step.connection;
  // The names that the conditions, and the choice's label, are of are those
  // of the board that they are on.
  const board = draft.nodes.get(step.from)?.board_id ?? named.board;
  const output =
    c === undefined ? undefined : draft.outputs.get(portOf(c) ?? "")?.output;
  const label = plainText(c?.label, referenceNames(view, board)).replace(
    /\s+/g,
    " ",
  );
  return (
    <li className="space-y-1 break-words">
      <p>
        {named.node(step.from)} → {named.node(step.to)}
        {" · "}
        {output !== undefined
          ? t("gating.by_output", { output: outputLabel(output, t) })
          : label === ""
            ? t("gating.by_choice_unlabelled")
            : t("gating.by_choice", { label })}
      </p>
      <ul className="space-y-1">
        {step.gates.map((gate) => (
          <li key={`${gate.owner} ${gate.id}`}>
            <GateText gate={gate} step={step} board={board} named={named} />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** What must hold of a condition for the flow to take step, of a node of board, and why it cannot, where it cannot. */
function GateText({
  gate,
  step,
  board,
  named,
}: {
  gate: Gate;
  step: Step;
  board: string;
  named: Named;
}) {
  const { draft, names, words } = named;
  const { t } = words;
  const plain = (of: Gate) =>
    of.needs === undefined ? null : (
      <Parts parts={plainOf(of.needs, words, names, board)[0] ?? []} />
    );
  const { never } = gate;
  if (never?.kind === "taken") {
    const earlier = draft.connections.find((c) => c.id === gate.id);
    return (
      <p className="text-danger">
        {t("gating.taken")}{" "}
        {earlier !== undefined && named.node(earlier.to_node_id)}
      </p>
    );
  }
  if (never?.kind === "invalid") {
    return gate.source === "" ? (
      <p className="text-danger">{t("gating.no_condition")}</p>
    ) : (
      <>
        <p className="text-danger">{t("gating.not_compiled")}</p>
        <code className="block break-words whitespace-pre-wrap">
          {gate.source}
        </code>
      </>
    );
  }
  return (
    <>
      <p>
        <span className="text-fg-muted">
          {t("gating.needs", { why: gate.holds ? "own" : gate.owner })}
        </span>{" "}
        {plain(gate)}
      </p>
      {never?.kind === "never" && (
        <p className="text-danger">{t("gating.never")}</p>
      )}
      {never?.kind === "exclusive" && (
        <p>
          <span className="text-danger">{t("gating.exclusive")}</span>{" "}
          {plain(step.gates[never.other])}
        </p>
      )}
    </>
  );
}

/** Returns v as its literal, which the plain language of the conditions says as it says theirs. */
function literalOf(v: Value): ExprNode {
  const src = { start: 0, end: 0 };
  switch (v.type) {
    case "bool":
      return { kind: "lit", type: "bool", value: v.bool, src };
    case "int":
      return { kind: "lit", type: "int", value: v.int, src };
    case "float":
      return { kind: "lit", type: "float", value: v.float, src };
  }
  return { kind: "lit", type: "string", value: v.str, src };
}

/** What the conditions read: those of the path first, and then those of the ways that other paths take, in the order that these are listed in. */
function Reads({ reads, named }: { reads: readonly Read[]; named: Named }) {
  const { t } = named.words;
  const titleId = useId();
  const { shown, list, more } = useFirst(reads, titleId, t);
  return (
    <Listed
      title={t("gating.reads")}
      titleId={titleId}
      list={list}
      after={more}
    >
      {shown.map((read) => (
        <ReadItem
          key={
            read.kind === "attribute" ? `${read.id} ${read.attribute}` : read.id
          }
          read={read}
          named={named}
        />
      ))}
    </Listed>
  );
}

/** Returns what the conditions of draft name a value by, its key, or its component's and its attribute's (expr/plain.ts), once the document as it is now no longer holds it, as one that another session deleted while an explanation of before shows. */
function keyOf(read: Exclude<Read, { kind: "node" }>, draft: Draft): string {
  return read.kind === "variable"
    ? (draft.variables.get(read.id)?.key ?? read.id)
    : `${draft.components.get(read.id)?.key}.${draft.attributes.get(read.attribute)?.key}`;
}

/** What the conditions read: a value, with every site that writes it, or what it stays without one; or a node, whose visits they count. It takes the focus from the button that has the list show it (useFirst), as a value that nothing writes has no link. A value has the name that the board of what is explained names it by, so that the list tells any two apart, though a condition of another board, where another variable has the key, may name it otherwise. */
function ReadItem({ read, named }: { read: Read; named: Named }) {
  const { draft, view, names, board, words } = named;
  const { t } = words;
  const nameId = useId();
  if (read.kind === "node") {
    return (
      <li tabIndex={-1} className="break-words">
        {named.node(read.id)}
        <p>{read.reached ? t("gating.visited") : t("gating.unvisited")}</p>
      </li>
    );
  }
  const variable =
    read.kind === "variable"
      ? (view.variables.get(read.id) ?? draft.variables.get(read.id))
      : undefined;
  const elsewhere =
    variable?.board_id !== undefined && variable.board_id !== board
      ? variable.board_id
      : undefined;
  return (
    <li tabIndex={-1} className="space-y-1 break-words">
      <span id={nameId}>
        <code className="rounded bg-surface px-1 font-mono">
          {valueNamer(view, elsewhere ?? board)(
            read.id,
            read.kind === "attribute" ? read.attribute : undefined,
          ) ?? keyOf(read, draft)}
        </code>
        {elsewhere !== undefined && (
          <>
            {" · "}
            {view.boards.get(elsewhere)?.name ?? t("boards.unknown_board")}
          </>
        )}
      </span>
      {read.writes.length > 0 ? (
        <Writes read={read} nameId={nameId} named={named} />
      ) : (
        <p>
          {read.fixed === undefined
            ? t("gating.unwritten")
            : t("gating.unwritten_stays", {
                value: plainOf(literalOf(read.fixed), words, names, board)
                  .flat()
                  .map((part) => part.text)
                  .join(""),
              })}
        </p>
      )}
    </li>
  );
}

/** The sites that write a value, whose name is of the element of nameId. */
function Writes({
  read,
  nameId,
  named,
}: {
  read: Exclude<Read, { kind: "node" }>;
  nameId: string;
  named: Named;
}) {
  const { t } = named.words;
  const titleId = useId();
  const { shown, list, more } = useFirst(
    read.writes,
    `${nameId} ${titleId}`,
    t,
  );
  return (
    <>
      <p id={titleId}>{t("gating.written")}</p>
      <ul
        ref={list}
        aria-labelledby={titleId}
        className="list-disc space-y-1 ps-5"
      >
        {shown.map((usage) => (
          <UsageItem
            key={usageKey(usage)}
            projectId={named.projectId}
            usage={usage}
            componentName={() => undefined}
            onFollow={named.onFollow}
          />
        ))}
      </ul>
      {more}
    </>
  );
}
