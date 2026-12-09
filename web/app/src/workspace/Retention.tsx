// A workspace's retention settings (PRD FR-GDPR-03, plan note N119), a
// section of its settings: how long it keeps the detailed history of its
// projects' changes, before the server reduces it to a summary of who changed
// each item and when, what is in its trash, and its answers to the changes
// that were sent, which its owners and admins change, and its other members
// read; and how long the instance keeps its audit log, which the instance's
// operator sets, and nobody changes here.

import type {
  RetentionBody,
  UpdateRetentionBody,
  WorkspaceBody,
} from "@storycreep/shared/api";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, sessionQuery } from "../api";
import { bodyField } from "../auth/forms";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { Button } from "../ui/Button";
import { TextField, useFocusRefusal } from "../ui/Field";
import { Alert, Status } from "../ui/Page";
import { managesWorkspace, type Workspace } from "./queries";

/** The retention settings of workspaceId, as the server reads the workspace. */
export function retentionQuery(workspaceId: string) {
  return queryOptions({
    queryKey: ["workspaces", workspaceId, "retention"],
    // The section shows a refusal of it.
    meta: { showsRefusals: true },
    queryFn: async ({ signal }): Promise<RetentionBody> =>
      (
        await api.call(
          "getWorkspace",
          { path: { workspace_id: workspaceId } },
          { signal },
        )
      ).body.retention,
  });
}

/** A setting that the form changes: its field, and its bounds, as the server's. */
interface Setting {
  field: keyof UpdateRetentionBody;
  min: number;
  max: number;
  default: number;
}

/** The settings that the workspace's owners and admins change, in the form's order. */
const settings: readonly Setting[] = [
  { field: "operation_log_days", min: 30, max: 3650, default: 180 },
  { field: "trash_days", min: 1, max: 365, default: 30 },
  { field: "idempotency_hours", min: 24, max: 168, default: 24 },
];

const retentionField = bodyField(
  ...settings.map((s) => `retention.${s.field}`),
);

/** The label of a setting's field, which names its unit. */
function label(t: TFunction, field: Setting["field"]): string {
  switch (field) {
    case "operation_log_days":
      return t("retention.operation_log");
    case "trash_days":
      return t("retention.trash");
    case "idempotency_hours":
      return t("retention.idempotency");
  }
}

/** What a setting keeps, and its bounds and default. */
function hint(t: TFunction, s: Setting): string {
  const bounds = { min: s.min, max: s.max, default: s.default };
  switch (s.field) {
    case "operation_log_days":
      return t("retention.operation_log_hint", bounds);
    case "trash_days":
      return t("retention.trash_hint", bounds);
    case "idempotency_hours":
      return t("retention.idempotency_hint", bounds);
  }
}

/** A setting as a description list shows it, with its unit. */
function amount(t: TFunction, field: Setting["field"], value: number): string {
  return field === "idempotency_hours"
    ? t("retention.hours", { count: value })
    : t("retention.days", { count: value });
}

/**
 * The workspace's retention settings: a form of them for its owners and
 * admins, and a list of them for its other members, and, for both, how long
 * the instance keeps its audit log.
 */
export function Retention({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation();
  const retention = useQuery(retentionQuery(workspace.id));
  return (
    <section className="space-y-3" aria-labelledby="workspace-retention">
      <h2 id="workspace-retention" className="text-lg font-semibold">
        {t("retention.title")}
      </h2>
      <p className="text-fg-muted">{t("retention.intro")}</p>
      {retention.isError && (
        <Alert message={refusalOf(retention.error, t)?.message} />
      )}
      {retention.data !== undefined &&
        (managesWorkspace(workspace.role) ? (
          <RetentionForm workspace={workspace} retention={retention.data} />
        ) : (
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
            {settings.map((s) => (
              <div key={s.field} className="contents">
                <dt className="text-fg-muted">{label(t, s.field)}</dt>
                <dd>{amount(t, s.field, retention.data[s.field])}</dd>
              </div>
            ))}
          </dl>
        ))}
      {retention.data !== undefined && (
        <p className="text-sm text-fg-muted">
          {t("retention.audit_log", { count: retention.data.audit_log_days })}
        </p>
      )}
    </section>
  );
}

/**
 * The form of the workspace's retention settings, which sends those that
 * changed, and nothing else, so that a setting that another admin changed
 * since the page read the workspace is not set back, as the form of its
 * other settings does. A value that is not a whole number within its bounds
 * is refused before anything is sent, and the focus goes to the first field
 * that it refused, as it does to one that the server refused.
 */
function RetentionForm({
  workspace,
  retention,
}: {
  workspace: Workspace;
  retention: RetentionBody;
}) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [unchanged, setUnchanged] = useState(false);
  // The fields that the form refused itself, made anew for each refusal, so
  // that each moves the focus.
  const [invalid, setInvalid] = useState<{ fields: Record<string, string> }>();
  const [held, setHeld] = useState<RetentionBody>();
  const shown = held ?? retention;
  const save = useMutation({
    mutationFn: async (body: UpdateRetentionBody): Promise<WorkspaceBody> =>
      (
        await api.call("updateWorkspace", {
          path: { workspace_id: workspace.id },
          headers: csrfHeaders(session),
          body: { retention: body },
        })
      ).body,
    onSuccess: (changed) => {
      client.setQueryData(
        retentionQuery(workspace.id).queryKey,
        changed.retention,
      );
      return client.invalidateQueries({ queryKey: ["workspaces"] });
    },
  });
  const refusal = refusalOf(save.error, t, retentionField);
  useFocusRefusal(form, invalid ?? save.error);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body: UpdateRetentionBody = {};
    const problems: Record<string, string> = {};
    for (const s of settings) {
      const text = String(data.get(s.field)).trim();
      const value = Number(text);
      if (
        !/^\d+$/.test(text) ||
        !Number.isSafeInteger(value) ||
        value < s.min ||
        value > s.max
      ) {
        problems[s.field] = t("retention.error.range", {
          min: s.min,
          max: s.max,
        });
      } else if (value !== shown[s.field]) {
        body[s.field] = value;
      }
    }
    if (Object.keys(problems).length > 0) {
      setInvalid({ fields: problems });
      setUnchanged(false);
      save.reset();
      return;
    }
    setInvalid(undefined);
    const changed = Object.keys(body).length > 0;
    setUnchanged(!changed);
    if (!changed) {
      save.reset();
      setHeld(undefined);
      return;
    }
    save.mutate(body, { onSuccess: () => setHeld(undefined) });
  };
  return (
    <div className="max-w-md space-y-4">
      <Alert message={refusal?.message} />
      <Status
        message={
          unchanged
            ? t("retention.unchanged")
            : save.isSuccess
              ? t("retention.saved")
              : undefined
        }
      />
      {/* Shown anew once the settings that it shows have changed, as once
          this form saved them, rather than showing what they were. */}
      <form
        key={settings.map((s) => shown[s.field]).join("\n")}
        ref={form}
        className="space-y-4"
        onSubmit={submit}
        onChange={() => setHeld((before) => before ?? retention)}
        noValidate
      >
        {settings.map((s) => (
          <TextField
            key={s.field}
            label={label(t, s.field)}
            hint={hint(t, s)}
            name={s.field}
            type="number"
            inputMode="numeric"
            min={s.min}
            max={s.max}
            step={1}
            required
            defaultValue={shown[s.field]}
            error={
              invalid?.fields[s.field] ??
              refusal?.fields[`retention.${s.field}`]
            }
          />
        ))}
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {t("retention.save")}
        </Button>
      </form>
    </div>
  );
}
