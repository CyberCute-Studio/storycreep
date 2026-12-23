import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { bodyField } from "../auth/forms";
import { useFragmentToken } from "../auth/fragment";
import { type Refusal, refusalOf } from "../auth/refusal";
import type { Player } from "../playtest/player";
import {
  feedbackResumesIn,
  leaveFeedback,
  linkRefusedBy,
  openPlaytest,
  passwordRefusedBy,
  playtestQuery,
  unplayableBy,
} from "../playtest/queries";
import { Button } from "../ui/Button";
import { TextAreaField, TextField, useFocusRefusal } from "../ui/Field";
import { Alert, Page, Status } from "../ui/Page";

export const Route = createFileRoute("/playtest")({
  component: PlaytestPage,
});

// The page of a playtest link (PRD FR-PLAY-07, plan item 135, note N149),
// whose token is in the URL's fragment, and which needs no account: it reads
// the release that the link opens, with the password that the link asks for,
// if it does, plays it, as a game would, and leaves what its tester writes as
// a comment of the project. Revoking the link ends no play that has begun,
// which asks nothing of the server, but the feedback and the next load.
function PlaytestPage() {
  const { t } = useTranslation();
  const token = useFragmentToken();
  if (token === undefined) {
    return (
      <Page title={t("playtest.title")}>
        <p>{t("playtest.no_token")}</p>
      </Page>
    );
  }
  // Another link opened in the same page, whose fragment alone changes, is
  // another playtest.
  return <PlaytestOf key={token} token={token} />;
}

function PlaytestOf({ token }: { token: string }) {
  const { t } = useTranslation();
  const lookup = useQuery(playtestQuery(token));
  // Whether the tester opened the release here, with its password.
  const [opened, setOpened] = useState(false);
  if (lookup.isPending) {
    return (
      <Page title={t("playtest.title")}>
        <Status message={t("playtest.loading")} />
      </Page>
    );
  }
  if (lookup.isError) {
    return (
      <Page title={t("playtest.title")}>
        <Alert message={openRefusal(lookup.error, t).message} />
        {!linkRefusedBy(lookup.error) && !unplayableBy(lookup.error) && (
          <Button onClick={() => void lookup.refetch()}>
            {t("playtest.try_again")}
          </Button>
        )}
      </Page>
    );
  }
  if (lookup.data === "password") {
    return <PasswordStep token={token} onOpened={() => setOpened(true)} />;
  }
  return <Playing token={token} opened={opened} {...lookup.data} />;
}

const passwordField = bodyField("password");

/** Returns what the page says of error, why the link's release was not opened, in the page's own words for a link that does not work, for a wrong password, and for a release that it cannot play. */
function openRefusal(error: Error, t: TFunction): Refusal {
  if (linkRefusedBy(error)) {
    return { message: t("playtest.error.link"), fields: {} };
  }
  if (passwordRefusedBy(error)) {
    return { fields: { password: t("playtest.error.password") } };
  }
  if (unplayableBy(error)) {
    return { message: t("playtest.error.unplayable"), fields: {} };
  }
  return refusalOf(error, t, passwordField);
}

/** The step of a link that asks for a password, which opens its release. */
function PasswordStep({
  token,
  onOpened,
}: {
  token: string;
  onOpened: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const open = useMutation({
    mutationFn: (password: string) => openPlaytest(token, password),
    onSuccess: (playtest) => {
      onOpened();
      client.setQueryData(playtestQuery(token).queryKey, playtest);
    },
  });
  const refusal = open.error === null ? undefined : openRefusal(open.error, t);
  useFocusRefusal(form, open.error);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    open.mutate(String(new FormData(event.currentTarget).get("password")));
  };
  return (
    <Page title={t("playtest.title")}>
      <p>{t("playtest.password_intro")}</p>
      <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
        <Alert message={refusal?.message} />
        <TextField
          label={t("playtest.password")}
          name="password"
          type="password"
          // The link's, and no account's, which a password manager would
          // offer in its place.
          autoComplete="off"
          required
          error={refusal?.fields.password}
        />
        <Button type="submit" variant="primary" disabled={open.isPending}>
          {t("playtest.open")}
        </Button>
        <Status message={open.isPending ? t("playtest.loading") : undefined} />
      </form>
    </Page>
  );
}

/** The release that the tester plays, and the form of their feedback. */
function Playing({
  token,
  opened,
  player,
  password,
}: {
  token: string;
  /** Whether it follows the password's step, whose form has gone. */
  opened: boolean;
  player: Player;
  password: string | undefined;
}) {
  const { t } = useTranslation();
  return (
    <Page title={player.project} width="wide">
      <p className="text-fg-muted">
        {t("playtest.intro", { version: player.version })}
      </p>
      <SceneView player={player} opened={opened} />
      <FeedbackForm token={token} player={player} password={password} />
    </Page>
  );
}

/** Where the flow is: who speaks, the text, the choices, and why it goes on no further, if it does not. */
function SceneView({ player, opened }: { player: Player; opened: boolean }) {
  const { t } = useTranslation();
  const { scene, back, turn } = useStore(player.store);
  const current = useRef<HTMLElement>(null);
  const id = useId();
  // After a turn, the choice pressed is gone, and the scene that it led to
  // takes the focus, so that a screen reader says it, and the next Tab goes
  // on from it, as the first does once the password has opened the release,
  // whose form is gone too: but not as the page shows the first unasked, or
  // shows itself anew.
  const shown = useRef(opened ? undefined : turn);
  useEffect(() => {
    if (shown.current !== turn) {
      shown.current = turn;
      current.current?.focus();
    }
  }, [turn]);
  if (scene.node === "") {
    return <Alert message={t("playtest.no_start")} />;
  }
  const described = [
    ...(scene.speaker === "" ? [] : [`${id}-speaker`]),
    `${id}-text`,
    ...(scene.ended === undefined ? [] : [`${id}-ended`]),
    ...(scene.halted ? [`${id}-halted`] : []),
  ].join(" ");
  return (
    <div className="space-y-4">
      <section
        ref={current}
        tabIndex={-1}
        aria-label={t("playtest.scene")}
        aria-describedby={described}
        className="space-y-2 rounded-md border border-border p-4"
      >
        {scene.speaker !== "" && (
          <p id={`${id}-speaker`} className="font-semibold break-words">
            {scene.speaker}
          </p>
        )}
        <p id={`${id}-text`} className="break-words whitespace-pre-line">
          {scene.text}
        </p>
        {scene.ended !== undefined && (
          <p id={`${id}-ended`} className="font-medium">
            {scene.ended === "ending"
              ? t("playtest.ended")
              : t("playtest.stuck")}
          </p>
        )}
      </section>
      {scene.halted && (
        // The scene that takes the focus is described by it, since a live
        // region that comes with its message may not be read.
        <div id={`${id}-halted`}>
          <Alert message={t("playtest.halted")} />
        </div>
      )}
      {!scene.halted && scene.choices.length > 0 && (
        <section aria-label={t("play.choices")}>
          <ul className="space-y-2">
            {scene.choices.map((c) => (
              <li key={c.id}>
                <Button
                  onClick={() => player.choose(c.id)}
                  className="w-full justify-start py-2 text-left whitespace-pre-line"
                >
                  {c.text === "" ? t("play.continue") : c.text}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!back} onClick={() => player.stepBack()}>
          {t("play.step_back")}
        </Button>
        <Button onClick={() => player.startAgain()}>
          {t("playtest.start_again")}
        </Button>
      </div>
    </div>
  );
}

const feedbackField = bodyField("body", "tester_name");

/**
 * The form of what the tester writes of where they are, which becomes a
 * comment on that node. It keeps the text that the server refused, as of a
 * link revoked meanwhile, for the tester to send another way, and the name
 * that they gave for what they write next, both with the player, and so what
 * became of what they sent, so that a page that shows itself anew while it is
 * on its way neither offers to send it again nor leaves its answer unsaid.
 */
function FeedbackForm({
  token,
  player,
  password,
}: {
  token: string;
  player: Player;
  password: string | undefined;
}) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const draft = player.feedback;
  const { text, name, sending } = useStore(draft);
  const pending = sending.status === "pending";
  const error = sending.status === "refused" ? sending.error : undefined;
  // These run whether or not the form that sent it is on the page still.
  const send = useMutation({
    mutationFn: leaveFeedback,
    onMutate: () => draft.setState({ sending: { status: "pending" } }),
    onSuccess: () => draft.setState({ text: "", sending: { status: "sent" } }),
    onError: (refused) =>
      draft.setState({ sending: { status: "refused", error: refused } }),
  });
  const minutes = feedbackResumesIn(error);
  const refusal = refusalOf(error, t, feedbackField, {
    ...(minutes !== undefined && {
      rate_limited: t("playtest.error.feedback_full", { minutes }),
    }),
    playtest_link_invalid: t("playtest.error.feedback_link"),
    playtest_password_required: t("playtest.error.feedback_link"),
    playtest_feedback_closed: t("playtest.error.feedback_closed"),
  });
  // A page that shows itself anew says again why the last was refused, without
  // taking the focus for it.
  const [saidBefore] = useState(error);
  useFocusRefusal(form, error === saidBefore ? undefined : error);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { node } = player.store.getState().scene;
    send.mutate({
      token,
      body: text,
      ...(password === undefined ? {} : { password }),
      ...(name.trim() === "" ? {} : { tester_name: name.trim() }),
      ...(node === "" ? {} : { node_id: node }),
    });
  };
  return (
    <section
      className="space-y-4 border-t border-border pt-6"
      aria-labelledby="playtest-feedback"
    >
      <h2 id="playtest-feedback" className="text-lg font-semibold">
        {t("playtest.feedback")}
      </h2>
      <p>{t("playtest.feedback_intro")}</p>
      <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
        <Alert message={refusal?.message} />
        <TextAreaField
          label={t("playtest.feedback_text")}
          name="body"
          rows={4}
          required
          value={text}
          // What was said of the feedback sent before is not of this one.
          onChange={(event) =>
            draft.setState({
              text: event.currentTarget.value,
              ...(sending.status === "sent" && {
                sending: { status: "none" },
              }),
            })
          }
          readOnly={pending}
          error={refusal?.fields.body}
        />
        <TextField
          label={t("playtest.your_name")}
          hint={t("playtest.your_name_hint")}
          name="name"
          autoComplete="nickname"
          value={name}
          onChange={(event) =>
            draft.setState({ name: event.currentTarget.value })
          }
          error={refusal?.fields.tester_name}
        />
        <Button type="submit" variant="primary" disabled={pending}>
          {t("playtest.send")}
        </Button>
        <Status
          message={sending.status === "sent" ? t("playtest.sent") : undefined}
        />
      </form>
    </section>
  );
}
