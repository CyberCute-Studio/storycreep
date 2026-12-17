import type { LoginBody } from "@storycreep/shared/api";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import {
  createFileRoute,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { instanceQuery } from "../api";
import { CodeStep } from "../auth/CodeStep";
import { refusalOf } from "../auth/refusal";
import { credentialsOf, SignInFields } from "../auth/SignInFields";
import {
  requireSignedOut,
  signIn,
  signInReturn,
  signInSearch,
} from "../auth/session";
import { type Challenge, challengeOf, completeSignIn } from "../auth/twoFactor";
import { Button } from "../ui/Button";
import { useFocusRefusal } from "../ui/Field";
import { Alert, Page, TextLink } from "../ui/Page";

export const Route = createFileRoute("/login")({
  validateSearch: signInSearch,
  // A page that has signed in since, as in another tab, goes where signing
  // in here would have, with the fragment, as a link's token, that it kept.
  beforeLoad: ({ context, location, search }) =>
    requireSignedOut(
      { context, location },
      signInReturn(search, location.hash),
    ),
  component: Login,
});

// Signing in (PRD FR-AUTH-02), which goes back to the page that sent the
// user here, with the fragment that it had, or else to the start page. An
// account with two-factor authentication (FR-AUTH-06) then asks for a code
// of its authenticator app, or a recovery code, before it is signed in.
function Login() {
  const { t } = useTranslation();
  const search = Route.useSearch();
  // The fragment of the page to go back to (signInFor).
  const hash = useLocation({ select: (location) => location.hash });
  const navigate = useNavigate();
  const client = useQueryClient();
  const instance = useSuspenseQuery(instanceQuery).data;
  const form = useRef<HTMLFormElement>(null);
  // The second step of the sign-in, once the password has matched an
  // account with two-factor authentication.
  const [challenge, setChallenge] = useState<Challenge>();
  // Whether the second step ended without a session, as after too many
  // wrong codes, which the password's step then says.
  const [ended, setEnded] = useState(false);
  // The email address last sent, which the password's step shows again
  // once the second step leads back to it.
  const [email, setEmail] = useState<string>();
  // The user's own press that led back from the second step, as its Back,
  // or a code that found the step ended, after which the focus moves to the
  // password's form, whose field the second step's took the place of.
  const [returned, setReturned] = useState<object>();
  const back = () => navigate({ href: signInReturn(search, hash) });
  const login = useMutation({
    mutationFn: (credentials: LoginBody) => signIn(client, credentials),
    onMutate: (credentials) => {
      setEnded(false);
      setEmail(credentials.email);
    },
    onSuccess: back,
    onError: (error) => setChallenge(challengeOf(error)),
  });
  const refusal = challengeOf(login.error)
    ? undefined
    : refusalOf(login.error, t);
  useFocusRefusal(form, login.error ?? returned);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    login.mutate(credentialsOf(new FormData(event.currentTarget)));
  };
  if (challenge !== undefined) {
    return (
      <Page title={t("login.title")}>
        <CodeStep
          complete={(code) => completeSignIn(client, challenge, code)}
          onDone={back}
          onEnded={(byServer) => {
            setChallenge(undefined);
            setEnded(byServer);
            setReturned({});
            login.reset();
          }}
          submitLabel={t("login.submit")}
        />
      </Page>
    );
  }
  return (
    <Page title={t("login.title")}>
      <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
        <Alert
          message={
            refusal?.message ??
            (ended ? t("auth.two_factor.step_ended") : undefined)
          }
        />
        <SignInFields email={email} />
        <Button type="submit" variant="primary" disabled={login.isPending}>
          {t("login.submit")}
        </Button>
      </form>
      <p>
        <TextLink to="/forgot-password">{t("login.forgot_password")}</TextLink>
      </p>
      {instance.signup_policy === "open" && (
        <p>
          {t("login.no_account")}{" "}
          <TextLink to="/signup">{t("login.sign_up")}</TextLink>
        </p>
      )}
    </Page>
  );
}
