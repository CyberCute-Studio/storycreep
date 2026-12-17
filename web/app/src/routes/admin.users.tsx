import type { AdminUserBody, LinkBody } from "@storycreep/shared/api";
import { formatDateTime, formatRelativeTime } from "@storycreep/shared/i18n";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Dialog } from "radix-ui";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmedButton,
  definedOf,
  ListSearch,
  statusLabel,
  tagClass,
} from "../admin/controls";
import {
  type AdminListSearch,
  adminUsersQuery,
  notFoundIfRefused,
  queryOf,
  readAdminAgain,
  statusOf,
} from "../admin/queries";
import {
  accountQuery,
  api,
  instanceQuery,
  notFoundBy,
  sessionQuery,
} from "../api";
import { soleOwnerOf } from "../auth/DeleteAccount";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { Button, MoreButton } from "../ui/Button";
import { CopyField } from "../ui/CopyField";
import { closesBy, DialogFrame, focusBackTo } from "../ui/Dialog";
import { Alert, Page, RefusalAlert, Status, textLink } from "../ui/Page";

export const Route = createFileRoute("/admin/users")({
  validateSearch: (search: Record<string, unknown>): AdminListSearch => ({
    query: queryOf(search.query),
    status: statusOf(search.status),
  }),
  component: Users,
});

/** A link that an instance admin takes for an account: one that resets its password, or verifies its address. */
type LinkKind = "reset" | "verify";

/** A link that the page shows, which the server keeps no copy of. */
interface ShownLink extends LinkBody {
  kind: LinkKind;
  user: AdminUserBody;
  /** The control that the link was asked for from, which gets the focus back. */
  opener: HTMLElement;
}

// The instance's accounts (PRD FR-ADMIN-03), a page at a time, which the
// search narrows by their names and addresses, and by their status: each
// with when it registered, when its session was last used, or that it holds
// none, as once it signed out, which says nothing of whether it was ever
// used, and its suspension and its deletion, which the instance admin makes,
// lifts, and cancels. On an instance that sends no email, each active
// account offers the links that reset its password and verify its address,
// which only this area gives out (FR-AUTH-03 AC5), to give the account's
// user.
function Users() {
  const { t } = useTranslation();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const instance = useSuspenseQuery(instanceQuery).data;
  const list = useInfiniteQuery(adminUsersQuery(search));
  notFoundIfRefused(list.error);
  const users = list.data?.pages.flatMap((page) => page.items) ?? [];
  // What the latest change did is the page's to say, rather than its
  // item's, which the change may take from the list, as a suspension does
  // from the list of the active accounts.
  const [done, setDone] = useState<string>();
  // So is a link, which stays, with the link that the server keeps no copy
  // of, whatever becomes of the list behind it.
  const [shown, setShown] = useState<ShownLink>();
  return (
    <Page title={t("admin_users.title")} width="wide">
      <p>{t("admin_users.intro")}</p>
      {!instance.email_configured && <p>{t("admin_users.links_intro")}</p>}
      <ListSearch
        search={search}
        label={t("admin_users.search")}
        onSearch={(next) => {
          setDone(undefined);
          void navigate({ search: definedOf(next) });
        }}
      />
      <Status message={done} />
      <RefusalAlert refusal={refusalOf(list.error, t)} />
      {list.isSuccess && users.length === 0 && (
        <p className="text-fg-muted">{t("admin_users.none")}</p>
      )}
      <ul className="space-y-3" aria-label={t("admin_users.list")}>
        {users.map((user) => (
          <UserItem
            key={user.id}
            user={user}
            links={!instance.email_configured}
            onDone={setDone}
            onLink={setShown}
          />
        ))}
      </ul>
      <MoreButton list={list}>{t("admin_users.more")}</MoreButton>
      {shown !== undefined && (
        <LinkDialog shown={shown} onClose={() => setShown(undefined)} />
      )}
    </Page>
  );
}

function UserItem({
  user,
  links,
  onDone,
  onLink,
}: {
  user: AdminUserBody;
  /** Whether the item offers the account's links, as where the instance sends no email. */
  links: boolean;
  /** Says what a change of the account did. */
  onDone: (message: string) => void;
  onLink: (shown: ShownLink) => void;
}) {
  const { t, i18n } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const nameId = useId();
  const emailId = useId();
  const locale = i18n.language;
  const name = user.display_name;
  // The admin's own account is not theirs to suspend or delete here, which
  // would lock them out of the area that undoes it (own_account).
  const own = session?.user_id === user.id;
  const changed = (message: string) => {
    onDone(message);
    return readAdminAgain(client);
  };
  const ownMessages = { own_account: t("admin_users.own_account") };
  const suspend = useMutation({
    mutationFn: async () =>
      (
        await api.call("suspendUser", {
          path: { user_id: user.id },
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: () => changed(t("admin_users.suspended", { name })),
  });
  const unsuspend = useMutation({
    mutationFn: async () =>
      (
        await api.call("unsuspendUser", {
          path: { user_id: user.id },
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: () => changed(t("admin_users.unsuspended", { name })),
  });
  const remove = useMutation({
    mutationFn: async () =>
      (
        await api.call("deleteUser", {
          path: { user_id: user.id },
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: (deletion) =>
      changed(
        t("admin_users.deleted", {
          name,
          count: deletion.workspaces?.length ?? 0,
        }),
      ),
  });
  // Turning off the account's two-factor authentication, for a user who
  // lost both their authenticator app and their recovery codes (PRD
  // FR-AUTH-06), which the admin may do of their own too.
  const resetTwoFactor = useMutation({
    mutationFn: async () =>
      (
        await api.call("resetUserTwoFactor", {
          path: { user_id: user.id },
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: async () => {
      // The admin's own account, whose pages show its two-factor
      // authentication, as its Security page, and the workspaces that
      // require it, then read it again.
      if (own) {
        await client.invalidateQueries({ queryKey: accountQuery.queryKey });
      }
      return changed(t("admin_users.two_factor_reset", { name }));
    },
  });
  const restore = useMutation({
    mutationFn: async () =>
      (
        await api.call("restoreUser", {
          path: { user_id: user.id },
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: (restored) =>
      changed(
        t("admin_users.restored", {
          name,
          count: restored.workspaces?.length ?? 0,
        }),
      ),
  });
  const link = useMutation({
    mutationFn: async ({ kind }: { kind: LinkKind; opener: HTMLElement }) => {
      const input = {
        headers: csrfHeaders(session),
        body: { email: user.email },
      };
      return (
        await (kind === "reset"
          ? api.call("issuePasswordResetLink", input)
          : api.call("issueVerificationLink", input))
      ).body;
    },
    onSuccess: (made, { kind, opener }) =>
      onLink({ ...made, kind, user, opener }),
  });
  // The workspaces that keep the account from its deletion, of which it is
  // the only owner, and which have other members, each of which the list of
  // workspaces finds by its slug, marked where an instance admin suspended
  // it.
  const blocking = soleOwnerOf(remove.error);
  const describedBy = `${nameId} ${emailId}`;
  const date = (at: string) => formatDateTime(locale, new Date(at));
  return (
    <li className="space-y-2 rounded-md border border-border p-4">
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <span id={nameId} className="break-words">
          {name}
        </span>
        <span className={tagClass}>{statusLabel(t, user.status)}</span>
        {user.instance_admin && (
          <span className={tagClass}>{t("admin_users.instance_admin")}</span>
        )}
        {own && <span className={tagClass}>{t("admin_users.you")}</span>}
      </p>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-fg-muted">{t("admin_users.email")}</dt>
        <dd id={emailId} className="break-all">
          {user.email}
        </dd>
        <dt className="text-fg-muted">{t("admin_users.verified")}</dt>
        <dd>
          {user.email_verified
            ? t("admin_users.verified_yes")
            : t("admin_users.verified_no")}
        </dd>
        <dt className="text-fg-muted">{t("admin_users.two_factor")}</dt>
        <dd>
          {user.two_factor
            ? t("admin_users.two_factor_on")
            : t("admin_users.two_factor_off")}
        </dd>
        <dt className="text-fg-muted">{t("admin_users.created")}</dt>
        <dd>{date(user.created_at)}</dd>
        <dt className="text-fg-muted">{t("admin_users.last_seen")}</dt>
        <dd>
          {user.last_seen_at === undefined ? (
            t("admin_users.no_session")
          ) : (
            <time dateTime={user.last_seen_at}>
              {formatRelativeTime(locale, new Date(user.last_seen_at))}
            </time>
          )}
        </dd>
        {user.suspended_at !== undefined && (
          <>
            <dt className="text-fg-muted">{t("admin_users.suspended_at")}</dt>
            <dd>{date(user.suspended_at)}</dd>
          </>
        )}
        {user.deleted_at !== undefined && (
          <>
            <dt className="text-fg-muted">{t("admin_users.deleted_at")}</dt>
            <dd>{date(user.deleted_at)}</dd>
          </>
        )}
        {user.hard_delete_after !== undefined && (
          <>
            <dt className="text-fg-muted">{t("admin_users.purged_at")}</dt>
            <dd>{date(user.hard_delete_after)}</dd>
          </>
        )}
      </dl>
      {own && user.status !== "pending_deletion" && (
        <p className="text-sm text-fg-muted">{t("admin_users.own_note")}</p>
      )}
      <Alert message={refusalOf(unsuspend.error, t)?.message} />
      {/* A deletion whose grace period ended meanwhile, or that was
          cancelled elsewhere, is no longer found, and can no longer be
          cancelled. */}
      <Alert message={refusalOf(restore.error, t)?.message} />
      <Alert
        message={
          refusalOf(link.error, t, undefined, {
            email_configured: t("admin_users.email_configured"),
          })?.message
        }
      />
      <div className="flex flex-wrap gap-2">
        {user.status === "pending_deletion" ? (
          <Button
            aria-describedby={describedBy}
            disabled={restore.isPending || notFoundBy(restore.error)}
            onClick={() => restore.mutate()}
          >
            {t("admin_users.restore")}
          </Button>
        ) : (
          <>
            {links && user.status === "active" && (
              <>
                <Button
                  aria-describedby={describedBy}
                  disabled={link.isPending}
                  onClick={(event) =>
                    link.mutate({
                      kind: "reset",
                      opener: event.currentTarget,
                    })
                  }
                >
                  {t("admin_users.reset_link")}
                </Button>
                {!user.email_verified && (
                  <Button
                    aria-describedby={describedBy}
                    disabled={link.isPending}
                    onClick={(event) =>
                      link.mutate({
                        kind: "verify",
                        opener: event.currentTarget,
                      })
                    }
                  >
                    {t("admin_users.verify_link")}
                  </Button>
                )}
              </>
            )}
            {!own && user.status === "suspended" && (
              <Button
                aria-describedby={describedBy}
                disabled={unsuspend.isPending}
                onClick={() => unsuspend.mutate()}
              >
                {t("admin_users.unsuspend")}
              </Button>
            )}
            {user.two_factor && (
              <ConfirmedButton
                label={t("admin_users.two_factor_reset_action")}
                describedBy={describedBy}
                title={t("admin_users.two_factor_reset_title", { name })}
                description={t("admin_users.two_factor_reset_body")}
                confirm={t("admin_users.two_factor_reset_confirm")}
                request={resetTwoFactor}
                onConfirm={(close) =>
                  resetTwoFactor.mutate(undefined, { onSuccess: close })
                }
                refusal={
                  <Alert
                    message={refusalOf(resetTwoFactor.error, t)?.message}
                  />
                }
              />
            )}
            {!own && user.status === "active" && (
              <ConfirmedButton
                label={t("admin_users.suspend")}
                describedBy={describedBy}
                title={t("admin_users.suspend_title", { name })}
                description={t("admin_users.suspend_body")}
                confirm={t("admin_users.suspend_confirm")}
                request={suspend}
                onConfirm={(close) =>
                  suspend.mutate(undefined, { onSuccess: close })
                }
                refusal={
                  <Alert
                    message={
                      refusalOf(suspend.error, t, undefined, ownMessages)
                        ?.message
                    }
                  />
                }
              />
            )}
            {!own && (
              <ConfirmedButton
                label={t("admin_users.delete")}
                describedBy={describedBy}
                title={t("admin_users.delete_title", { name })}
                description={t("admin_users.delete_body")}
                confirm={t("admin_users.delete_confirm")}
                request={remove}
                onConfirm={(close) =>
                  remove.mutate(undefined, { onSuccess: close })
                }
                refusal={
                  <>
                    <Alert
                      message={
                        refusalOf(remove.error, t, undefined, {
                          ...ownMessages,
                          sole_owner: t("admin_users.sole_owner", { name }),
                        })?.message
                      }
                    />
                    {blocking.length > 0 && (
                      <ul
                        className="list-disc space-y-1 ps-6"
                        aria-label={t("admin_users.sole_owner_list")}
                      >
                        {blocking.map((w) => (
                          <li key={w.id} className="break-words">
                            <Link
                              to="/admin/workspaces"
                              search={{ query: w.slug }}
                              className={textLink}
                            >
                              {w.name}
                            </Link>
                            {/* One that an instance admin suspended, which
                                its owners cannot reach to hand it over. */}
                            {w.suspended && (
                              <span className={`ms-2 ${tagClass}`}>
                                {statusLabel(t, "suspended")}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                }
              />
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** The dialog of a link that the admin took for an account, to copy and give its user. */
function LinkDialog({
  shown,
  onClose,
}: {
  shown: ShownLink;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const name = shown.user.display_name;
  const intro = {
    email: shown.user.email,
    until: formatDateTime(i18n.language, new Date(shown.expires_at)),
  };
  return (
    <Dialog.Root open onOpenChange={closesBy(onClose)}>
      <DialogFrame
        title={
          shown.kind === "reset"
            ? t("admin_users.reset_title", { name })
            : t("admin_users.verify_title", { name })
        }
        closesOutside={false}
        onCloseAutoFocus={focusBackTo(shown.opener)}
      >
        <p>
          {shown.kind === "reset"
            ? t("admin_users.reset_intro", intro)
            : t("admin_users.verify_intro", intro)}
        </p>
        <CopyField
          label={t("admin_users.link")}
          value={shown.url}
          messages={{
            copy: t("admin_users.copy"),
            copied: t("admin_users.copied"),
            failed: t("admin_users.copy_failed"),
          }}
        >
          <Button variant="primary" onClick={onClose}>
            {t("admin_users.done")}
          </Button>
        </CopyField>
      </DialogFrame>
    </Dialog.Root>
  );
}
