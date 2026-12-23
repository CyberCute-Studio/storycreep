import { createFileRoute, redirect } from "@tanstack/react-router";
import { requireSession } from "../auth/session";
import { lastBoard } from "../project/lastOpened";

// The start page of a signed-in user (PRD FR-PROJ-04, FR-PUB-05): the board
// that the device last showed them, while they may still read it, as the
// server sends / and /login to, or else the project list, of the workspace
// that the device last showed them. The demo's visitor (FR-PUB-03) has one
// project, whose page is shown in place of the list, which needs a server.
export const Route = createFileRoute("/")({
  beforeLoad: async (args) => {
    const { session } = await requireSession(args);
    const last = await lastBoard(args.context, session.user_id);
    if (last !== undefined) {
      throw redirect({
        to: "/projects/$projectId/boards/$boardId",
        params: last,
        replace: true,
      });
    }
    const { demo } = args.context;
    if (demo !== undefined) {
      throw redirect({
        to: "/projects/$projectId",
        params: { projectId: demo.projectId },
        replace: true,
      });
    }
    throw redirect({ to: "/projects", replace: true });
  },
});
