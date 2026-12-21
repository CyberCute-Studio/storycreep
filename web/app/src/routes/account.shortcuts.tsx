import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { accountQuery, api, sessionQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import {
  type CommandId,
  commandIds,
  commandName,
  commandOf,
  groupName,
  groups,
} from "../commands/catalog";
import {
  bindingOfKey,
  type Keymap,
  maxKeys,
  type Refusal,
  type StoredBinding,
  storedOf,
} from "../commands/keymap";
import { type Binding, bindingOn, bindingText } from "../commands/keys";
import { useKeymap, usePlatform } from "../commands/registry";
import { Button } from "../ui/Button";
import { Alert, Page, Status } from "../ui/Page";

export const Route = createFileRoute("/account/shortcuts")({
  component: ShortcutSettings,
});

// The account's keyboard shortcuts (PRD FR-EDIT-10, plan note N145): every
// command of the catalog, in the groups of the table of the shortcuts, with
// its keys on the page's platform, the account's or else the catalog's, each
// of which the user removes, and a key that they add by pressing it, which
// the page refuses, saying why, where it is a combination that a browser or
// a system keeps, the key of another command, or a key of the page's without
// Ctrl or Cmd (Keymap's refusalOf); and the catalog's keys of a command back.
// The account keeps them, so that they follow the user to every device, as
// each change is saved at once, of the commands that it changes alone, so
// that a change of another command made elsewhere stays.

/** The body of a change of the account's shortcuts. */
interface Change {
  shortcuts?: Record<string, StoredBinding[]>;
  reset_shortcuts?: string[];
}

/** Reports whether a and b are the same bindings, as the settings keep them. */
function sameStored(
  a: readonly StoredBinding[],
  b: readonly StoredBinding[],
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Returns the change that gives the command of id the keys keys: back to
 * the catalog's, as a reset, where they are the catalog's, so that the
 * account keeps nothing of a command that it changed back, and else its own.
 */
function changeOf(id: CommandId, keys: readonly Binding[]): Change {
  const stored = keys.map(storedOf);
  return sameStored(stored, commandOf(id).keys.map(storedOf))
    ? { reset_shortcuts: [id] }
    : { shortcuts: { [id]: stored } };
}

function ShortcutSettings() {
  const { t } = useTranslation();
  const keymap = useKeymap();
  const session = useSuspenseQuery(sessionQuery).data;
  // The account, which the keys of the page are of (Shell).
  useSuspenseQuery(accountQuery);
  const client = useQueryClient();
  // What the last change said: what it changed, of which command, or why
  // the page did not send it.
  const [said, setSaid] = useState<{ text: string; refused: boolean }>();
  const save = useMutation({
    mutationFn: async ({ change }: { change: Change; done: string }) =>
      (
        await api.call("updateAccount", {
          headers: csrfHeaders(session),
          body: change,
        })
      ).body,
    onSuccess: (updated, { done }) => {
      // An answer that comes once the page has signed in to another
      // account, as another tab may have, is of the account before.
      if (client.getQueryData(sessionQuery.queryKey)?.user_id !== updated.id) {
        return;
      }
      client.setQueryData(accountQuery.queryKey, updated);
      setSaid({ text: done, refused: false });
    },
  });
  const send = (change: Change, done: string) => {
    setSaid(undefined);
    save.mutate({ change, done });
  };
  const refuse = (text: string) => setSaid({ text, refused: true });
  return (
    <Page title={t("account.shortcuts.title")} width="wide">
      <p>{t("account.shortcuts.intro")}</p>
      <Alert
        message={
          said?.refused === true ? said.text : refusalOf(save.error, t)?.message
        }
      />
      <Status message={said?.refused === false ? said.text : undefined} />
      {groups.map((group) => {
        const ids = commandIds.filter((id) => commandOf(id).group === group);
        return ids.length === 0 ? null : (
          <section
            key={group}
            aria-labelledby={`shortcuts-${group}`}
            className="space-y-2"
          >
            <h2 id={`shortcuts-${group}`} className="text-lg font-semibold">
              {groupName(t, group)}
            </h2>
            <ul className="space-y-2">
              {ids.map((id) => (
                <CommandKeys
                  key={id}
                  id={id}
                  keymap={keymap}
                  busy={save.isPending}
                  onChange={send}
                  onRefuse={refuse}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </Page>
  );
}

/** Returns what the page says of refusal, of the key text, for the command of id. */
function refusalText(
  t: ReturnType<typeof useTranslation>["t"],
  refusal: Refusal,
  key: string,
): string {
  switch (refusal.kind) {
    case "duplicate":
      return t("account.shortcuts.refused.duplicate", { key });
    case "many":
      return t("account.shortcuts.refused.many", { key, most: maxKeys });
    case "modifier":
      return t("account.shortcuts.refused.modifier", { key });
    case "reserved":
      return t("account.shortcuts.refused.reserved", {
        key,
        combo: refusal.combo,
        of: refusal.of,
      });
    case "taken":
      return t("account.shortcuts.refused.taken", {
        key,
        command: commandName(t, refusal.by),
      });
    case "key":
      return t("account.shortcuts.refused.key", { key });
  }
}

/** Returns what the page says of the account's keys of a command that it does not take, for refusal. */
function notAppliedText(
  t: ReturnType<typeof useTranslation>["t"],
  refusal: Refusal,
): string {
  switch (refusal.kind) {
    case "duplicate":
      return t("account.shortcuts.not_applied.duplicate");
    case "many":
      return t("account.shortcuts.not_applied.many", { most: maxKeys });
    case "modifier":
      return t("account.shortcuts.not_applied.modifier");
    case "reserved":
      return t("account.shortcuts.not_applied.reserved", {
        combo: refusal.combo,
        of: refusal.of,
      });
    case "taken":
      return t("account.shortcuts.not_applied.taken", {
        command: commandName(t, refusal.by),
      });
    case "key":
      return t("account.shortcuts.not_applied.key");
  }
}

/**
 * A command of the settings, with its keys on the page's platform, each of
 * which a button removes, and the recorder of a key to add (Recorder), and,
 * where the account gave it keys, a button that gives it the catalog's back.
 */
function CommandKeys({
  id,
  keymap,
  busy,
  onChange,
  onRefuse,
}: {
  id: CommandId;
  keymap: Keymap;
  /** Whether a change is under way, while which none is offered. */
  busy: boolean;
  onChange: (change: Change, done: string) => void;
  onRefuse: (text: string) => void;
}) {
  const { t } = useTranslation();
  const platform = usePlatform();
  const nameId = useId();
  const name = commandName(t, id);
  const keys = keymap.keysOf(id);
  const shown = keys.filter((b) => bindingOn(b, platform));
  const notApplied = keymap.notApplied.get(id);
  const stored = keymap.stored.has(id);
  return (
    <li
      aria-labelledby={nameId}
      className="space-y-2 border-t border-border pt-2"
      data-command={id}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span id={nameId} className="me-auto">
          {name}
        </span>
        {shown.length === 0 && (
          <span className="text-sm text-fg-muted">
            {t("account.shortcuts.none")}
          </span>
        )}
        {shown.map((binding) => {
          const text = bindingText(t, binding, platform);
          return (
            <span key={text} className="flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-sans">
                {text}
              </kbd>
              <Button
                disabled={busy}
                aria-label={t("account.shortcuts.remove", {
                  key: text,
                  command: name,
                })}
                onClick={() =>
                  onChange(
                    changeOf(
                      id,
                      keys.filter((b) => b !== binding),
                    ),
                    t("account.shortcuts.removed", {
                      key: text,
                      command: name,
                    }),
                  )
                }
              >
                ×
              </Button>
            </span>
          );
        })}
        <Recorder
          id={id}
          name={name}
          keymap={keymap}
          busy={busy}
          onAdd={(binding, text) =>
            onChange(
              changeOf(id, [...keys, binding]),
              t("account.shortcuts.added", { key: text, command: name }),
            )
          }
          onRefuse={onRefuse}
        />
        {stored && (
          <Button
            disabled={busy}
            aria-label={t("account.shortcuts.reset_label", { command: name })}
            onClick={() =>
              onChange(
                { reset_shortcuts: [id] },
                t("account.shortcuts.was_reset", { command: name }),
              )
            }
          >
            {t("account.shortcuts.reset")}
          </Button>
        )}
      </div>
      {notApplied !== undefined && (
        <p className="text-sm text-danger">{notAppliedText(t, notApplied)}</p>
      )}
    </li>
  );
}

/**
 * The button that adds a key to the command of id: pressed, it waits for
 * the key, which it takes in place of the page's, as its shortcut would
 * run a command, and refuses one that the command cannot have, saying why
 * (onRefuse), or adds it (onAdd). Escape ends it without a key, as Tab does,
 * whose focus leaves it, and which no key is.
 */
function Recorder({
  id,
  name,
  keymap,
  busy,
  onAdd,
  onRefuse,
}: {
  id: CommandId;
  name: string;
  keymap: Keymap;
  busy: boolean;
  onAdd: (binding: Binding, text: string) => void;
  onRefuse: (text: string) => void;
}) {
  const { t } = useTranslation();
  const platform = usePlatform();
  const [waiting, setWaiting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // The button keeps the focus as it starts waiting, whose name changes,
  // which a screen reader then says.
  useLayoutEffect(() => {
    if (waiting) {
      button.current?.focus();
    }
  }, [waiting]);
  const keyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!waiting || e.key === "Tab") {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      setWaiting(false);
      return;
    }
    const pressed = bindingOfKey(e, platform);
    if (pressed === undefined) {
      return;
    }
    setWaiting(false);
    if ("problem" in pressed) {
      onRefuse(
        pressed.problem === "alt"
          ? t("account.shortcuts.refused.alt")
          : pressed.problem === "meta"
            ? t("account.shortcuts.refused.meta")
            : t("account.shortcuts.refused.unknown"),
      );
      return;
    }
    const text = bindingText(t, pressed.binding, platform);
    const refusal = keymap.refusalOf(id, pressed.binding);
    if (refusal !== undefined) {
      onRefuse(refusalText(t, refusal, text));
      return;
    }
    onAdd(pressed.binding, text);
  };
  return (
    <Button
      ref={button}
      disabled={busy && !waiting}
      aria-pressed={waiting}
      aria-label={
        waiting
          ? undefined
          : t("account.shortcuts.add_label", { command: name })
      }
      onClick={() => setWaiting((w) => !w)}
      onKeyDown={keyDown}
      onBlur={() => setWaiting(false)}
    >
      {waiting
        ? t("account.shortcuts.press", { command: name })
        : t("account.shortcuts.add")}
    </Button>
  );
}
