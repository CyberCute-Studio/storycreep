// What a workspace that requires two-factor authentication of its members
// shows a member whose account has not set it up (PRD FR-AUTH-06 AC3), in
// place of its pages and those of its projects, which the server answers
// with two_factor_required until they do: that it requires it, and the way
// to set it up, which comes back to the page.

import { Link, useLocation } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { buttonClass } from "../ui/Button";

/** The notice of a workspace's requirement, named name if the page knows it. */
export function TwoFactorGate({ name }: { name?: string }) {
  const { t } = useTranslation();
  const here = useLocation({ select: (location) => location.href });
  return (
    <section
      className="space-y-4 rounded-md border border-border bg-surface px-4 py-4"
      aria-labelledby="two-factor-gate"
    >
      <h2 id="two-factor-gate" className="text-lg font-semibold">
        {t("two_factor_gate.title")}
      </h2>
      <p>
        {name === undefined
          ? t("two_factor_gate.body_unnamed")
          : t("two_factor_gate.body", { name })}
      </p>
      <Link
        to="/account/security"
        search={{ next: here }}
        className={buttonClass("primary")}
      >
        {t("two_factor_gate.set_up")}
      </Link>
    </section>
  );
}
