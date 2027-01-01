// Where a project's content uses a variable or a component (PRD FR-DEP-01,
// FR-COMP-04): each site with its board and its node, in lists that the
// server answers a page at a time, one list for each use, as the reads and
// the writes of a variable, which a panel opens on demand, and which a
// refusal of a deletion lists too, the first hundred of them (FR-VAR-04).
// A site of a node, or of a connection or an output of one, is a link that
// opens the node on its board's canvas, selected and shown whole (plan item
// 61), and a component's description one that opens the component's panel.
// While the page cannot reach the server, a list is the page's own analysis
// of the project's document (offline/analysis.ts, PRD FR-OFF-05, plan item
// 93a), whole, rather than the server's pages.

import type { PageUsage, Usage } from "@storycreep/shared/api";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { api, pagedQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import type { FollowLink } from "../canvas/Links";
import { useDocumentState, useProjectDocument } from "../document/react";
import { whenSent } from "../document/sent";
import type { ProjectDocument } from "../document/store";
import { type LocalAnalysis, useUsagesOrAnalysed } from "../offline/analysis";
import { ReadingNote } from "../offline/OfflinePages";
import { Button, MoreButton } from "../ui/Button";
import { Alert, textLink } from "../ui/Page";
import { nodeTitleText } from "./textNames";

/** How a site uses a variable or a component, as its usage lists say. */
export type Use = "read" | "write" | "speaker" | "mention";

/**
 * Returns the key of a usage among a list's: its site, with what it is of,
 * and the attribute that it reads or writes, of a site that reads or writes
 * several of a component's, which the list holds once for each.
 */
export function usageKey(usage: Usage): string {
  return [
    usage.site,
    usage.connection_id ??
      usage.branch_output_id ??
      usage.node_id ??
      usage.component_id ??
      usage.quest_id,
    usage.attribute_id,
  ].join(":");
}

/** A usage as a refusal of a deletion lists it, with how the site uses what it deletes. */
export type FoundUsage = Usage & { use: Use };

/**
 * The reads or the writes of a variable of the project of doc, a page at a
 * time, of limit's items, where it says, as the first few that the
 * expression editor's offer tells of, rather than the list's hundred, each
 * read once the page's batches have been answered, however long they take,
 * as a node's referrers are, so that it finds what the page shows, as the
 * changes that the device's queue sends once the page reaches the server
 * again, rather than what the server answers of before them: nothing reads
 * a list again as they apply, as the project's document has the dependency
 * graph read again (Follower), whose read waits for sentWait at most. A
 * page that can no longer reach the server meanwhile resets the list
 * (useUsagesOrAnalysed), which ends the wait.
 */
export function variableUsagesQuery(
  doc: ProjectDocument,
  variableId: string,
  access: "read" | "write",
  limit?: number,
) {
  return pagedQuery(
    [
      "projects",
      doc.projectId,
      "variables",
      variableId,
      "usages",
      access,
      ...(limit === undefined ? [] : [`limit ${limit}`]),
    ],
    async (query, signal): Promise<PageUsage> => {
      await whenSent(doc, signal);
      return (
        await api.call(
          "listVariableUsages",
          {
            path: { project_id: doc.projectId, variable_id: variableId },
            query: { ...query, access },
          },
          { signal },
        )
      ).body;
    },
    {
      meta: { showsRefusals: true, showsUnanswered: true },
      ...(limit === undefined ? {} : { limit }),
    },
  );
}

/** A list of usages a page at a time, of the server's. */
export type UsageQuery = ReturnType<typeof variableUsagesQuery>;

/**
 * Where a list of usages is read from: the server's list, a page at a
 * time, and, while the page cannot reach the server, the page's own
 * analysis of the project's document, which lists them all at once, or none
 * of what the draft does not hold (useUsagesOrAnalysed).
 */
export interface UsageSource {
  query: UsageQuery;
  analysed: (analysis: LocalAnalysis) => Usage[] | undefined;
}

/** The reads or the writes of a variable of the project of doc, of the server's, a page at a time, of limit's items, where it says, or of the page's own analysis (UsageSource). */
export function variableUsagesSource(
  doc: ProjectDocument,
  variableId: string,
  access: "read" | "write",
  limit?: number,
): UsageSource {
  return {
    query: variableUsagesQuery(doc, variableId, access, limit),
    analysed: (analysis) => analysis.variableUsages(variableId, access),
  };
}

/** The usages of a component of the project of doc of one use, of the server's, a page at a time, or of the page's own analysis (UsageSource). */
export function componentUsagesSource(
  doc: ProjectDocument,
  componentId: string,
  use: Use,
): UsageSource {
  return {
    query: componentUsagesQuery(doc, componentId, use),
    analysed: (analysis) => analysis.componentUsages(componentId, use),
  };
}

/** The usages of a component of the project of doc of one use, a page at a time, each read once the page's batches have been answered, however long they take, as a variable's are (variableUsagesQuery). */
export function componentUsagesQuery(
  doc: ProjectDocument,
  componentId: string,
  use: Use,
) {
  return pagedQuery(
    ["projects", doc.projectId, "components", componentId, "usages", use],
    async (query, signal): Promise<PageUsage> => {
      await whenSent(doc, signal);
      return (
        await api.call(
          "listComponentUsages",
          {
            path: { project_id: doc.projectId, component_id: componentId },
            query: { ...query, use },
          },
          { signal },
        )
      ).body;
    },
    { meta: { showsRefusals: true, showsUnanswered: true } },
  );
}

/**
 * Returns the names of the project's variables of ids, by their keys, or of
 * its components, by their names, as the project's document has them, by
 * which a list names what it lists. On a page that has not read the part,
 * as the variables' page has not read the components, the document reads
 * it once ids holds any, so that each is named by its own name rather than
 * as a variable's or a component's; a read that failed, which the document
 * records, leaves it named so. The list follows the names of ids alone,
 * rather than every change of the part.
 */
export function useNamesOf(
  projectId: string,
  part: "variables" | "components",
  ids: readonly string[],
): (id: string) => string | undefined {
  const doc = useProjectDocument(projectId);
  const names = useDocumentState(
    doc,
    useShallow((state) =>
      ids.map((id) =>
        part === "variables"
          ? state.view.variables.get(id)?.key
          : state.view.components.get(id)?.name,
      ),
    ),
  );
  const reads = ids.length > 0;
  useEffect(() => {
    if (reads && !doc.holds(part)) {
      void doc.load(part).catch(() => undefined);
    }
  }, [doc, part, reads]);
  const byId = new Map(ids.map((id, i) => [id, names[i]]));
  return (id) => byId.get(id);
}

/**
 * Returns the names of the project's components by their IDs, as the
 * project's document has them, by which a list of usages names the
 * components' descriptions that it lists (useNamesOf).
 */
export function useComponentNames(
  projectId: string,
  usages: readonly Usage[],
): (id: string) => string | undefined {
  return useNamesOf(projectId, "components", [
    ...new Set(usages.flatMap((usage) => usage.component_id ?? [])),
  ]);
}

/** Returns the title of the node of usage's site, or what an untitled one is called (nodeTitleText). */
function nodeTitleOf(t: TFunction, usage: Usage): string {
  return nodeTitleText(t, usage.node_title ?? "");
}

/** Returns the name of the board of usage's site, or what one that the list does not name is called. */
export function boardNameOf(t: TFunction, usage: Usage): string {
  return usage.board_name ?? t("boards.unknown_board");
}

/** Returns what a site of usage is, of its node, or, of a component's description, of the component, by its name, where component gives it, or, of a quest's, that it is one. */
export function siteText(
  t: TFunction,
  usage: Usage,
  component: string | undefined,
): string {
  switch (usage.site) {
    case "component_description":
      return t("usage.component_description", {
        component: component ?? t("usage.a_component"),
      });
    case "quest_description":
      return t("usage.quest_description");
    default:
      return t("usage.site", { site: usage.site, node: nodeTitleOf(t, usage) });
  }
}

/**
 * A site that uses a variable or a component: what it is, of its node, a
 * link that opens the node on its board's canvas, and the board that it is
 * on, or, of a component's description, the component, by its name, whose
 * panel it links to. A quest's description has no page to link to yet.
 */
export function UsageItem({
  projectId,
  usage,
  use,
  componentName,
  onFollow,
}: {
  projectId: string;
  usage: Usage;
  /** How it uses what it is listed for, as a refusal of a deletion says. */
  use?: Use;
  /** The names of the project's components, which a component's description is named by (useComponentNames). */
  componentName: (id: string) => string | undefined;
  /** Told of a click of the link to the site's node, where the list is on a board's canvas, whose address the link may name already. */
  onFollow?: FollowLink;
}) {
  const { t } = useTranslation();
  const { board_id: boardId, node_id: nodeId } = usage;
  const site = siteText(
    t,
    usage,
    usage.component_id === undefined
      ? undefined
      : componentName(usage.component_id),
  );
  return (
    <li className="break-words">
      {use !== undefined && (
        <span className="text-fg-muted">{t("usage.use", { use })} · </span>
      )}
      {boardId !== undefined && nodeId !== undefined ? (
        <>
          <Link
            to="/projects/$projectId/boards/$boardId"
            params={{ projectId, boardId }}
            search={{ node: nodeId }}
            className={textLink}
            onClick={(e) => onFollow?.(e, boardId, nodeId)}
          >
            {site}
          </Link>
          {" · "}
          {boardNameOf(t, usage)}
        </>
      ) : (
        site
      )}
      {usage.component_id !== undefined && (
        <>
          {" · "}
          <Link
            to="/projects/$projectId/components"
            params={{ projectId }}
            search={{ component: usage.component_id }}
            className={textLink}
          >
            {t("usage.open_component")}
          </Link>
        </>
      )}
    </li>
  );
}

/**
 * One list of a thing's usages, read a page at a time once it is shown, as
 * a panel's and the expression editor's names show them: those of its
 * pages that only keeps, where it says, as an attribute's of its
 * component's, of which the list says that it has none only once it has
 * read its last page, and, until then, that none of those read so far is
 * one, which its button reads on from. While the page cannot reach the
 * server, it lists those of the page's own analysis, all at once, or says
 * that it needs a connection where the page has not read the whole project
 * (useUsagesOrAnalysed).
 */
function UsageList({
  projectId,
  title,
  empty,
  source,
  only,
}: Omit<UsageListOf, "key"> & { projectId: string }) {
  const { t } = useTranslation();
  const doc = useProjectDocument(projectId);
  const shown = useUsagesOrAnalysed(doc, source.query, source.analysed);
  // The server's list, while the list shows it rather than the analysis.
  const server = typeof shown === "string" || shown.local ? undefined : shown;
  const read = typeof shown === "string" ? [] : (shown.items ?? []);
  const items = only === undefined ? read : read.filter(only);
  const componentName = useComponentNames(projectId, items);
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="space-y-1">
      <h4 id={titleId} className="font-medium">
        {title}
      </h4>
      {shown === "unread" ? (
        <p className="text-fg-muted">{t("offline.analysis.unread_short")}</p>
      ) : server?.list.isError === true ? (
        <Alert message={refusalOf(server.list.error, t)?.message} />
      ) : server !== undefined && server.items === undefined ? (
        <ReadingNote reading={t("usage.loading")} />
      ) : items.length === 0 ? (
        // A list that keeps some of what it reads, as an attribute's, may
        // have none of them among the pages read yet, which its button
        // reads on from.
        <p className="text-fg-muted">
          {server?.list.hasNextPage === true ? t("usage.none_yet") : empty}
        </p>
      ) : (
        <ul className="list-disc space-y-1 ps-5" aria-labelledby={titleId}>
          {items.map((usage) => (
            <UsageItem
              key={usageKey(usage)}
              projectId={projectId}
              usage={usage}
              componentName={componentName}
            />
          ))}
        </ul>
      )}
      {/* Of the pages that the list shows alone, rather than of those that
      it holds of before the page last could not reach the server, which it
      reads again, and whose next page would have them shown as current. */}
      {server?.items !== undefined && (
        <MoreButton list={server.list}>{t("usage.more")}</MoreButton>
      )}
    </section>
  );
}

/** A list of a thing's usages that Usages shows. */
export interface UsageListOf {
  key: string;
  title: string;
  empty: string;
  source: UsageSource;
  /** Which of the usages that the query reads the list shows, where it shows some, as an attribute's of its component's. */
  only?: (usage: Usage) => boolean;
}

/**
 * The region of a thing's usages that a button shows and hides, as its
 * aria-controls names it (id): each of lists while shown says, read as
 * they are shown, and again each time that they are shown anew, as Usages
 * and the expression editor's names show them.
 */
export function UsageLists({
  projectId,
  id,
  shown,
  lists,
  className = "",
}: {
  projectId: string;
  id: string;
  shown: boolean;
  lists: UsageListOf[];
  className?: string;
}) {
  return (
    <div id={id} className={`space-y-3 ${className}`}>
      {shown &&
        lists.map(({ key, ...list }) => (
          <UsageList key={key} projectId={projectId} {...list} />
        ))}
    </div>
  );
}

/**
 * The usages of a variable or a component, which the button under heading
 * shows and hides: each of lists, read as they are shown, and again each
 * time that they are shown anew.
 */
export function Usages({
  projectId,
  heading,
  lists,
}: {
  projectId: string;
  heading: ReactNode;
  lists: UsageListOf[];
}) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const regionId = useId();
  return (
    <section className="space-y-2">
      <h3 className="text-lg font-semibold">{heading}</h3>
      <Button
        aria-expanded={shown}
        aria-controls={regionId}
        onClick={() => setShown((before) => !before)}
      >
        {shown ? t("usage.hide") : t("usage.show")}
      </Button>
      <UsageLists
        projectId={projectId}
        id={regionId}
        shown={shown}
        lists={lists}
      />
    </section>
  );
}
