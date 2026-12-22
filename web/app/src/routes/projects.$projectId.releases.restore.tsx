import type { ProjectBody, Snapshot } from "@storycreep/shared/api";
import { ApiError } from "@storycreep/shared/api";
import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { sessionQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import { useDocumentState, useProjectDocument } from "../document/react";
import { online } from "../offline/online";
import { projectQuery } from "../project/queries";
import { DiffView } from "../releases/DiffView";
import {
  changesOf,
  readyReleasesQuery,
  refusedByServer,
  restorationQuery,
  restoresDraft,
} from "../releases/queries";
import { found, searchId } from "../shell/found";
import { Button, LastingButton } from "../ui/Button";
import { SelectField } from "../ui/Field";
import { Alert, Page, Status, textLink } from "../ui/Page";

/** The search of the page: the release that it restores the draft from. */
interface RestoreSearch {
  release?: string;
}

export const Route = createFileRoute("/projects/$projectId/releases/restore")({
  validateSearch: (search: Record<string, unknown>): RestoreSearch => {
    const release = searchId("snapshot", search.release);
    return release === undefined ? {} : { release };
  },
  loader: async ({ context: { queryClient }, params }) => {
    // Offline, the project's pages say that this page needs a connection, in
    // its place, rather than wait for its reads (offline/OfflinePages.tsx).
    if (!online()) {
      return;
    }
    await found(queryClient.ensureQueryData(projectQuery(params.projectId)));
    await found(
      queryClient.ensureQueryData(readyReleasesQuery(params.projectId)),
    );
  },
  component: Restore,
});

// Restores a project's draft from one of its releases (PRD FR-SNAP-05, plan
// note N148), which the address names, or else the newest: what that would
// change, as the diff of the draft into the release, and the button that
// confirms it, for a role that may (§5.6).
function Restore() {
  const { t } = useTranslation();
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const project = useSuspenseQuery(projectQuery(projectId)).data;
  const ready = useSuspenseQuery(readyReleasesQuery(projectId)).data;
  const release = search.release ?? ready[0]?.id;
  // The address takes the release that it left out once it is picked, so
  // that one that becomes ready later does not change what the page shows.
  useEffect(() => {
    if (release !== undefined && search.release !== release) {
      void navigate({
        search: { release },
        replace: true,
        resetScroll: false,
      });
    }
  }, [release, search.release, navigate]);
  return (
    <Page
      title={t("releases.restore.title")}
      documentTitle={t("releases.restore.page_title", {
        project: project.name,
      })}
      width="wide"
    >
      <p>
        <Link
          to="/projects/$projectId/releases"
          params={{ projectId }}
          className={textLink}
        >
          {t("releases.view.back")}
        </Link>
      </p>
      {!restoresDraft(project) ? (
        <p>{t("releases.restore.not_allowed")}</p>
      ) : release === undefined ? (
        <p>{t("releases.restore.none")}</p>
      ) : (
        <>
          <p>{t("releases.restore.intro")}</p>
          <p>{t("releases.restore.kept")}</p>
          <Restoration
            project={project}
            ready={ready}
            release={release}
            onChoose={(chosen) =>
              void navigate({
                search: { release: chosen },
                replace: true,
                resetScroll: false,
              })
            }
          />
        </>
      )}
    </Page>
  );
}

/** What the page asks the server for: the draft restored from release, as the diff of the draft of draftHash showed it. */
interface Confirmed {
  release: string;
  draftHash: string;
  /** How the page names the release once the draft is restored. */
  version: string;
}

/** What the page says of a restoration that applied. */
interface Restored {
  version: string;
  /** The seq of its batch where undo takes it back, unlike one whose answer brought no undo. */
  seq?: number;
}

/**
 * What the restoration of project's draft from release changes, and the
 * button that confirms it. Every comparison is a read of its own (round), of
 * the draft as it is then: the button confirms the one that the page shows,
 * by the draft's hash in it, and none while the next is being read. The
 * server refuses one of a draft that has changed since, which the page then
 * compares anew, as it does where no answer came, after which the draft may
 * have been restored.
 */
function Restoration({
  project,
  ready,
  release,
  onChoose,
}: {
  project: ProjectBody;
  ready: readonly Snapshot[];
  release: string;
  onChoose: (release: string) => void;
}) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const doc = useProjectDocument(project.id);
  const [round, setRound] = useState(0);
  const compareAgain = () => setRound((n) => n + 1);
  // What the draft was last restored from, until the user compares again.
  const [restored, setRestored] = useState<Restored>();
  const undoes = useDocumentState(
    doc,
    () => restored?.seq !== undefined && doc.undoesNext(restored.seq),
  );
  // A restoration replaces the draft as the server has it, so it waits for
  // the page's batches, whose edits the page already shows, and for the
  // user's decision on those that the server refused (PRD FR-OFF-03).
  const saving = useDocumentState(doc, (state) => state.sending > 0);
  const review = useDocumentState(doc, (state) => state.review > 0);
  const diff = useQuery({
    ...restorationQuery(doc, release, round, session),
    enabled: restored === undefined,
  });
  const restore = useMutation({
    mutationFn: ({ release, draftHash }: Confirmed) =>
      doc.send([
        {
          type: "draft.restore",
          payload: { snapshot_id: release, draft_hash: draftHash },
        },
      ]),
    onSuccess: (answer, { version }) =>
      setRestored({
        version,
        seq:
          answer.status === "applied" && doc.undoesNext(answer.seq)
            ? answer.seq
            : undefined,
      }),
    onError: (error) => {
      if (outdated(error) || !refusedByServer(error)) {
        compareAgain();
      }
    },
  });
  // Undo no longer takes the restoration back once it has, and what the page
  // said of it is no longer so: it compares anew.
  useEffect(() => {
    if (restored?.seq !== undefined && !undoes) {
      setRestored(undefined);
      setRound((n) => n + 1);
    }
  }, [restored, undoes]);
  // The button that confirmed went with what it confirmed.
  const again = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (restored !== undefined) {
      again.current?.focus();
    }
  }, [restored]);
  const shown = restored === undefined ? diff.data : undefined;
  const changes = shown === undefined ? 0 : changesOf(shown);
  const listed = ready.some((r) => r.id === release);
  return (
    <>
      <SelectField
        label={t("releases.restore.release")}
        value={release}
        disabled={restore.isPending}
        onChange={(event) => {
          restore.reset();
          // What the page read before the restoration is not of the draft
          // that it left, and would show until the address has the release.
          if (restored !== undefined) {
            setRestored(undefined);
            compareAgain();
          }
          onChoose(event.target.value);
        }}
      >
        {/* One that no ready release is, as one deleted since, is shown as
            what it is, rather than as the select's first. */}
        {!listed && (
          <option value={release}>{t("releases.compare.unlisted")}</option>
        )}
        {ready.map((r) => (
          <option key={r.id} value={r.id}>
            {r.version}
          </option>
        ))}
      </SelectField>
      <div className="flex flex-wrap items-center gap-2">
        {restored === undefined && (
          <LastingButton
            variant="primary"
            unavailable={changes === 0 || saving || restore.isPending}
            onClick={() => {
              if (shown?.from.contentHash !== undefined) {
                restore.mutate({
                  release,
                  draftHash: shown.from.contentHash,
                  version: shown.to.version ?? release,
                });
              }
            }}
          >
            {t("releases.restore.confirm")}
          </LastingButton>
        )}
        <Button
          ref={again}
          disabled={restore.isPending}
          onClick={() => {
            restore.reset();
            setRestored(undefined);
            compareAgain();
          }}
        >
          {t("releases.compare.again")}
        </Button>
        {restored === undefined && (
          <p className="text-fg-muted">{t("releases.compare.draft_as_read")}</p>
        )}
      </div>
      <Status
        message={
          restored !== undefined
            ? restored.seq === undefined
              ? t("releases.restore.restored_only", {
                  version: restored.version,
                })
              : t("releases.restore.restored", { version: restored.version })
            : restore.isPending
              ? t("releases.restore.restoring")
              : review
                ? t("releases.restore.review")
                : saving
                  ? t("releases.restore.saving")
                  : undefined
        }
      />
      {/* Tells a screen reader that a comparison runs, and what it found, in a
          region of its own, as the one above may say meanwhile why the draft
          cannot be restored yet. */}
      <div role="status">
        {restored === undefined && diff.isPending && (
          <p>{t("releases.compare.loading")}</p>
        )}
        {shown !== undefined && (
          <p>
            {changes === 0
              ? t("releases.restore.same")
              : t("releases.restore.changes", { count: changes })}
          </p>
        )}
      </div>
      <Alert message={failureOf(restore.error, t)} />
      <Alert
        message={diff.isError ? refusalOf(diff.error, t).message : undefined}
      />
      {shown !== undefined && changes > 0 && <DiffView diff={shown} />}
    </>
  );
}

/** Reports whether error is the server's refusal of a draft that has changed since the comparison that was confirmed. */
function outdated(error: Error): error is ApiError {
  return error instanceof ApiError && error.error?.code === "draft_changed";
}

/** Returns what the page says of a restoration that failed with error, of null for none: one that no answer of the server's refused may have been made all the same. */
function failureOf(error: Error | null, t: TFunction): string | undefined {
  if (error !== null && outdated(error)) {
    // Its message, in the page's language, is for the user, while its detail
    // is of the command's field, which the page does not show.
    return error.error?.message;
  }
  const reason = refusalOf(error, t)?.message;
  return error === null || reason === undefined || refusedByServer(error)
    ? reason
    : t("releases.restore.may_have_restored", { reason });
}
