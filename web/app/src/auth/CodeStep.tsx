// The second step of signing in to an account with two-factor
// authentication (PRD FR-AUTH-06): a code of the account's authenticator
// app, or one of its recovery codes, which the sign-in screen and an
// invitation's page, which signs in to accept it, share.

import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/Button";
import { TextField, useFocusRefusal } from "../ui/Field";
import { Alert } from "../ui/Page";
import { refusalOf } from "./refusal";
import { endedStep } from "./twoFactor";

/**
 * The form of a code, which complete sends, and which then calls onDone
 * with what complete resolved to. A step that has ended, as after 5 wrong
 * codes, its 5 minutes, or a change of the account's credentials, calls
 * onEnded, which leads back to the password, as does the form's own button.
 * The field takes focus once it shows, as the step replaces the password's.
 */
export function CodeStep<T>({
  complete,
  onDone,
  onEnded,
  submitLabel,
}: {
  complete: (code: string) => Promise<T>;
  onDone: (done: T) => void;
  onEnded: (ended: boolean) => void;
  submitLabel: string;
}) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const send = useMutation({
    mutationFn: complete,
    onSuccess: onDone,
    onError: (error) => {
      if (endedStep(error)) {
        onEnded(true);
      }
    },
  });
  const refusal = refusalOf(send.error, t, undefined, {
    invalid_credentials: t("auth.two_factor.wrong_code"),
  });
  useFocusRefusal(form, send.error);
  useEffect(() => {
    field.current?.focus();
  }, []);
  // Whether the form was sent without a code, which it does not send on, as
  // the server would count it as a wrong one.
  const [missing, setMissing] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    setMissing(code === "");
    if (code === "") {
      field.current?.focus();
      return;
    }
    send.mutate(code);
  };
  return (
    <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
      <p>{t("auth.two_factor.prompt")}</p>
      <Alert message={refusal?.message} />
      <TextField
        ref={field}
        label={t("auth.two_factor.code")}
        hint={t("auth.two_factor.code_hint")}
        name="code"
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
        required
        error={missing ? t("auth.two_factor.code_missing") : undefined}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={send.isPending}>
          {submitLabel}
        </Button>
        <Button type="button" onClick={() => onEnded(false)}>
          {t("auth.two_factor.back")}
        </Button>
      </div>
    </form>
  );
}
