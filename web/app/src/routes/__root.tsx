import { NetworkError } from "@storycreep/shared/api";
import { useQuery } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { accountQuery, instanceQuery, sessionQuery } from "../api";
import { loadSessionState } from "../auth/session";
import { applyLocale } from "../i18n";
import { demoRoutes, offlineRoutes } from "../offline/OfflinePages";
import { online } from "../offline/online";
import type { RouterContext } from "../router";
import { NotFound } from "../shell/NotFound";
import { RouteError } from "../shell/RouteError";
import { Shell } from "../shell/Shell";

export const Route = createRootRouteWithContext<RouterContext>()({
  // Every page needs to know what the instance offers and whether it is
  // signed in, and is shown in the locale that the user prefers, before it
  // shows anything (PRD FR-I18N-02). An instance whose first-run setup is
  // pending has no account to sign in to, so every page leads to setup
  // (FR-ADMIN-02).
  beforeLoad: async ({ context, location, matches }) => {
    const { instance, session, account } = await loadSessionState(
      context.queryClient,
    );
    applyLocale(context.i18n, {
      preference: account?.locale,
      instanceDefault: instance.default_locale,
    });
    if (instance.setup_pending && location.pathname !== "/setup") {
      throw redirect({ to: "/setup" });
    }
    // While the browser has no connection, a page that reads the server
    // alone says that it needs one (RouteError), before its loader would
    // wait for the connection (PRD FR-OFF-02, offlineRoutes).
    const shown = context.demo === undefined ? offlineRoutes : demoRoutes;
    if (!online() && !matches.some((m) => shown.has(m.routeId))) {
      throw new NetworkError(new Error("The page needs a connection."));
    }
    // The account that the page loaded for, or null if it loaded signed
    // out, which Root keys the page on.
    return { loadedFor: session?.user_id ?? null };
  },
  component: Root,
  notFoundComponent: NotFound,
  errorComponent: RouteError,
});

function Root() {
  useAccountLocale();
  // A page that loads again for another account, or for none, as once
  // another tab has signed in to it, or once it or another tab has signed
  // out (endSession), shows itself anew, as it would loaded anew, without
  // what its components held of the account before, as a choice of a list,
  // a field's value, or a refusal; what became of a link that it used is
  // kept by the link's token (linkOutcome). A page that signs in where it
  // is, as an invitation's, loads nothing, and keeps them.
  const { loadedFor } = Route.useRouteContext();
  return (
    <Shell>
      <Outlet key={loadedFor ?? ""} />
    </Shell>
  );
}

/**
 * Shows the page in the locale of the account that it is signed in to, as
 * beforeLoad does, once the account changes while the page stays: signing
 * in or out on a page that stays where it is, as an invitation's, or
 * another tab's signing in to another account (followSession). While the
 * page has a session whose account it has not read yet, as one that
 * another tab signed in to, whose account the page could not read with it,
 * the page stays in the locale that it is in until the account comes,
 * rather than showing itself in the browser's language in between.
 */
function useAccountLocale(): void {
  const { i18n } = useTranslation();
  const instanceDefault = useQuery(instanceQuery).data?.default_locale;
  const session = useQuery(sessionQuery).data;
  const account = useQuery({ ...accountQuery, enabled: !!session }).data;
  const unread = !!session && account === undefined;
  const preference = session ? account?.locale : undefined;
  useEffect(() => {
    if (!unread) {
      applyLocale(i18n, { preference, instanceDefault });
    }
  }, [i18n, unread, preference, instanceDefault]);
}
