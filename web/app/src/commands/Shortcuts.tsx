// The table of the shortcuts (PRD FR-EDIT-10, plan note N72), a dialog that
// ? on the canvas and the palette open, as the header's Commands does to a finger:
// every command that has keys, in the groups that FR-EDIT-10 names, by the
// same IDs as the palette's, each with its keys on the page's platform, the
// account's (keymap.ts, plan note N145), whose settings it leads to, and
// where they act, anywhere on the page but in a dialog, outside the fields
// that the user types in too, or on the canvas, and that the palette's key
// is the editor's of a link in a text's editor, which takes it first, but
// inside code, which holds no link, where the editor leaves it to the page.

import { Link } from "@tanstack/react-router";
import { Dialog } from "radix-ui";
import { type RefObject, useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/Button";
import { DialogFrame, focusBackTo } from "../ui/Dialog";
import {
  type CommandId,
  type CommandSpec,
  commandIds,
  commandName,
  commandOf,
  type Group,
  groupName,
  groups,
} from "./catalog";
import { KeyCaps } from "./KeyCaps";
import { overlaps } from "./keymap";
import { type Binding, bindingOn, bindingText } from "./keys";
import { useKeymap, usePlatform } from "./registry";

/** The palette's key of the catalog, which the editor of a text takes first, to add a link. */
const linkKey: Binding = { mod: true, key: "k" };

/**
 * The dialog of the table of the shortcuts, open while open says so, which
 * gives the focus back to opener, what had it as the table was asked for,
 * or to the page's content where that has gone, as it closes, since a key
 * opens it, and no Dialog.Trigger of Radix's.
 */
export function Shortcuts({
  open,
  opener,
  onOpenChange,
  signedIn = false,
}: {
  open: boolean;
  opener: RefObject<HTMLElement | null>;
  onOpenChange: (open: boolean) => void;
  /** Whether the page is signed in to an account, whose settings change the keys. */
  signedIn?: boolean;
}) {
  const { t } = useTranslation();
  const platform = usePlatform();
  const keymap = useKeymap();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogFrame
          title={t("shortcuts.title")}
          description={t("shortcuts.description")}
          onCloseAutoFocus={focusBackTo(() => opener.current, {
            preventScroll: true,
          })}
        >
          <ShortcutTable />
          <p className="text-fg-muted">{t("shortcuts.space")}</p>
          {/* Of the palette's key alone where it is the one that the editor of
          a text takes first. */}
          {keymap
            .keysOf("palette.open")
            .some((b) => bindingOn(b, platform) && overlaps(b, linkKey)) && (
            <p className="text-fg-muted">
              {t("shortcuts.link", {
                key: bindingText(t, linkKey, platform),
              })}
            </p>
          )}
          {signedIn && (
            <p>
              <Dialog.Close asChild>
                <Link
                  to="/account/shortcuts"
                  className="text-accent underline underline-offset-2 hover:text-accent-hover"
                >
                  {t("shortcuts.change")}
                </Link>
              </Dialog.Close>
            </p>
          )}
          <div className="flex justify-end">
            <Dialog.Close asChild>
              <Button>{t("shortcuts.close")}</Button>
            </Dialog.Close>
          </div>
        </DialogFrame>
      )}
    </Dialog.Root>
  );
}

/** Says where the keys of spec act. */
function whereOf(
  t: ReturnType<typeof useTranslation>["t"],
  spec: CommandSpec,
): string {
  if (spec.on === "canvas") {
    return t("shortcuts.on_canvas");
  }
  return spec.outsideText === true
    ? t("shortcuts.outside_text")
    : t("shortcuts.anywhere");
}

/** The table, a section of each group that has a command with keys on the page's platform. */
export function ShortcutTable() {
  const platform = usePlatform();
  const keymap = useKeymap();
  const keyed = commandIds.filter((id) =>
    keymap.keysOf(id).some((b) => bindingOn(b, platform)),
  );
  return (
    <div className="space-y-4">
      {groups.map((group) => {
        const ids = keyed.filter((id) => commandOf(id).group === group);
        return ids.length === 0 ? null : (
          <ShortcutGroup key={group} group={group} ids={ids} />
        );
      })}
    </div>
  );
}

function ShortcutGroup({ group, ids }: { group: Group; ids: CommandId[] }) {
  const { t } = useTranslation();
  const keymap = useKeymap();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-1">
      <h3 id={headingId} className="font-semibold">
        {groupName(t, group)}
      </h3>
      <table className="w-full text-start" aria-labelledby={headingId}>
        <thead className="sr-only">
          <tr>
            <th scope="col">{t("shortcuts.command")}</th>
            <th scope="col">{t("shortcuts.keys")}</th>
            <th scope="col">{t("shortcuts.where")}</th>
          </tr>
        </thead>
        <tbody>
          {ids.map((id) => {
            const spec = commandOf(id);
            return (
              <tr
                key={id}
                data-command={id}
                className="border-t border-border align-top"
              >
                <th scope="row" className="py-1 pe-2 text-start font-normal">
                  {commandName(t, id)}
                </th>
                <td className="py-1 pe-2">
                  <KeyCaps bindings={keymap.keysOf(id)} />
                </td>
                <td className="py-1 text-sm text-fg-muted">
                  {whereOf(t, spec)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
