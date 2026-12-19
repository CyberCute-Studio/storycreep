// How many sites of a project read each of its variables, and how many write
// it (PRD FR-VAR-05), by which the variables' list sorts them, as the server
// counts them of its draft, or, while it cannot be reached, as the page's own
// analysis of the project's document does (PRD FR-OFF-05). The project's
// document has the counts read again as its operations apply (Follower), as
// they derive from the index of what its content reads and writes, so that
// the list follows an edit, the page's own or another session's: at once,
// and a run of them every five seconds at most, as a read of the counts
// reads every page of them (countsPause).

import type { UsageCount } from "@storycreep/shared/api";
import { queryOptions } from "@tanstack/react-query";
import { allAtOnce, api, everyPage } from "../api";
import { variableUsageCountsKey } from "../dependencies/queries";
import { sentWait, whenSent } from "../document/sent";
import type { ProjectDocument } from "../document/store";
import { type Shown, useAnsweredOrAnalysed } from "../offline/analysis";
import { askAgain, orUnanswered } from "../offline/unanswered";

/** How many sites read a variable, and how many write it. */
export interface Count {
  readonly reads: number;
  readonly writes: number;
}

/** The counts of a project's variables, by their IDs. */
export type Counts = ReadonlyMap<string, Count>;

/**
 * The usage counts of every variable of the project of doc, read once the
 * page's batches have been answered, or after sentWait, so that they are of
 * what the page shows, or unanswered where no answer came to them, which has
 * the page count them itself, and asks again a while after, until the
 * server answers, as the dependency graph is read (graphQuery).
 */
export function variableUsageCountsQuery(doc: ProjectDocument) {
  return queryOptions({
    queryKey: variableUsageCountsKey(doc.projectId),
    queryFn: ({ signal }) =>
      orUnanswered(async (): Promise<UsageCount[]> => {
        await whenSent(doc, signal, sentWait);
        return everyPage(
          async (cursor) =>
            (
              await api.call(
                "listVariableUsageCounts",
                {
                  path: { project_id: doc.projectId },
                  query: { cursor, limit: allAtOnce },
                },
                { signal },
              )
            ).body,
        );
      }, signal),
    refetchInterval: askAgain,
    meta: { showsNotFound: true },
  });
}

/** The counts of each list of the server's that countsOf made them of. */
const countsOfList = new WeakMap<UsageCount[], Counts>();

/**
 * Returns the counts of the server's list, by the variables' IDs: the same
 * counts for the same list, as the query holds it while no read answers
 * anew, so that what is made of them, as the list's order, and the text of
 * Organise's rows, is not made again at each render of the page, as the
 * page's own analysis holds its own (LocalAnalysis.variableUsageCounts).
 */
function countsOf(list: UsageCount[]): Counts {
  let counts = countsOfList.get(list);
  if (counts === undefined) {
    counts = new Map(
      list.map((c) => [c.variable_id, { reads: c.reads, writes: c.writes }]),
    );
    countsOfList.set(list, counts);
  }
  return counts;
}

/**
 * Returns the usage counts of the variables of the project of doc, as the
 * server counts them while the page reaches it, or as the page's own
 * analysis does while it cannot (useAnsweredOrAnalysed), while enabled, as
 * while the list is sorted by them; "reading" while neither is at hand yet,
 * "unread" where the page cannot count them, as offline before the
 * document has read the whole project, and "refused" where the server
 * refused the read, which the list says itself, in their folders' order,
 * rather than give the page's error in place of the list, and of what the
 * user was organising in it.
 */
export function useVariableUsageCounts(
  doc: ProjectDocument,
  enabled: boolean,
): Shown<Counts> {
  return useAnsweredOrAnalysed(
    doc,
    variableUsageCountsQuery(doc),
    (analysis) => analysis.variableUsageCounts(),
    countsOf,
    { enabled, quiet: true },
  );
}

/** Returns how many usages count has in all, as the refusal of a deletion counts them. */
export function totalOf(count: Count | undefined): number {
  return count === undefined ? 0 : count.reads + count.writes;
}
