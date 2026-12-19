import type { ProjectBody } from "@storycreep/shared/api";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { AlertDialog } from "radix-ui";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, sessionQuery } from "../api";
import { bodyField } from "../auth/forms";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { DuplicateProject } from "../authoring/DuplicateProject";
import {
  ConflictNotice,
  changedOf,
  type Saved,
  trimmedOf,
  useFormOf,
} from "../content/form";
import { ConflictError, statesOf } from "../document/store";
import { online } from "../offline/online";
import {
  conflictOf,
  type Edit,
  managesProject,
  projectQuery,
  readProjectAgain,
} from "../project/queries";
import { found } from "../shell/found";
import { Button } from "../ui/Button";
import {
  ConfirmButtons,
  ConfirmFrame,
  closesUnlessPending,
} from "../ui/Dialog";
import { TextAreaField, TextField, useFocusRefusal } from "../ui/Field";
import { Alert, Page, RefusalAlert, Status } from "../ui/Page";
import {
  managesWorkspace,
  projectsQuery,
  readListsAgain,
  trashedProjectsQuery,
  usageQuery,
  type Workspace,
  workspaceQuery,
} from "../workspace/queries";

export const Route = createFileRoute("/projects/$projectId/settings")({
  loader: async ({ context: { queryClient }, params }) => {
    // Offline, the project's pages say that this page needs a connection, in
    // its place, rather than wait for its reads (offline/OfflinePages.tsx).
    if (!online()) {
      return;
    }
    const project = await found(
      queryClient.ensureQueryData(projectQuery(params.projectId)),
    );
    const workspace = await found(
      queryClient.ensureQueryData(workspaceQuery(project.workspace_id)),
    );
    if (!managesProject(project.role) && !managesWorkspace(workspace.role)) {
      throw notFound();
    }
  },
  component: Settings,
});

// A project's settings (PRD FR-PROJ-01): its name, slug, and description,
// and archiving it, which makes it read-only, which its owners and admins
// change, and duplicating it, and deleting it to the workspace's trash, for
// as long as the workspace's retention keeps it (FR-GDPR-03), which the
// workspace's owners and admins alone do (§5.6).
function Settings() {
  const { t } = useTranslation();
  const { projectId } = Route.useParams();
  const project = useSuspenseQuery(projectQuery(projectId)).data;
  const workspace = useSuspenseQuery(workspaceQuery(project.workspace_id)).data;
  const manages = managesProject(project.role);
  return (
    <Page
      title={t("project_settings.title")}
      documentTitle={t("project_settings.page_title", {
        project: project.name,
      })}
      width="wide"
    >
      {manages && project.archived_at === undefined && (
        // Made anew for another project, as of the page that the browser goes
        // back to from this one's, rather than save what the user typed of
        // the one before.
        <DetailsForm key={project.id} project={project} />
      )}
      {manages && <Archive project={project} />}
      {managesWorkspace(workspace.role) && (
        <>
          <DuplicateProject project={project} />
          <DeleteProject project={project} workspace={workspace} />
        </>
      )}
    </Page>
  );
}

const detailsField = bodyField("name", "slug", "description");

/** The fields of the project that the form of its details changes. */
type Details = Partial<Pick<ProjectBody, "name" | "slug" | "description">>;

/** What a save of the project's details changes: typed, over base, the project that the form's changes are made against. */
interface DetailsChange {
  typed: Details;
  base: ProjectBody;
}

/** How many of a save's refusals for a change made elsewhere of another field it is sent again after, as a batch's of the project's document. */
const saveRetries = 3;

/**
 * The mutation that saves a project's details, which no batch of commands
 * changes, as the project's document saves a batch (PRD §7.10): a save
 * refused for a change made elsewhere, of which the refusal gives the
 * project as it is now, is sent again over that where none of the fields
 * that it changes changed, and else is refused with each that did
 * (ConflictError). The page has the project as each answer gives it, unless
 * it read a later one, or has none, as once it deleted the project, as the
 * document takes it, so that the form shows what it saved, or what changed
 * elsewhere, though the read after it fails.
 */
function useDetailsSave(project: ProjectBody) {
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const answered = (now: ProjectBody) =>
    client.setQueryData(projectQuery(now.id).queryKey, (held) =>
      held === undefined || held.rev >= now.rev ? held : now,
    );
  return useMutation({
    mutationFn: async ({
      changes: [change],
    }: Edit<DetailsChange>): Promise<Saved> => {
      const { typed, base } = change as DetailsChange;
      for (let rev = base.rev, retries = saveRetries; ; retries--) {
        try {
          const { body } = await api.call("updateProject", {
            path: { project_id: project.id },
            headers: csrfHeaders(session),
            body: { ...typed, expected_rev: rev },
          });
          answered(body);
          return {
            status: "applied",
            revisions: [{ id: body.id, rev: body.rev }],
          };
        } catch (error) {
          if (!conflictOf(error)) {
            throw error;
          }
          const given = statesOf(error)[project.id] as
            | Partial<ProjectBody>
            | undefined;
          if (given?.rev === undefined) {
            throw error;
          }
          // Without the user's role, which the refusal does not give.
          const now: ProjectBody = { ...base, ...given };
          answered(now);
          const fields = (Object.keys(typed) as (keyof Details)[])
            .filter(
              (field) =>
                now[field] !== base[field] && now[field] !== typed[field],
            )
            .map((field) => ({
              field,
              mine: typed[field],
              theirs: now[field],
            }));
          if (fields.length > 0) {
            throw new ConflictError(error, [
              { id: project.id, state: { ...now }, fields, gone: false },
            ]);
          }
          if (retries === 0) {
            throw error;
          }
          rev = now.rev;
        }
      }
    },
    onSuccess: () => readProjectAndListAgain(client, project),
    // A project that changed elsewhere since the page read it shows as it
    // is now.
    onError: () => readProjectAndListAgain(client, project),
  });
}

/**
 * The form of a project's details, which sends what of them changed,
 * expecting the revision that the form shows, so that a project that
 * changed elsewhere since is not changed over. It shows the project as the
 * page has it until the user is in it, with the focus, or has changed
 * something in it, and then as it was, so that a change made elsewhere,
 * which the project's document brings as it commits (FR-RT-02), or the page
 * reads as its tab is shown again, does not take away the focus, a
 * selection, or what the user typed (FR-RT-02 AC3), until the focus leaves
 * it unchanged, or it is saved. A save refused for a change made elsewhere
 * of a field that the form changes too names each such field with both
 * values, and shows the project as it is now, but for what the user
 * changed, which saving again keeps, as the other forms do (useFormOf).
 * What the user changes while a save is under way stays in it, as it is,
 * once the save applies, for the next.
 */
function DetailsForm({ project }: { project: ProjectBody }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const form = useFormOf(
    project,
    ["name", "slug", "description"],
    useDetailsSave(project),
    (id) => client.getQueryData(projectQuery(id).queryKey),
  );
  const { commands: save, held, shown, against } = form;
  const refusal = refusalOf(save.error, t, detailsField, {
    slug_taken: t("project_settings.error.slug_taken"),
  });
  useFocusRefusal(held.form, save.error);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    // The name and the description as the server keeps them, so that what it
    // kept of what the user typed is not taken for a change made elsewhere.
    const typed: Details = changedOf(
      {
        name: trimmedOf(String(data.get("name")), against.name),
        slug: String(data.get("slug")),
        description: trimmedOf(
          String(data.get("description")),
          against.description,
          true,
        ),
      },
      against,
    );
    form.save(
      Object.keys(typed).length === 0 ? [] : [{ typed, base: against }],
      typed,
    );
  };
  return (
    <section className="max-w-md space-y-4" aria-labelledby="project-details">
      <h2 id="project-details" className="text-lg font-semibold">
        {t("project_settings.details")}
      </h2>
      <Alert
        message={form.overlaps.length > 0 ? undefined : refusal?.message}
      />
      <ConflictNotice
        form={form}
        fieldName={(field) =>
          field === "name"
            ? t("project_settings.name")
            : field === "slug"
              ? t("project_settings.slug")
              : t("project_settings.description")
        }
        shownValue={(field, value) =>
          field === "description" ? undefined : String(value ?? "")
        }
      />
      <Status
        message={
          form.unchanged
            ? t("project_settings.unchanged")
            : save.isSuccess
              ? t("project_settings.saved")
              : undefined
        }
      />
      {/* Shown anew once the project that it shows has changed, as once
          this form saved it, rather than showing what it was. */}
      <form
        key={held.key}
        {...held.props}
        className="space-y-4"
        onSubmit={submit}
        noValidate
      >
        <TextField
          label={t("project_settings.name")}
          name="name"
          autoComplete="off"
          required
          maxLength={100}
          defaultValue={shown.name}
          error={refusal?.fields.name}
        />
        <TextField
          label={t("project_settings.slug")}
          hint={t("project_settings.slug_hint")}
          name="slug"
          autoComplete="off"
          spellCheck={false}
          required
          maxLength={64}
          defaultValue={shown.slug}
          error={refusal?.fields.slug}
        />
        <TextAreaField
          label={t("project_settings.description")}
          name="description"
          maxLength={2000}
          defaultValue={shown.description}
          error={refusal?.fields.description}
        />
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {t("project_settings.save")}
        </Button>
      </form>
    </section>
  );
}

/**
 * Reads again what a change of the project's settings changed: the project
 * (readProjectAgain), and its workspace's list of projects, which shows it.
 */
function readProjectAndListAgain(
  client: ReturnType<typeof useQueryClient>,
  project: ProjectBody,
) {
  return Promise.all([
    readProjectAgain(client, project.id),
    client.invalidateQueries({
      queryKey: projectsQuery(project.workspace_id).queryKey,
    }),
  ]);
}

/**
 * Archiving the project, which makes it read-only and leaves it out of the
 * workspace's count of projects, or unarchiving it, which its limit of
 * projects may refuse (PRD FR-PROJ-01 AC2, FR-ENT-03).
 */
function Archive({ project }: { project: ProjectBody }) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const archived = project.archived_at !== undefined;
  const change = useMutation({
    mutationFn: () =>
      api.call(archived ? "unarchiveProject" : "archiveProject", {
        path: { project_id: project.id },
        headers: csrfHeaders(session),
      }),
    onSettled: () => readProjectAndListAgain(client, project),
  });
  return (
    <section className="space-y-2" aria-labelledby="project-archive">
      <h2 id="project-archive" className="text-lg font-semibold">
        {t("project_settings.archive_title")}
      </h2>
      <p>
        {archived
          ? t("project_settings.unarchive_intro")
          : t("project_settings.archive_intro")}
      </p>
      <RefusalAlert refusal={refusalOf(change.error, t)} />
      <Button disabled={change.isPending} onClick={() => change.mutate()}>
        {archived
          ? t("project_settings.unarchive")
          : t("project_settings.archive")}
      </Button>
    </section>
  );
}

/** Deleting the project to the workspace's trash, after a confirmation, which goes to the workspace's projects. */
function DeleteProject({
  project,
  workspace,
}: {
  project: ProjectBody;
  workspace: Workspace;
}) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () =>
      api.call("deleteProject", {
        path: { project_id: project.id },
        headers: csrfHeaders(session),
      }),
    onSuccess: async () => {
      setConfirming(false);
      // What the deletion changed of the workspace, rather than all that
      // the page read of it: its projects, which the page goes to, without
      // this one, its trash, with it, and its usage.
      await readListsAgain(client, [
        projectsQuery(workspace.id).queryKey,
        trashedProjectsQuery(workspace.id).queryKey,
        usageQuery(workspace.id).queryKey,
      ]);
      // The project is in the trash, where nothing of it but its restore
      // answers, so the page goes before what it read of it is dropped.
      await navigate({
        to: "/workspaces/$workspaceId",
        params: { workspaceId: workspace.id },
        replace: true,
      });
      client.removeQueries({ queryKey: ["projects", project.id] });
    },
  });
  return (
    <section className="space-y-2" aria-labelledby="project-delete">
      <h2 id="project-delete" className="text-lg font-semibold">
        {t("project_settings.delete_title")}
      </h2>
      <p>{t("project_settings.delete_intro")}</p>
      <AlertDialog.Root
        open={confirming}
        onOpenChange={closesUnlessPending(setConfirming, remove)}
      >
        <AlertDialog.Trigger asChild>
          <Button variant="danger">{t("project_settings.delete")}</Button>
        </AlertDialog.Trigger>
        <ConfirmFrame
          title={t("project_settings.delete_confirm_title", {
            name: project.name,
          })}
          description={t("project_settings.delete_confirm_body")}
        >
          <Alert message={refusalOf(remove.error, t)?.message} />
          <ConfirmButtons
            cancel={t("project_settings.cancel")}
            confirm={t("project_settings.delete_confirm")}
            pending={remove.isPending}
            onConfirm={() => remove.mutate()}
          />
        </ConfirmFrame>
      </AlertDialog.Root>
    </section>
  );
}
