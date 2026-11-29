// What a project's pages analyse themselves while the server cannot be
// reached (PRD FR-OFF-05, plan item 93, note N100): the validation, the
// dependency view, and a board's badge read the server while it answers, as
// it is the authority of the draft that publishing validates; while the
// browser has no connection, once a read of theirs got no answer, as on a
// network without the internet, or while the project's document holds the
// page's changes, as the server cannot be reached, they run the client-side
// engine (web/app/src/analysis) on the project's document as the page holds
// it, with its own changes, which the device's copy of a pinned project
// gives a page that starts offline, whole. A document that has not read the whole
// project, as one that started from the server and read a board or two,
// cannot be analysed, and the page says that it needs a connection.

import type { MuteItem } from "@storycreep/shared/api";
import {
  type QueryKey,
  type UseQueryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnalysisError, type Draft, readDraft } from "../analysis/draft";
import {
  contributionsOf,
  type EdgeKind,
  type GraphFilter,
  graphOf,
} from "../analysis/graph";
import { type AnalysisReport, reportOf } from "../analysis/report";
import { type Index, indexOf } from "../analysis/uses";
import type { Doc } from "../document/doc";
import { useDocumentState } from "../document/react";
import type { ProjectDocument } from "../document/store";
import { unreadOf } from "../document/whole";
import { onConnection, online, useOnline } from "./online";
import { isUnanswered, type Unanswered } from "./unanswered";

/**
 * When the browser last said that it had no connection, as Date.now()
 * counts, or when the page loaded without one, or 0: what a read of the
 * server held from before is of before the changes made meanwhile, which a
 * page that reads it again once it is back does not show, as a page opened
 * again after the connection came back, whose read the query client kept
 * while no page showed it (useAnsweredOrAnalysed).
 */
let lostAt = typeof window === "undefined" || online() ? 0 : Date.now();
if (typeof window !== "undefined") {
  onConnection((connected) => {
    if (!connected) {
      lostAt = Date.now();
    }
  });
}

/**
 * Reports whether a read of the server answered at updatedAt, as a query's
 * dataUpdatedAt says, was answered since the browser last had no
 * connection (lostAt), which a page shows, rather than before, as of a
 * read that the query client kept while no page showed it.
 */
export function answeredSinceLost(updatedAt: number): boolean {
  return updatedAt >= lostAt;
}

/** The analysis of a view of a project's document, as the server's answers would hold it, each computed once, as it is first asked for. */
export class LocalAnalysis {
  private report?: AnalysisReport;
  private readonly graphs = new Map<string, ReturnType<typeof graphOf>>();
  private readonly contributed = new Map<
    string,
    ReturnType<typeof contributionsOf>
  >();

  constructor(
    readonly draft: Draft,
    readonly index: Index,
    private readonly mutes: ReadonlyMap<string, MuteItem>,
  ) {}

  /** The seq of the draft, the document's. */
  get seq(): number {
    return this.draft.seq;
  }

  /** The validation's report, as GET …/validation answers it but for its messages (reportOf). */
  validation(): AnalysisReport {
    this.report ??= reportOf(this.draft, this.index, this.mutes);
    return this.report;
  }

  /** The graph of the dependencies that filter keeps, as GET …/dependencies answers it (graphOf). */
  graph(filter: GraphFilter = {}): ReturnType<typeof graphOf> {
    const key = [
      filter.kind ?? "",
      filter.board ?? "",
      filter.variable ?? "",
      filter.component ?? "",
      filter.attribute ?? "",
    ].join(" ");
    let graph = this.graphs.get(key);
    if (graph === undefined) {
      graph = graphOf(this.draft, this.index, filter);
      this.graphs.set(key, graph);
    }
    return graph;
  }

  /** The contributions to an edge, whole, as GET …/dependencies/{from}/{to} lists them, or undefined for a board that the draft does not hold (contributionsOf). */
  contributions(
    from: string,
    to: string,
    kind: EdgeKind,
    filter: Omit<GraphFilter, "kind" | "board"> = {},
  ): ReturnType<typeof contributionsOf> {
    const key = [
      from,
      to,
      kind,
      filter.variable ?? "",
      filter.component ?? "",
      filter.attribute ?? "",
    ].join(" ");
    if (!this.contributed.has(key)) {
      this.contributed.set(
        key,
        contributionsOf(this.draft, this.index, from, to, kind, filter),
      );
    }
    return this.contributed.get(key);
  }
}

/** The analyses of the views of the documents, each made once (analyse). */
const analyses = new WeakMap<Doc, LocalAnalysis>();

/**
 * Returns the analysis of view, a view of doc, which held the whole of the
 * project as it was the document's view (whole), every board's content,
 * every component whole, and the mutes of the validation's findings, as a
 * page that started offline from the device's copy does, or "unread" where
 * it did not, or "inconsistent" where view holds what no project does, as
 * two components of one key, for a moment. Whether a view held the whole
 * project is told as it is the document's (isWhole), as a part whose read
 * is under way is in the view already, without its entities.
 */
export function analyse(
  view: Doc,
  whole: boolean,
): LocalAnalysis | "unread" | "inconsistent" {
  if (!whole) {
    return "unread";
  }
  let analysis = analyses.get(view);
  if (analysis !== undefined) {
    return analysis;
  }
  try {
    const draft = readDraft(view);
    analysis = new LocalAnalysis(draft, indexOf(draft), view.mutes);
  } catch (error) {
    if (error instanceof AnalysisError) {
      return error.reason;
    }
    throw error;
  }
  analyses.set(view, analysis);
  return analysis;
}

/** Reports whether view, doc's view as it is now, holds the whole of the project, which doc has read (unreadOf). */
export function isWhole(doc: ProjectDocument, view: Doc): boolean {
  const unread = unreadOf(doc, view);
  return unread.parts.length === 0 && unread.components.length === 0;
}

/**
 * How long, in milliseconds, the document's view is to stay as it is before
 * the page analyses it anew, so that the analysis, which reads the whole of
 * the project, runs once a run of edits has paused, as of the text that the
 * user types, rather than at each of them.
 */
export const settleWait = 300;

/**
 * Returns value, as it has been for wait milliseconds, or as it first was,
 * or at once where atOnce says so of the change from what it returned
 * before.
 */
function useSettled<T>(
  value: T,
  wait: number,
  atOnce: (settled: T, value: T) => boolean,
): T {
  const [settled, setSettled] = useState(value);
  const now = settled !== value && atOnce(settled, value);
  if (now) {
    setSettled(value);
  }
  useEffect(() => {
    if (settled === value) {
      return;
    }
    const timer = setTimeout(() => setSettled(value), wait);
    return () => clearTimeout(timer);
  }, [value, settled, wait]);
  return now ? value : settled;
}

/**
 * Returns the analysis of doc's view, once it has settled, while enabled,
 * as while the page cannot reach the server, or "unread" where doc has not
 * read the whole project, which a page cannot analyse; undefined while it
 * is not enabled. A view that holds the whole project where the one before
 * did not, as the device's copy that the document started from, or one
 * that the page has just begun to analyse, is analysed at once, rather than
 * said to be unread meanwhile; any other, once it has stayed as it is for
 * settle milliseconds. A view that holds what no project does, for a
 * moment, gives the analysis of the view before, which the page made since
 * it was last enabled, if any. The content of a board that the page made,
 * which the server has yet to answer, is held with no read
 * (ProjectDocument.madeUnanswered).
 */
export function useLocalAnalysis(
  doc: ProjectDocument,
  enabled: boolean,
  settle = settleWait,
): LocalAnalysis | "unread" | undefined {
  // The document's view while enabled, which the state's every change
  // renders this again for, as the end of a read, which leaves the view as
  // it was where it read nothing new, and whether it holds the whole
  // project as it is the document's; nothing while not, so that a page that
  // shows the server's answers, as a board's badge on its canvas, neither
  // renders again at each change of the document nor walks the project.
  const state = useDocumentState(doc, (s) => (enabled ? s : undefined));
  const view = state?.view;
  const whole = view !== undefined && isWhole(doc, view);
  const current = useMemo(() => ({ view, whole }), [view, whole]);
  const settled = useSettled(
    current,
    settle,
    (before, now) => !before.whole && now.whole,
  );
  // A board that a batch of the page's creates, which the server has yet
  // to answer, as one made offline, has its content held, with no read,
  // once asked for, as its page does once it is opened.
  useEffect(() => {
    if (view === undefined || whole) {
      return;
    }
    for (const part of unreadOf(doc, view).parts) {
      if (doc.madeUnanswered(part)) {
        void doc.load(part).catch(() => undefined);
      }
    }
  }, [doc, view, whole]);
  // The last analysis that the page made since it was last enabled, rather
  // than one of an earlier time that it could not reach the server, whose
  // project the changes made since have overtaken.
  const last = useRef<LocalAnalysis | undefined>(undefined);
  return useMemo(() => {
    if (!enabled || settled.view === undefined) {
      if (!enabled) {
        last.current = undefined;
      }
      return enabled ? "unread" : undefined;
    }
    const analysis = analyse(settled.view, settled.whole);
    if (analysis === "inconsistent") {
      return last.current ?? "unread";
    }
    if (analysis !== "unread") {
      last.current = analysis;
    }
    return analysis;
  }, [enabled, settled]);
}

/** What a page shows of what it reads of the server or analyses itself (useAnsweredOrAnalysed). */
export type Shown<T> =
  | {
      readonly value: T;
      /** Whether the page analysed the draft itself, rather than read the server's answer. */
      readonly local: boolean;
      /** The page's analysis that value is of, where it is. */
      readonly analysis?: LocalAnalysis;
    }
  | "reading"
  | "unread";

/**
 * Returns what a page shows of query, a read of the server that gives
 * unanswered where no answer came to it (orUnanswered), or, while the page
 * cannot reach the server, of the page's own analysis of doc's view
 * (useLocalAnalysis), which analysed gives, once the view has stayed as it
 * is for settle milliseconds: "reading" while the server's answer is on
 * its way, and "unread" where the page cannot reach the server and doc has
 * not read the whole project. The page cannot reach the server while the
 * browser has no connection, once the read got no answer, and while doc
 * holds the page's changes, as the server cannot be reached
 * (DocumentState.holding), as a change that got no answer, or none for a
 * while, on a network without the internet: what the server answers then
 * is of before them, so the page reads it no more until doc has sent them.
 * The page takes the server's answer of the moment that it reached the
 * server again alone, rather than the one before it lost it, which the
 * changes made meanwhile have overtaken: the query forgets what it held
 * once the page cannot reach the server, a read that the query client kept
 * from before the browser last had no connection is not shown, as of a
 * page opened again once the connection is back, and a page that showed
 * its own analysis goes on showing it, rather than "reading", until that
 * answer comes, or a refusal. A page that has shown none, as one that opens
 * online, analyses nothing while it reads, as the server answers it soon.
 * A refusal of the server's is thrown, as a suspended query's would be,
 * unless quiet says that the page shows nothing of it, as a board's badge,
 * which then reads as "reading".
 */
export function useAnsweredOrAnalysed<T, D, K extends QueryKey>(
  doc: ProjectDocument,
  query: UseQueryOptions<D | Unanswered, Error, D | Unanswered, K>,
  analysed: (analysis: LocalAnalysis) => T | undefined,
  answered: (data: D) => T,
  {
    quiet = false,
    settle = settleWait,
  }: { quiet?: boolean; settle?: number } = {},
): Shown<T> {
  const connected = useOnline();
  const holding = useDocumentState(doc, (s) => s.holding);
  const reachable = connected && !holding;
  const client = useQueryClient();
  const server = useQuery({ ...query, enabled: reachable });
  const key = JSON.stringify(query.queryKey);
  useEffect(() => {
    if (!reachable) {
      void client.resetQueries({ queryKey: JSON.parse(key), exact: true });
    }
  }, [reachable, client, key]);
  // What the query holds of after the browser last had no connection.
  const data =
    reachable && answeredSinceLost(server.dataUpdatedAt)
      ? server.data
      : undefined;
  const error =
    reachable && answeredSinceLost(server.errorUpdatedAt) ? server.error : null;
  const answer = data === undefined || isUnanswered(data) ? undefined : data;
  // Whether the page showed its own analysis last, which it goes on showing
  // while the server's answer is on its way, but not once the server has
  // refused the read.
  const [wasLocal, setWasLocal] = useState(false);
  const analysis = useLocalAnalysis(
    doc,
    answer === undefined &&
      (!reachable || isUnanswered(data) || (wasLocal && error === null)),
    settle,
  );
  let shown: Exclude<Shown<T>, string> | undefined;
  if (answer !== undefined) {
    shown = { value: answered(answer as D), local: false };
  } else if (analysis instanceof LocalAnalysis) {
    const value = analysed(analysis);
    if (value !== undefined) {
      shown = { value, local: true, analysis };
    }
  }
  const has = shown !== undefined;
  const local = shown?.local === true;
  useEffect(() => {
    if (has) {
      setWasLocal(local);
    }
  }, [has, local]);
  if (shown !== undefined) {
    return shown;
  }
  if (reachable && data === undefined) {
    if (error !== null && !quiet) {
      throw error;
    }
    return "reading";
  }
  return "unread";
}
