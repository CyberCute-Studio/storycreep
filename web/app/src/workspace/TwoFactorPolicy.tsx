// Whether a workspace requires two-factor authentication of its members
// (PRD FR-AUTH-06 AC3), a section of its settings, which its owners and
// admins change (§5.6, "Workspace settings, retention, 2FA policy"), and
// its other members read. Turning it on needs the user's own account to have
// two-factor authentication, which the section leads to otherwise.

import type { WorkspaceBody } from "@storycreep/shared/api";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { accountQuery, api, sessionQuery, twoFactorRequiredBy } from "../api";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { twoFactorOf } from "../auth/twoFactor";
import { Button } from "../ui/Button";
import { CheckboxField, useFocusRefusal } from "../ui/Field";
import { Alert, Status, TextLink } from "../ui/Page";
import { managesWorkspace, type Workspace } from "./queries";

/** The section of the workspace's requirement of two-factor authentication. */
export function TwoFactorPolicy({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation();
  const required = workspace.two_factor_required === true;
  return (
    <section className="space-y-3" aria-labelledby="workspace-two-factor">
      <h2 id="workspace-two-factor" className="text-lg font-semibold">
        {t("workspace_two_factor.title")}
      </h2>
      <p>{t("workspace_two_factor.intro")}</p>
      {managesWorkspace(workspace.role) ? (
        <PolicyForm workspace={workspace} required={required} />
      ) : (
        <p>
          {required
            ? t("workspace_two_factor.required")
            : t("workspace_two_factor.not_required")}
        </p>
      )}
    </section>
  );
}

/**
 * The form of the requirement, which sends it alone, so that what another
 * admin changed of the workspace's other settings meanwhile stays.
 */
function PolicyForm({
  workspace,
  required,
}: {
  workspace: Workspace;
  required: boolean;
}) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const account = useSuspenseQuery(accountQuery).data;
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  // The box as the user left it, until the form is saved.
  const [ticked, setTicked] = useState<boolean>();
  const shown = ticked ?? required;
  const save = useMutation({
    mutationFn: async (two_factor_required: boolean): Promise<WorkspaceBody> =>
      (
        await api.call("updateWorkspace", {
          path: { workspace_id: workspace.id },
          headers: csrfHeaders(session),
          body: { two_factor_required },
        })
      ).body,
    onSuccess: () => {
      setTicked(undefined);
      return client.invalidateQueries({ queryKey: ["workspaces"] });
    },
    // The server found that the user's own account has no two-factor
    // authentication, as once it was turned off elsewhere, which the page
    // reads again, to lead to setting it up.
    onError: (error) => {
      if (twoFactorRequiredBy(error)) {
        void client.invalidateQueries({ queryKey: accountQuery.queryKey });
      }
    },
  });
  const refusal = refusalOf(save.error, t, undefined, {
    two_factor_required: t("workspace_two_factor.own_required"),
  });
  useFocusRefusal(form, save.error);
  // Turning it on needs the user's own two-factor authentication.
  const cannotTurnOn = twoFactorOf(account)?.enabled !== true && !required;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(shown);
  };
  return (
    <form ref={form} className="space-y-3" onSubmit={submit} noValidate>
      <Alert message={refusal?.message} />
      <Status
        message={
          save.isSuccess && ticked === undefined
            ? t("workspace_two_factor.saved")
            : undefined
        }
      />
      <CheckboxField
        label={t("workspace_two_factor.label")}
        hint={t("workspace_two_factor.hint")}
        name="two_factor_required"
        checked={shown}
        disabled={cannotTurnOn}
        onChange={(event) => setTicked(event.currentTarget.checked)}
      />
      {cannotTurnOn && (
        <p>
          {t("workspace_two_factor.own_required")}{" "}
          <TextLink
            to="/account/security"
            search={{ next: `/workspaces/${workspace.id}/settings` }}
          >
            {t("workspace_two_factor.set_up")}
          </TextLink>
        </p>
      )}
      <Button
        type="submit"
        disabled={save.isPending || cannotTurnOn || shown === required}
      >
        {t("workspace_two_factor.save")}
      </Button>
    </form>
  );
}
