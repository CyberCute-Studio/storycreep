// The workspaces that the user deleted, or of which another owner did, while
// their grace period lasts (PRD FR-TEN-05, plan note N117): each with when it
// is deleted for good, and a button that cancels the deletion, which gives it
// back as it was, to every member.

import type { DeletedWorkspaceBody } from "@storycreep/shared/api";
import { formatDateTime } from "@storycreep/shared/i18n";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { api, notFoundBy, sessionQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { Button, MoreButton } from "../ui/Button";
import { RefusalAlert } from "../ui/Page";
import { deletedWorkspacesQuery } from "./queries";

/**
 * The list of the deletions that the user may cancel, under a heading of its
 * own if heading is set, as on a page that is not the deletions', or, if
 * there is none and empty is given, that, as the page of the deletions says.
 */
export function ScheduledDeletions({
  empty,
  heading = false,
}: {
  empty?: string;
  heading?: boolean;
}) {
  const { t } = useTranslation();
  const list = useInfiniteQuery(deletedWorkspacesQuery);
  const deleted = list.data?.pages.flatMap((page) => page.items) ?? [];
  // A refusal of a later page, or of the list read again, shows beside the
  // deletions read before, which stay.
  const refusal = <RefusalAlert refusal={refusalOf(list.error, t)} />;
  if (deleted.length === 0) {
    if (list.isError) {
      return refusal;
    }
    return list.isSuccess && empty !== undefined ? (
      <p className="text-fg-muted">{empty}</p>
    ) : null;
  }
  return (
    <>
      {heading && (
        <h2 className="text-lg font-semibold">
          {t("workspace_deleted.title")}
        </h2>
      )}
      <ul className="space-y-3" aria-label={t("workspace_deleted.list")}>
        {deleted.map((w) => (
          <ScheduledDeletion key={w.id} workspace={w} />
        ))}
      </ul>
      {refusal}
      <MoreButton list={list}>{t("workspace_deleted.more")}</MoreButton>
    </>
  );
}

function ScheduledDeletion({ workspace }: { workspace: DeletedWorkspaceBody }) {
  const { t, i18n } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const navigate = useNavigate();
  const nameId = useId();
  const locale = i18n.language;
  const restore = useMutation({
    mutationFn: () =>
      api.call("restoreWorkspace", {
        path: { workspace_id: workspace.id },
        headers: csrfHeaders(session),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["workspaces"] });
      await navigate({
        to: "/workspaces/$workspaceId",
        params: { workspaceId: workspace.id },
      });
    },
  });
  return (
    <li className="space-y-2 rounded-md border border-border p-4">
      <p id={nameId} className="font-medium break-words">
        {workspace.name}
      </p>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-fg-muted">{t("workspace_deleted.deleted")}</dt>
        <dd>{formatDateTime(locale, new Date(workspace.deleted_at))}</dd>
        <dt className="text-fg-muted">{t("workspace_deleted.purged")}</dt>
        <dd>{formatDateTime(locale, new Date(workspace.hard_delete_after))}</dd>
      </dl>
      {/* A deletion whose grace period ended meanwhile, or that another owner
          cancelled, is no longer found, and can no longer be cancelled. */}
      <RefusalAlert refusal={refusalOf(restore.error, t)} />
      <Button
        aria-describedby={nameId}
        disabled={restore.isPending || notFoundBy(restore.error)}
        onClick={() => restore.mutate()}
      >
        {t("workspace_deleted.restore")}
      </Button>
    </li>
  );
}

/**
 * A link to the page of the deletions that the user may cancel, which shows
 * while there is one, and while their list cannot be read, as that page says
 * why (deletedWorkspacesQuery), rather than the bar, so that a refusal of the
 * list hides no deletion without a word. While the list cannot be read, and
 * none of it was, the link says so, rather than that there is a deletion,
 * which the user may not have.
 */
export function ScheduledDeletionsLink() {
  const { t } = useTranslation();
  const list = useInfiniteQuery(deletedWorkspacesQuery);
  const count = list.data?.pages.reduce((n, page) => n + page.items.length, 0);
  if (!list.isError && (count === undefined || count === 0)) {
    return null;
  }
  return (
    <Link
      to="/workspaces/deleted"
      className="flex min-h-11 items-center underline underline-offset-2"
    >
      {count === undefined || count === 0
        ? t("workspace_deleted.link_unread")
        : list.isError || list.hasNextPage
          ? t("workspace_deleted.link_many")
          : t("workspace_deleted.link", { count })}
    </Link>
  );
}
