// The playtest links of a project, on the page of its releases (PRD
// FR-PLAY-07, plan item 135, note N151): the list of those that are not
// revoked, whoever made them, each with the button that revokes it, and the
// dialog that makes one to a release, and shows its URL, once.

import type {
  CreatedPlaytestLinkBody,
  CreatePlaytestLinkInputBody,
  PlaytestLinkBody,
  Snapshot,
} from "@storycreep/shared/api";
import { formatDateTime } from "@storycreep/shared/i18n";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { AlertDialog, Dialog } from "radix-ui";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { sessionQuery } from "../api";
import { bodyField } from "../auth/forms";
import { refusalOf } from "../auth/refusal";
import { ReadingNote } from "../offline/OfflinePages";
import { Button, MoreButton } from "../ui/Button";
import { CopyField } from "../ui/CopyField";
import {
  ConfirmButtons,
  ConfirmFrame,
  closesUnlessPending,
  DialogFrame,
  FormButtons,
} from "../ui/Dialog";
import { SelectField, TextField, useFocusRefusal } from "../ui/Field";
import { Alert, Status } from "../ui/Page";
import {
  makePlaytestLink,
  playtestLinksQuery,
  readPlaytestLinksAgain,
  revokePlaytestLink,
} from "./queries";

/** How long a new link lasts, in days, which the server allows up to 90 of. */
const lifetimes = [1, 7, 30, 90] as const;

/** The fewest characters of a link's password, as the server has it. */
const minPlaytestPassword = 8;

/** The section of the project's playtest links, for those who manage them. */
export function PlaytestLinks({
  projectId,
  makes,
}: {
  projectId: string;
  /** Whether the user may make a link now (makesPlaytests), which the section then says how to. */
  makes: boolean;
}) {
  const { t } = useTranslation();
  const list = useInfiniteQuery(playtestLinksQuery(projectId));
  const links = list.data?.pages.flatMap((page) => page.items) ?? [];
  const titleId = useId();
  // The link that was revoked last, whose item is gone.
  const [revoked, setRevoked] = useState<PlaytestLinkBody>();
  return (
    <section className="space-y-3" aria-labelledby={titleId}>
      <h2 id={titleId} className="text-lg font-semibold">
        {t("playtest.links.title")}
      </h2>
      <Alert message={refusalOf(list.error, t)?.message} />
      <Status
        message={
          revoked === undefined
            ? undefined
            : t("playtest.links.revoked", { name: revoked.name })
        }
        // Two links may have one name, and so one text.
        of={revoked?.id}
      />
      {list.isPending && <ReadingNote reading={t("playtest.links.loading")} />}
      {list.isSuccess && links.length === 0 && (
        <p className="text-fg-muted">
          {t("playtest.links.none")}
          {makes && ` ${t("playtest.links.none_make")}`}
        </p>
      )}
      {links.length > 0 && (
        <ul className="space-y-3" aria-labelledby={titleId}>
          {links.map((link) => (
            <LinkItem
              key={link.id}
              projectId={projectId}
              link={link}
              // Cleared as another is revoked, so that the live region says
              // that one, of the same name too, as a change.
              onRevoking={() => setRevoked(undefined)}
              onRevoked={() => setRevoked(link)}
            />
          ))}
        </ul>
      )}
      <MoreButton list={list}>{t("playtest.links.more")}</MoreButton>
    </section>
  );
}

function LinkItem({
  projectId,
  link,
  onRevoking,
  onRevoked,
}: {
  projectId: string;
  link: PlaytestLinkBody;
  /** Forgets what was said of the link revoked before. */
  onRevoking: () => void;
  /** Says that the link was revoked, once its item has gone from the list. */
  onRevoked: () => void;
}) {
  const { t, i18n } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const nameId = useId();
  const [confirming, setConfirming] = useState(false);
  const revoke = useMutation({
    mutationFn: () => revokePlaytestLink(projectId, link.id, session),
    onMutate: onRevoking,
    onSuccess: async () => {
      setConfirming(false);
      await readPlaytestLinksAgain(client, projectId);
      onRevoked();
    },
  });
  // A refusal of not_found is of the project, not of the link
  // (revokePlaytestLink).
  const refusal = refusalOf(revoke.error, t, undefined, {
    not_found: t("playtest.links.error.project_not_found"),
  });
  const expires = formatDateTime(i18n.language, new Date(link.expires_at));
  return (
    <li className="space-y-2 rounded-md border border-border p-4">
      <p id={nameId} className="font-medium break-words">
        {t("playtest.links.item", { name: link.name, version: link.version })}
      </p>
      <p className="break-words text-fg-muted">
        {t("playtest.links.made", {
          name: link.created_by.display_name,
          at: formatDateTime(i18n.language, new Date(link.created_at)),
        })}
      </p>
      <p className="text-fg-muted">
        {link.expired
          ? t("playtest.links.expired", { at: expires })
          : link.works
            ? t("playtest.links.expires", { at: expires })
            : t("playtest.links.stopped")}
        {link.has_password && ` ${t("playtest.links.has_password")}`}
      </p>
      <AlertDialog.Root
        open={confirming}
        onOpenChange={closesUnlessPending(setConfirming, revoke)}
      >
        <AlertDialog.Trigger asChild>
          <Button variant="danger" aria-describedby={nameId}>
            {t("playtest.links.revoke")}
          </Button>
        </AlertDialog.Trigger>
        <ConfirmFrame
          title={t("playtest.links.revoke_title", { name: link.name })}
          description={t("playtest.links.revoke_body")}
        >
          <Alert message={refusal?.message} />
          <ConfirmButtons
            cancel={t("playtest.links.cancel")}
            confirm={t("playtest.links.revoke")}
            pending={revoke.isPending}
            onConfirm={() => revoke.mutate()}
          />
        </ConfirmFrame>
      </AlertDialog.Root>
    </li>
  );
}

const linkField = bodyField("name", "expires_in_days", "password");

/**
 * The button that opens the dialog that makes a playtest link to a ready
 * release, which then shows the link's URL: the URL goes with the dialog,
 * and is never shown again. A dialog that is open stays so once offered no
 * longer holds, as when another member archives the project meanwhile, so
 * that the URL that it shows is not lost, and the server's refusal says why
 * no link is made.
 */
export function MakePlaytestLink({
  projectId,
  release,
  offered,
}: {
  projectId: string;
  release: Pick<Snapshot, "id" | "version">;
  /** Whether the user may make a link to the release now (makesPlaytests). */
  offered: boolean;
}) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const make = useMutation({
    mutationFn: (body: CreatePlaytestLinkInputBody) =>
      makePlaytestLink(projectId, body, session),
    // The URL shows at once, while the list is read again.
    onSuccess: () => {
      void readPlaytestLinksAgain(client, projectId);
    },
  });
  // Closing it, by Done too, forgets the link that it made, with its URL.
  const onOpenChange = closesUnlessPending(setOpen, make);
  const refusal = refusalOf(make.error, t, linkField);
  useFocusRefusal(form, make.error);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password"));
    make.mutate({
      snapshot_id: release.id,
      name: String(data.get("name")).trim(),
      expires_in_days: Number(data.get("lifetime")),
      ...(password === "" ? {} : { password }),
    });
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {offered && (
        <Dialog.Trigger asChild>
          <Button
            aria-label={t("playtest.links.make_of", {
              version: release.version,
            })}
          >
            {t("playtest.links.make")}
          </Button>
        </Dialog.Trigger>
      )}
      <DialogFrame
        title={t("playtest.links.make_title", { version: release.version })}
        description={
          make.isSuccess ? undefined : t("playtest.links.make_intro")
        }
        closesOutside={!make.isSuccess}
      >
        {make.isSuccess ? (
          <MadeLink made={make.data} onDone={() => onOpenChange(false)} />
        ) : (
          <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
            <Alert message={refusal?.message} />
            <TextField
              label={t("playtest.links.name")}
              hint={t("playtest.links.name_hint")}
              name="name"
              autoComplete="off"
              required
              error={refusal?.fields.name}
            />
            <SelectField
              label={t("playtest.links.lifetime")}
              name="lifetime"
              defaultValue="7"
              error={refusal?.fields.expires_in_days}
            >
              {lifetimes.map((days) => (
                <option key={days} value={days}>
                  {t("playtest.links.lifetime_days", { count: days })}
                </option>
              ))}
            </SelectField>
            <TextField
              label={t("playtest.links.password")}
              hint={t("playtest.links.password_hint", {
                min: minPlaytestPassword,
              })}
              name="password"
              // Shown as it is typed, since its author gives it to the
              // testers, and no answer ever holds it.
              type="text"
              autoComplete="off"
              spellCheck={false}
              error={refusal?.fields.password}
            />
            <FormButtons
              cancel={t("playtest.links.cancel")}
              submit={t("playtest.links.make_submit")}
              pending={make.isPending}
            />
          </form>
        )}
      </DialogFrame>
    </Dialog.Root>
  );
}

/** The URL of a link that was just made, which no answer holds again. */
function MadeLink({
  made,
  onDone,
}: {
  made: CreatedPlaytestLinkBody;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-4">
      <p>
        {t("playtest.links.made_intro", { name: made.link.name })}
        {made.link.has_password && ` ${t("playtest.links.made_password")}`}
      </p>
      <CopyField
        label={t("playtest.links.url")}
        value={made.url}
        messages={{
          copy: t("playtest.links.copy"),
          copied: t("playtest.links.copied"),
          failed: t("playtest.links.copy_failed"),
        }}
      >
        <Button variant="primary" onClick={onDone}>
          {t("playtest.links.done")}
        </Button>
      </CopyField>
    </div>
  );
}
