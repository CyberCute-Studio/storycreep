// A board's badge of its dependencies (PRD FR-DEP-02, plan note N77), in the
// header of its page: how many other boards it depends on, and how many
// depend on it, each once, whatever the kinds of the edges, as the server
// counts them, linked to the dependency view of its edges alone. It reads
// the graph of the board's edges alone, as that view does, which counts the
// board as the whole graph does, rather than the whole graph, which a large
// project's edges make megabytes of. It follows the project's document, as
// the view does, so that it tells of an edit, here or in another session,
// that makes a dependency or takes one away. While the server cannot be
// reached, it counts them itself, of the project's document, as the view
// does (offline/analysis.ts, PRD FR-OFF-05), once a run of edits on the
// canvas beside it has paused for longer than the view's (badgeSettleWait).

import type { Graph } from "@storycreep/shared/api";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useProjectDocument } from "../document/react";
import { useAnsweredOrAnalysed } from "../offline/analysis";
import { textLink } from "../ui/Page";
import { graphQuery } from "./queries";

/**
 * How long, in milliseconds, the project's document is to stay as it is
 * before the badge counts the board's dependencies of it anew, while the
 * server cannot be reached: longer than the view's wait (settleWait), as the
 * count analyses the whole project, which a large one takes a while for,
 * beside the canvas, whose edits it should not hold up as the user pauses
 * between them, and as an edit seldom changes the count.
 */
const badgeSettleWait = 2_000;

/** The badge of the board boardId of the project of projectId, once the graph has been read, or analysed, and nothing until then, nor if the read fails, nor where the page cannot analyse the project. */
export function BoardBadge({
  projectId,
  boardId,
}: {
  projectId: string;
  boardId: string;
}) {
  const { t } = useTranslation();
  const doc = useProjectDocument(projectId);
  const boardOf = (graph: Graph) => graph.boards.find((b) => b.id === boardId);
  const shown = useAnsweredOrAnalysed(
    doc,
    graphQuery(doc, { board: boardId }),
    (analysis) => boardOf(analysis.graph({ board: boardId })),
    boardOf,
    { quiet: true, settle: badgeSettleWait },
  );
  const board = typeof shown === "string" ? undefined : shown.value;
  if (board === undefined) {
    return null;
  }
  // A box of a finger's height, as tall as the views' switch beside it, that
  // cuts its text short within itself, so that what it covers ends where
  // what it shows does: an inline link cut short by what holds it still
  // covers the whole of its text, over the switch, as a press and axe's
  // check of the switch's size find. It takes what the board's name leaves
  // of the row, and is no narrower than a finger.
  return (
    <Link
      to="/projects/$projectId/dependencies"
      params={{ projectId }}
      search={{ board: boardId }}
      className={`${textLink} flex min-h-11 min-w-11 items-center`}
    >
      <span className="truncate">
        {t("dependencies.badge", {
          inbound: board.inbound,
          outbound: board.outbound,
        })}
      </span>
    </Link>
  );
}
