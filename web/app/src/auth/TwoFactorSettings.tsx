// The account's two-factor authentication (PRD FR-AUTH-06): setting up an
// authenticator app, which proves one of its codes with the account's
// password, the recovery codes, shown once each time they are made, and
// turning it off.

import type { TwoFactorSetupBody } from "@storycreep/shared/api";
import { formatDate } from "@storycreep/shared/i18n";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { accountQuery, api, sessionQuery, twoFactorRequiredBy } from "../api";
import { Button } from "../ui/Button";
import { TextField, useFocusRefusal } from "../ui/Field";
import { Alert, Status } from "../ui/Page";
import { QrCode } from "../ui/QrCode";
import { bodyField } from "./forms";
import { refusalOf } from "./refusal";
import { csrfHeaders } from "./session";
import { twoFactorOf } from "./twoFactor";

/** What the section shows besides the account's state. */
type Shown =
  | { kind: "none" }
  | { kind: "setup"; setup: TwoFactorSetupBody }
  | { kind: "codes"; codes: string[]; enabled: boolean }
  | { kind: "regenerate" }
  | { kind: "disable" }
  | { kind: "disabled" };

const setupField = bodyField("current_password", "code");
const passwordField = bodyField("current_password");

/**
 * The account's two-factor authentication: whether it is on, since when,
 * and how many recovery codes are left, with its actions. A workspace that
 * requires it sends its members here (TwoFactorGate), with next, the page
 * to go back to once it is on. checkSession records the session's new
 * secret, which setting up an app gives it.
 */
export function TwoFactorSettings({
  next,
  checkSession,
}: {
  next?: string;
  checkSession: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const account = useSuspenseQuery(accountQuery).data;
  const tf = twoFactorOf(account);
  const [shown, setShown] = useState<Shown>({ kind: "none" });
  const session = useSuspenseQuery(sessionQuery).data;
  const begin = useMutation({
    mutationFn: async () =>
      (
        await api.call("beginTwoFactorSetup", {
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: (setup) => setShown({ kind: "setup", setup }),
  });
  const beginRefusal = refusalOf(begin.error, t);
  if (tf === undefined) {
    // An account that the device kept before the server said what its
    // two-factor authentication is, read while the server does not answer.
    return (
      <section className="space-y-4" aria-labelledby="two-factor">
        <h2 id="two-factor" className="text-lg font-semibold">
          {t("account.two_factor.title")}
        </h2>
        <p>{t("account.two_factor.intro")}</p>
        <p>{t("offline.needs_connection.short")}</p>
      </section>
    );
  }
  return (
    <section className="space-y-4" aria-labelledby="two-factor">
      <h2 id="two-factor" className="text-lg font-semibold">
        {t("account.two_factor.title")}
      </h2>
      <p>{t("account.two_factor.intro")}</p>
      <p>
        {tf.enabled
          ? t("account.two_factor.on", {
              date: formatDate(i18n.language, new Date(tf.enabled_at ?? "")),
              count: tf.recovery_codes_remaining,
            })
          : t("account.two_factor.off")}
      </p>
      <Status
        message={
          shown.kind === "disabled"
            ? t("account.two_factor.disabled")
            : undefined
        }
      />
      {shown.kind === "setup" && (
        // A setup that starts again is a form anew, without what was typed
        // of the one before.
        <SetupForm
          key={shown.setup.secret}
          setup={shown.setup}
          restartRefusal={beginRefusal?.message}
          checkSession={checkSession}
          onEnabled={(codes) =>
            setShown({ kind: "codes", codes, enabled: true })
          }
          onCancel={() => setShown({ kind: "none" })}
          onRestart={() => begin.mutate()}
        />
      )}
      {shown.kind === "codes" && (
        <RecoveryCodes
          codes={shown.codes}
          enabled={shown.enabled}
          next={next}
          onDone={() => setShown({ kind: "none" })}
        />
      )}
      {shown.kind === "regenerate" && (
        <PasswordForm
          action="regenerate"
          onDone={(codes) => setShown({ kind: "codes", codes, enabled: false })}
          onCancel={() => setShown({ kind: "none" })}
        />
      )}
      {shown.kind === "disable" && (
        <PasswordForm
          action="disable"
          onDone={() => setShown({ kind: "disabled" })}
          onCancel={() => setShown({ kind: "none" })}
        />
      )}
      {(shown.kind === "none" || shown.kind === "disabled") && (
        <div className="space-y-2">
          <Alert message={beginRefusal?.message} />
          <div className="flex flex-wrap gap-2">
            <Button
              variant={tf.enabled ? "secondary" : "primary"}
              disabled={begin.isPending}
              onClick={() => begin.mutate()}
            >
              {tf.enabled
                ? t("account.two_factor.replace")
                : t("account.two_factor.set_up")}
            </Button>
            {tf.enabled && (
              <>
                <Button onClick={() => setShown({ kind: "regenerate" })}>
                  {t("account.two_factor.regenerate")}
                </Button>
                <Button
                  variant="danger"
                  onClick={() => setShown({ kind: "disable" })}
                >
                  {t("account.two_factor.disable")}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * The setup of an authenticator app: its QR code and its key, and the form
 * that proves one of its codes with the account's password. A setup whose
 * hour has passed starts again (onRestart), with a new key.
 */
function SetupForm({
  setup,
  checkSession,
  onEnabled,
  onCancel,
  onRestart,
  restartRefusal,
}: {
  setup: TwoFactorSetupBody;
  restartRefusal?: string;
  checkSession: () => Promise<void>;
  onEnabled: (codes: string[]) => void;
  onCancel: () => void;
  onRestart: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const session = useSuspenseQuery(sessionQuery).data;
  const form = useRef<HTMLFormElement>(null);
  const enable = useMutation({
    mutationFn: async (body: { current_password: string; code: string }) =>
      (
        await api.call("enableTwoFactor", {
          headers: csrfHeaders(session),
          body,
        })
      ).body,
    onSuccess: async (enabled) => {
      // Setting it up gave the session a new secret and CSRF token, which
      // the page records by asking for its session, as a change of the
      // password does, and revoked the account's other sessions.
      client.setQueryData(accountQuery.queryKey, (held) =>
        held === undefined ? held : { ...held, two_factor: enabled.two_factor },
      );
      await checkSession();
      onEnabled(enabled.recovery_codes);
    },
  });
  const refusal = refusalOf(enable.error, t, setupField);
  useFocusRefusal(form, enable.error);
  // Whether the setup's hour has passed, as the page found it once the
  // user pressed its button, which nothing showed before.
  const [expired, setExpired] = useState(false);
  const ended = expired || Date.parse(setup.expires_at) <= Date.now();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A setup that the form says has ended starts again, with a new key;
    // one whose hour has passed since the form showed says so first, so
    // that the key does not change without a word.
    if (ended) {
      onRestart();
      return;
    }
    if (Date.parse(setup.expires_at) <= Date.now()) {
      setExpired(true);
      return;
    }
    const data = new FormData(event.currentTarget);
    enable.mutate({
      current_password: String(data.get("current_password")),
      code: String(data.get("code")).trim(),
    });
  };
  return (
    <div className="space-y-4">
      <ol className="list-decimal space-y-2 pl-6">
        <li>{t("account.two_factor.step_scan")}</li>
        <li>{t("account.two_factor.step_code")}</li>
      </ol>
      <QrCode text={setup.uri} label={t("account.two_factor.qr")} />
      <p>
        {t("account.two_factor.key")}{" "}
        <code className="break-all font-mono">{groups(setup.secret)}</code>
      </p>
      <form
        ref={form}
        className="max-w-md space-y-4"
        onSubmit={submit}
        noValidate
      >
        <Alert
          message={
            restartRefusal ??
            refusal?.message ??
            (ended ? t("account.two_factor.setup_ended") : undefined)
          }
        />
        <TextField
          label={t("auth.two_factor.code")}
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          required
          error={refusal?.fields.code}
        />
        <TextField
          label={t("account.password.current")}
          name="current_password"
          type="password"
          autoComplete="current-password"
          required
          error={refusal?.fields.current_password}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={enable.isPending}>
            {ended
              ? t("account.two_factor.restart")
              : t("account.two_factor.enable")}
          </Button>
          <Button type="button" onClick={onCancel}>
            {t("account.two_factor.cancel")}
          </Button>
        </div>
      </form>
    </div>
  );
}

/** Returns a key in groups of four characters, as an app shows them, to type. */
function groups(key: string): string {
  return key.replace(/(.{4})(?=.)/g, "$1 ");
}

/**
 * The recovery codes just made, which the page shows this once: the server
 * keeps only their hashes. enabled says that two-factor authentication was
 * just turned on, which leads back to next, the page that asked for it.
 */
function RecoveryCodes({
  codes,
  enabled,
  next,
  onDone,
}: {
  codes: string[];
  enabled: boolean;
  next?: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);
  // The codes show once the user's own press made them, in place of the
  // form whose button had the focus, which moves to them.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <div className="space-y-4">
      <Status
        message={
          enabled
            ? t("account.two_factor.enabled")
            : t("account.two_factor.regenerated")
        }
      />
      <h3 ref={heading} tabIndex={-1} className="font-semibold">
        {t("account.two_factor.codes_title")}
      </h3>
      <p>{t("account.two_factor.codes_intro")}</p>
      <ol
        className="grid max-w-md grid-cols-2 gap-2 font-mono"
        aria-label={t("account.two_factor.codes_title")}
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={onDone}>
          {t("account.two_factor.codes_saved")}
        </Button>
        {enabled && next !== undefined && (
          <Button onClick={() => navigate({ href: next })}>
            {t("account.two_factor.continue")}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The form of an action that needs the account's password alone: new
 * recovery codes, which it then shows, or turning two-factor authentication
 * off.
 */
function PasswordForm({
  action,
  onDone,
  onCancel,
}: {
  action: "regenerate" | "disable";
  onDone: (codes: string[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const session = useSuspenseQuery(sessionQuery).data;
  const form = useRef<HTMLFormElement>(null);
  const send = useMutation({
    mutationFn: async (current_password: string): Promise<string[]> => {
      if (action === "regenerate") {
        const answer = (
          await api.call("regenerateRecoveryCodes", {
            headers: csrfHeaders(session),
            body: { current_password },
          })
        ).body;
        client.setQueryData(accountQuery.queryKey, (held) =>
          held === undefined
            ? held
            : { ...held, two_factor: answer.two_factor },
        );
        return answer.recovery_codes;
      }
      await api.call("disableTwoFactor", {
        headers: csrfHeaders(session),
        body: { current_password },
      });
      await client.invalidateQueries({ queryKey: accountQuery.queryKey });
      return [];
    },
    onSuccess: onDone,
    // An account whose two-factor authentication was turned off elsewhere,
    // as by an instance admin, has no recovery codes to replace: the page
    // reads it again, which then says that it is off.
    onError: (error) => {
      if (twoFactorRequiredBy(error)) {
        void client.invalidateQueries({ queryKey: accountQuery.queryKey });
      }
    },
  });
  const refusal = refusalOf(send.error, t, passwordField, {
    two_factor_required: t("account.two_factor.off"),
  });
  useFocusRefusal(form, send.error);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    send.mutate(
      String(new FormData(event.currentTarget).get("current_password")),
    );
  };
  return (
    <form
      ref={form}
      className="max-w-md space-y-4"
      onSubmit={submit}
      noValidate
    >
      <p>
        {action === "regenerate"
          ? t("account.two_factor.regenerate_intro")
          : t("account.two_factor.disable_intro")}
      </p>
      <Alert message={refusal?.message} />
      <TextField
        label={t("account.password.current")}
        name="current_password"
        type="password"
        autoComplete="current-password"
        required
        error={refusal?.fields.current_password}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant={action === "disable" ? "danger" : "primary"}
          disabled={send.isPending}
        >
          {action === "regenerate"
            ? t("account.two_factor.regenerate")
            : t("account.two_factor.disable")}
        </Button>
        <Button type="button" onClick={onCancel}>
          {t("account.two_factor.cancel")}
        </Button>
      </div>
    </form>
  );
}
