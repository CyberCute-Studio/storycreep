// What a project's pages analyse themselves while the server cannot be
// reached (PRD FR-OFF-05, plan items 93 and 93a, notes N100 and N131): the
// validation, the dependency view, a board's badge, and the lists of where a
// variable or a component is used read the server while it answers, as
// it is the authority of the draft that publishing validates; while the
// browser has no connection, once a read of theirs got no answer, as on a
// network without the internet, or while the project's document holds the
// page's changes, as the server cannot be reached, they run the client-side
// engine (web/app/src/analysis) on the project's document as the page holds
// it, with its own changes, which the device's copy of a pinned project
// gives a page that starts offline, whole. A document that has not read the
// whole project, as one that started from the server and read a board or
// two, cannot be analysed, and the page says that it needs a connection.
// The explanation of what a node or a choice is gated by, which the server
// has none of, runs the engine online too, once it has read what the
// document has not of the project (gating/WhyGated.tsx, FR-DEP-05).

import {
  type MuteItem,
  NetworkError,
  type PageUsage,
  type Usage,
} from "@storycreep/shared/api";
import {
  type FetchQueryOptions,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  type UseInfiniteQueryResult,
  type UseQueryOptions,
  useInfiniteQuery,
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
import {
  type Access,
  type ComponentUse,
  componentUsages,
  type Index,
  indexOf,
  type UsageCount,
  variableUsageCounts,
  variableUsages,
} from "../analysis/uses";
import type { UsageQuery } from "../content/usages";
import type { Doc } from "../document/doc";
import { useDocumentState } from "../document/react";
import type { ProjectDocument } from "../document/store";
import { unreadOf } from "../document/whole";
import { useOnline } from "./online";
import {
  answeredSinceLost,
  askAgainWait,
  isUnanswered,
  lost,
  type Unanswered,
} from "./unanswered";

/** The analysis of a view of a project's document, as the server's answers would hold it, each computed once, as it is first asked for. */
export class LocalAnalysis {
  private report?: AnalysisReport;
  private readonly graphs = new Map<string, ReturnType<typeof graphOf>>();
  private readonly contributed = new Map<
    string,
    ReturnType<typeof contributionsOf>
  >();
  private readonly used = new Map<string, Usage[] | undefined>();
  private counts?: ReadonlyMap<string, UsageCount>;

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

  /** The sites that read the variable, or write it, as access says, whole, as GET …/variables/{id}/usages lists them, or undefined for a variable that the draft does not hold (variableUsages). */
  variableUsages(variable: string, access: Access): Usage[] | undefined {
    const key = `variable ${variable} ${access}`;
    if (!this.used.has(key)) {
      this.used.set(
        key,
        variableUsages(this.draft, this.index, variable, access),
      );
    }
    return this.used.get(key);
  }

  /** How many sites read each variable of the draft, and how many write it, as GET …/variables/usage-counts counts them (variableUsageCounts). */
  variableUsageCounts(): ReadonlyMap<string, UsageCount> {
    this.counts ??= variableUsageCounts(this.draft, this.index);
    return this.counts;
  }

  /** The sites that use the component as use says, whole, as GET …/components/{id}/usages lists them, or undefined for a component that the draft does not hold (componentUsages). */
  componentUsages(component: string, use: ComponentUse): Usage[] | undefined {
    const key = `component ${component} ${use}`;
    if (!this.used.has(key)) {
      this.used.set(
        key,
        componentUsages(this.draft, this.index, component, use),
      );
    }
    return this.used.get(key);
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
 * two components of one key, for a moment, or while a change that the
 * server refused waits for the user's review. Whether a view held the whole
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

/** What a page has of its own analysis of a document's view (useSettledAnalysis). */
export interface SettledAnalysis {
  /** The analysis, as useLocalAnalysis returns it. */
  readonly analysis: LocalAnalysis | "unread" | undefined;
  /** Whether the view that settled last, whole, holds what no project does, so that the analysis is of a view before it, or "unread" for none, though nothing is left to read. */
  readonly inconsistent: boolean;
}

/** Returns the analysis that useSettledAnalysis does, for a page that shows the one before of a view that holds what no project does, without saying so. */
export function useLocalAnalysis(
  doc: ProjectDocument,
  enabled: boolean,
  settle = settleWait,
): LocalAnalysis | "unread" | undefined {
  return useSettledAnalysis(doc, enabled, settle).analysis;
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
 * moment, or for as long as a change that the server refused waits for the
 * user's review, gives the analysis of the view before, which the page made
 * since it was last enabled, if any, and is said to be inconsistent. The
 * content of a board that the page made, which the server has yet to
 * answer, is held with no read (ProjectDocument.madeUnanswered).
 */
export function useSettledAnalysis(
  doc: ProjectDocument,
  enabled: boolean,
  settle = settleWait,
): SettledAnalysis {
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
  // Nothing settles while not enabled, so that a page enabled again within
  // settle milliseconds analyses the view of then, rather than the one that
  // settled before.
  const settled = useSettled(
    current,
    settle,
    (before, now) => now.view === undefined || (!before.whole && now.whole),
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
      return { analysis: enabled ? "unread" : undefined, inconsistent: false };
    }
    const analysis = analyse(settled.view, settled.whole);
    if (analysis === "inconsistent") {
      return { analysis: last.current ?? "unread", inconsistent: true };
    }
    if (analysis !== "unread") {
      last.current = analysis;
    }
    return { analysis, inconsistent: false };
  }, [enabled, settled]);
}

/**
 * Returns what client holds of query, a read that gives unanswered where no
 * answer came to it (orUnanswered), as ensureQueryData does, or what the
 * server answers a read of it anew where the latest was refused and the
 * query holds no answer read since the page last could not reach the
 * server (answeredSinceLost), as after a read that got no answer, or one
 * that the query client kept from before the connection went: the page
 * throws that refusal as it renders (useAnsweredOrAnalysed), before its
 * query would ask again, which the error page's Try again, and the page
 * opened again, would otherwise throw again without asking the server.
 */
export function ensureAsked<D, K extends QueryKey>(
  client: QueryClient,
  query: FetchQueryOptions<D | Unanswered, Error, D | Unanswered, K>,
): Promise<D | Unanswered> {
  const state = client.getQueryState<D | Unanswered>(query.queryKey);
  return state?.status === "error" &&
    (isUnanswered(state.data) || !answeredSinceLost(state.dataUpdatedAt))
    ? client.fetchQuery(query)
    : client.ensureQueryData(query);
}

/**
 * What a page shows of what it reads of the server or analyses itself
 * (useAnsweredOrAnalysed): the value, "reading" or "unread" where it shows
 * none, or "refused" where the server refused the read and the page says so
 * itself (quiet).
 */
export type Shown<T> =
  | {
      readonly value: T;
      /** Whether the page analysed the draft itself, rather than read the server's answer. */
      readonly local: boolean;
      /** The page's analysis that value is of, where it is. */
      readonly analysis?: LocalAnalysis;
    }
  | "reading"
  | "unread"
  | "refused";

/**
 * Returns what a page shows of query, a read of the server that gives
 * unanswered where no answer came to it (orUnanswered), or of the page's
 * own analysis of doc's view (useLocalAnalysis), which analysed gives, once
 * the view has stayed as it is for settle milliseconds. The page reaches
 * the server while the browser has a connection and doc does not hold the
 * page's changes as the server cannot be reached (DocumentState.holding),
 * as a change that got no answer, or none for a while, on a network
 * without the internet, whose answers would be of before them; it reads
 * the server only then, and the query forgets what it held once the page
 * cannot reach it. The page shows the server's answer where it reaches the
 * server and the query holds one that it read since the page last could not
 * reach the server (answeredSinceLost), rather than one of before, which
 * the changes made meanwhile have overtaken, as of a page opened again once
 * the server answers again; and an answer that it holds still once a read
 * after it is refused, as a suspended query does. Where it holds no answer
 * of since, it throws the refusal of the latest read since, as a suspended
 * query would, unless quiet says that the page shows it itself, as a board's
 * badge, which shows nothing then, or the variables' list, which says that it
 * could not sort them by their counts, and is not taken away with what the
 * user was editing in it: it gives "refused" then. Otherwise, where it cannot
 * reach the server, where the latest read got no answer, or where it showed
 * its own analysis last, as while the server's answer is on its way once
 * it is reached again, it shows its analysis, which a page that has shown
 * none, as one that opens online, does not make while it reads, as the
 * server answers it soon. Where it shows nothing, it gives "reading" while
 * the server's answer is on its way, and "unread" else, as where doc has not
 * read the whole project. While enabled says otherwise, as while a list is
 * not sorted by what it reads, it neither reads the server nor analyses the
 * draft, and gives "unread", though the query forgets what it held all the
 * same once the page cannot reach the server, so that it does not show an
 * answer of before as the server's once it is enabled again.
 */
export function useAnsweredOrAnalysed<T, D, K extends QueryKey>(
  doc: ProjectDocument,
  query: UseQueryOptions<D | Unanswered, Error, D | Unanswered, K>,
  analysed: (analysis: LocalAnalysis) => T | undefined,
  answered: (data: D) => T,
  {
    quiet = false,
    settle = settleWait,
    enabled = true,
  }: { quiet?: boolean; settle?: number; enabled?: boolean } = {},
): Shown<T> {
  const connected = useOnline();
  const holding = useDocumentState(doc, (s) => s.holding);
  const unreachable = !connected || holding;
  const reachable = enabled && !unreachable;
  const client = useQueryClient();
  const server = useQuery({ ...query, enabled: reachable });
  const key = JSON.stringify(query.queryKey);
  useEffect(() => {
    if (unreachable) {
      lost();
      void client.resetQueries({ queryKey: JSON.parse(key), exact: true });
    }
  }, [unreachable, client, key]);
  // What the query holds of since the page last could not reach the
  // server: its data, the server's answer or unanswered, and, where it
  // holds no answer, the refusal of its latest read, which TanStack Query
  // forgets once a read after it is answered.
  const data =
    reachable && answeredSinceLost(server.dataUpdatedAt)
      ? server.data
      : undefined;
  const answer =
    data === undefined || isUnanswered(data) ? undefined : (data as D);
  const refusal =
    answer === undefined &&
    reachable &&
    answeredSinceLost(server.errorUpdatedAt)
      ? server.error
      : null;
  // Whether the page showed its own analysis last, which it goes on showing
  // while the server's answer is on its way.
  const [wasLocal, setWasLocal] = useState(false);
  const analysis = useLocalAnalysis(
    doc,
    enabled &&
      answer === undefined &&
      refusal === null &&
      (!reachable || isUnanswered(data) || wasLocal),
    settle,
  );
  let shown: Exclude<Shown<T>, string> | undefined;
  if (answer !== undefined) {
    shown = { value: answered(answer), local: false };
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
  if (!enabled) {
    return "unread";
  }
  if (shown !== undefined) {
    return shown;
  }
  if (refusal !== null) {
    if (quiet) {
      return "refused";
    }
    throw refusal;
  }
  return reachable && data === undefined ? "reading" : "unread";
}

/** What a list of usages shows (useUsagesOrAnalysed): the server's pages, read since the page last could not reach the server; the page's own analysis's usages, whole, or none of what the draft does not hold; or why neither. */
export type ShownUsages =
  | {
      readonly local: false;
      /** The server's list, a page at a time. */
      readonly list: UseInfiniteQueryResult<InfiniteData<PageUsage>, unknown>;
      /** The usages of its pages read since the page last could not reach the server, or undefined while none is, or while the list's latest read got no answer. */
      readonly items: Usage[] | undefined;
    }
  | {
      readonly local: true;
      /** The usages of the analysis, or undefined for a thing that the draft does not hold, whose usages the server answers with 404. */
      readonly items: Usage[] | undefined;
    }
  | "unread";

/**
 * Returns what a list of usages shows of query, the server's list a page
 * at a time, while enabled, as while it is shown (PRD FR-OFF-05, plan note
 * N131): the server's pages while the page reaches it, of those read since
 * it last could not (answeredSinceLost), each read once the page's batches
 * have been answered, as query reads them (variableUsagesQuery), whose
 * reading, or refusal, the list shows itself, and which it reads again
 * where it holds them of before, as once another read of the page's got no
 * answer; and, while the page cannot reach the server (useServerReachable's
 * rule: the browser has no connection, or the project's document holds the
 * page's changes), once a read of the list got no answer (NetworkError), as
 * on a network without the internet, or, once the list showed its own,
 * until it has the server's pages of since or its refusal to show, as while
 * the server's answer is on its way, or while the pages that it holds are of
 * before as the device's clock, gone back since, tells it, the usages of the
 * page's own analysis of doc's view
 * (useLocalAnalysis), which analysed gives, all at once, or "unread" where
 * doc has not read the whole project. A list whose read got no answer asks
 * the server again every askAgainWait milliseconds while the page is in
 * view, as the validation does, and records nothing of it (lost), and the
 * server's list is forgotten while the page cannot reach it, as the
 * validation's report is, so that the one shown once it is back is of after
 * it.
 */
export function useUsagesOrAnalysed(
  doc: ProjectDocument,
  query: UsageQuery,
  analysed: (analysis: LocalAnalysis) => Usage[] | undefined,
  enabled = true,
): ShownUsages {
  const connected = useOnline();
  const holding = useDocumentState(doc, (s) => s.holding);
  const reachable = connected && !holding;
  const client = useQueryClient();
  const list = useInfiniteQuery({
    ...query,
    enabled: enabled && reachable,
    // Asked again while the latest read got no answer, and while what the
    // list holds is of before the page last could not reach the server
    // still once read again (readAgain), as where the device's clock went
    // back since, so that its answers, whose time is the clock's, are not
    // read again at once as each comes.
    refetchInterval: (q) =>
      q.state.error instanceof NetworkError ||
      (q.state.status === "success" &&
        !answeredSinceLost(q.state.dataUpdatedAt))
        ? askAgainWait
        : false,
  });
  const key = JSON.stringify(query.queryKey);
  // Whether the list's latest read got no answer, after its tries, which
  // the query holds until a read after it is answered: the page cannot
  // reach the server, whatever it has recorded since (lostAt). The list
  // records nothing of it (lost), so that what the page's other reads
  // hold, as a board's badge's answer, stays shown: nothing that they hold
  // is of before a change of the page's, which the document would hold as
  // it got no answer either, and which every list shown records then.
  const unanswered = reachable && list.error instanceof NetworkError;
  useEffect(() => {
    if (enabled && !reachable) {
      lost();
      void client.resetQueries({ queryKey: JSON.parse(key), exact: true });
    }
  }, [enabled, reachable, client, key]);
  const since =
    list.data !== undefined && answeredSinceLost(list.dataUpdatedAt);
  const items =
    reachable && !unanswered && since
      ? list.data.pages.flatMap((p) => p.items)
      : undefined;
  // Pages read before the page last could not reach the server, as once
  // another read of the page's got no answer, which nothing reads again of
  // its own accord while the list holds them, are read again as the list
  // renders, rather than said to be under way until something does: once
  // as they become so, with the read under way where one is, as the list's
  // own as it is shown, and then as the query asks again (refetchInterval),
  // rather than again as each read ends.
  const readAgain =
    enabled && reachable && list.data !== undefined && !since && !list.isError;
  useEffect(() => {
    if (readAgain) {
      void client.refetchQueries(
        { queryKey: JSON.parse(key), exact: true },
        { cancelRefetch: false },
      );
    }
  }, [readAgain, client, key]);
  // Whether the list showed what it shows of its own last, the analysis's
  // usages or that it needs a connection, rather than the server's pages or
  // its refusal, which it goes on showing until it has either to show: while
  // the server's answer is on its way, as while it asks again after a read
  // that got no answer, whose refusal the query forgets as it asks, and
  // while the pages that it holds are of before as the device's clock tells
  // it, gone back since, until they are read again.
  const [wasOwn, setWasOwn] = useState(false);
  const local =
    enabled &&
    items === undefined &&
    (!reachable || unanswered || (wasOwn && !list.isError));
  const analysis = useLocalAnalysis(doc, local);
  const shown: ShownUsages =
    !local || analysis === undefined
      ? { local: false, list, items }
      : analysis instanceof LocalAnalysis
        ? { local: true, items: analysed(analysis) }
        : "unread";
  // What the list shows of the server's once it has it: its pages, or its
  // refusal, which ends what it showed of its own.
  const showsServer =
    enabled && !local && (items !== undefined || list.isError);
  useEffect(() => {
    if (local || showsServer) {
      setWasOwn(local);
    }
  }, [local, showsServer]);
  return shown;
}
