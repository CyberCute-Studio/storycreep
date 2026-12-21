import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { accountChanges, accountQuery, api, sessionQuery } from "../api";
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
  asDefault,
  bindingOfKey,
  editorListName,
  Keymap,
  maxKeys,
  type OwnRefusal,
  overlapsOn,
  type Refusal,
  type StoredBinding,
  storedOf,
} from "../commands/keymap";
import {
  type Binding,
  bindingOn,
  bindingText,
  type Platform,
} from "../commands/keys";
import { useKeymap, usePlatform } from "../commands/registry";
import { LastingButton } from "../ui/Button";
import { Alert, Page, Status } from "../ui/Page";

export const Route = createFileRoute("/account/shortcuts")({
  component: ShortcutSettings,
});

// The account's keyboard shortcuts (PRD FR-EDIT-10, plan note N145): every
// command of the catalog, in the groups of the table of the shortcuts, with
// its keys on the page's platform, the account's or else the catalog's, each
// of which the user removes, and a key that they add by pressing it, which
// the page refuses, saying why, where it is a combination that a browser or
// a system keeps, or the editor of a text, the key of another command, or a
// key of the page's without Ctrl or Cmd (Keymap's refusalOf), or where it
// runs another command as it is pressed (pressedRefusal); and the catalog's
// keys of a command back, but where another command has one of them now.
// The account keeps them, so that they follow the user to every device, as
// each change is saved at once, of the commands that it changes alone, so
// that a change of another command made elsewhere stays; the page reads the
// account again as it opens, so that it starts from what another device or
// tab changed since. It shows the keys as the account has them (Keymap's
// account), and says once, naming them, where two commands share a key, as
// another device or tab may have given one, while which the page takes none
// of the account's keys (shared), and so in its alert where a change that it
// saved leaves them so. A button that the user pressed keeps the focus while
// its change is saved, and after it, where it stays (LastingButton), and
// the page says what it did in its status, or why not in its alert, rather
// than move the focus itself.

/** The body of a change of the account's shortcuts. */
interface Change {
  shortcuts?: Record<string, StoredBinding[]>;
  reset_shortcuts?: string[];
}

/** Reports whether a and b are the same bindings, as the settings keep them, in any order. */
function sameStored(
  a: readonly StoredBinding[],
  b: readonly StoredBinding[],
): boolean {
  const texts = (list: readonly StoredBinding[]) =>
    list.map((binding) => JSON.stringify(binding)).sort();
  return JSON.stringify(texts(a)) === JSON.stringify(texts(b));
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
  const { t, i18n } = useTranslation();
  // The keys as the account has them, which the settings show and change,
  // though the page takes none of them while two commands share a key.
  const keymap = useKeymap().account;
  // The account, which the keys of the page are of (Shell).
  const user = useSuspenseQuery(accountQuery).data.id;
  const client = useQueryClient();
  // The account as the server has it now, as another device or tab may have
  // changed its keys since the page read it, which a change here would else
  // start from: not the device's copy, which is older than the page's, and
  // not once the page has recorded the account since, as a change made here
  // meanwhile, which is newer.
  useEffect(() => {
    const asked = new AbortController();
    const writes = () =>
      client.getQueryState(accountQuery.queryKey)?.dataUpdateCount ?? 0;
    const held = writes();
    api.call("getAccount", {}, { signal: asked.signal }).then(
      ({ body }) => {
        if (
          writes() === held &&
          client.getQueryData(sessionQuery.queryKey)?.user_id === body.id
        ) {
          client.setQueryData(accountQuery.queryKey, body);
        }
      },
      () => undefined,
    );
    return () => asked.abort();
  }, [client]);
  // What the last change said: what it changed, of which command, or why
  // the page did not send it.
  const [said, setSaid] = useState<{ text: string; refused: boolean }>();
  const save = useMutation({
    scope: accountChanges,
    mutationFn: async ({
      user,
      change,
    }: {
      user: string;
      id: CommandId;
      change: Change;
      done: string;
    }) =>
      (
        await api.call("updateAccount", {
          headers: csrfHeaders(
            client.getQueryData(sessionQuery.queryKey),
            user,
          ),
          body: change,
        })
      ).body,
    onSuccess: (updated, { id, done }) => {
      // An answer that comes once the page has signed in to another
      // account, as another tab may have, is of the account before.
      if (client.getQueryData(sessionQuery.queryKey)?.user_id !== updated.id) {
        return;
      }
      client.setQueryData(accountQuery.queryKey, updated);
      // The page takes none of the account's keys where two commands share
      // one, as another tab or device may have given one since the page read
      // the account: the page says so, rather than that the change took.
      const next = new Keymap(updated.shortcuts);
      const refusal = next.notApplied.get(id);
      setSaid(
        next.shared.length > 0
          ? {
              text: t("account.shortcuts.saved_shared", {
                commands: namesOf(t, i18n.language, next.shared),
              }),
              refused: true,
            }
          : refusal === undefined
            ? { text: done, refused: false }
            : { text: notAppliedText(t, refusal), refused: true },
      );
    },
  });
  const send = (id: CommandId, change: Change, done: string) => {
    setSaid(undefined);
    save.mutate({ user, id, change, done });
  };
  const refuse = (text: string) => setSaid({ text, refused: true });
  return (
    <Page title={t("account.shortcuts.title")} width="wide">
      <p>{t("account.shortcuts.intro")}</p>
      {keymap.shared.length > 0 && (
        <p className="text-danger">
          {t("account.shortcuts.shared", {
            commands: namesOf(t, i18n.language, keymap.shared),
          })}
        </p>
      )}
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
                  onChange={(change, done) => send(id, change, done)}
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

/**
 * Returns what the page says of refusal, of the key text, for a command,
 * whose clash with a key of the command, or of another, is on the page's
 * platform where here, and else on another only, as of a key of redo of
 * macOS's alone, which the page does not show elsewhere.
 */
function refusalText(
  t: ReturnType<typeof useTranslation>["t"],
  refusal: Refusal,
  key: string,
  here: boolean,
): string {
  switch (refusal.kind) {
    case "duplicate":
      return here
        ? t("account.shortcuts.refused.duplicate", { key })
        : t("account.shortcuts.refused.duplicate_elsewhere", { key });
    case "many":
      return t("account.shortcuts.refused.many", { key, most: maxKeys });
    case "modifier":
      return t("account.shortcuts.refused.modifier", { key });
    case "character":
      return t("account.shortcuts.refused.character", { key });
    case "reserved":
      return t("account.shortcuts.refused.reserved", {
        key,
        combo: refusal.combo,
        of: listName(t, refusal.of),
      });
    case "taken":
      return here
        ? t("account.shortcuts.refused.taken", {
            key,
            command: commandName(t, refusal.by),
          })
        : t("account.shortcuts.refused.taken_elsewhere", {
            key,
            command: commandName(t, refusal.by),
          });
    case "key":
      return t("account.shortcuts.refused.key", { key });
  }
}

/** Returns the name of a list of reserved.ts, by its of, as the page says it, or of as it is, of a list that has no name of the page's. */
function listName(t: ReturnType<typeof useTranslation>["t"], of: string) {
  switch (of) {
    case "Chrome, Windows and Linux; Edge, of the same engine":
      return t("account.shortcuts.list.chrome");
    case "Chrome, macOS; Edge, of the same engine":
      return t("account.shortcuts.list.chrome_mac");
    case "ChromeOS":
      return t("account.shortcuts.list.chromeos");
    case "Microsoft Edge, Windows":
      return t("account.shortcuts.list.edge");
    case "Firefox, Windows":
      return t("account.shortcuts.list.firefox");
    case "Firefox, macOS":
      return t("account.shortcuts.list.firefox_mac");
    case "Safari, macOS":
      return t("account.shortcuts.list.safari");
    case "Safari's View menu, macOS":
      return t("account.shortcuts.list.safari_view");
    case "macOS":
      return t("account.shortcuts.list.macos");
    case "Windows":
      return t("account.shortcuts.list.windows");
    case editorListName:
      return t("account.shortcuts.list.editor");
  }
  return of;
}

/** Returns the names of the commands of ids, joined as the language of locale joins a list. */
function namesOf(
  t: ReturnType<typeof useTranslation>["t"],
  locale: string,
  ids: readonly CommandId[],
): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    ids.map((id) => commandName(t, id)),
  );
}

/** Returns what the page says of the account's keys of a command that it does not take, for refusal. */
function notAppliedText(
  t: ReturnType<typeof useTranslation>["t"],
  refusal: OwnRefusal,
): string {
  switch (refusal.kind) {
    case "duplicate":
      return t("account.shortcuts.not_applied.duplicate");
    case "many":
      return t("account.shortcuts.not_applied.many", { most: maxKeys });
    case "modifier":
      return t("account.shortcuts.not_applied.modifier");
    case "character":
      return t("account.shortcuts.not_applied.character");
    case "reserved":
      return t("account.shortcuts.not_applied.reserved", {
        combo: refusal.combo,
        of: listName(t, refusal.of),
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
  // Reset, pressed, stays until the focus leaves it, which it keeps, though
  // the command then has nothing to reset.
  const [resetting, setResetting] = useState(false);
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
        {shown.map((binding, place) => {
          const text = bindingText(t, binding, platform);
          return (
            // By its place, so that the button of the key that the user
            // removed, which has the focus, stays, as the button of the key
            // that takes its place, where one does.
            // biome-ignore lint/suspicious/noArrayIndexKey: the place keeps the focus of the button removed.
            <span key={place} className="flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-sans">
                {text}
              </kbd>
              <LastingButton
                unavailable={busy}
                aria-label={t("account.shortcuts.remove", {
                  key: text,
                  command: name,
                })}
                // Enter held down, and a double click, remove one key: the
                // button, which keeps the focus, is the next key's once the
                // change is saved, which their repeat would remove too.
                onKeyDown={(e) => {
                  if (e.repeat && e.key === "Enter") {
                    e.preventDefault();
                  }
                }}
                onClick={(e) => {
                  if (e.detail > 1) {
                    return;
                  }
                  onChange(
                    changeOf(
                      id,
                      keys.filter((b) => b !== binding),
                    ),
                    t("account.shortcuts.removed", {
                      key: text,
                      command: name,
                    }),
                  );
                }}
              >
                ×
              </LastingButton>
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
        {(stored || resetting) && (
          <LastingButton
            unavailable={busy || !stored}
            aria-label={t("account.shortcuts.reset_label", { command: name })}
            onClick={() => {
              setResetting(true);
              // A key of the catalog's that another command has now is
              // refused, naming it, as it is when it is added.
              const clash = keymap.resetRefusal(id);
              if (clash !== undefined) {
                onRefuse(
                  refusalText(
                    t,
                    clash.refusal,
                    bindingText(t, clash.binding, platform),
                    clashesHere(
                      keymap,
                      id,
                      clash.refusal,
                      clash.binding,
                      platform,
                    ),
                  ),
                );
                return;
              }
              onChange(
                { reset_shortcuts: [id] },
                t("account.shortcuts.was_reset", { command: name }),
              );
            }}
            onBlur={() => setResetting(false)}
          >
            {t("account.shortcuts.reset")}
          </LastingButton>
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
 * whose focus leaves it, and which no key is. A key held down is pressed
 * once.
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
    if (e.key === "Tab") {
      return;
    }
    // A key held down is its first press alone: its repeats would else be
    // taken for a key that the user pressed, as of the Enter that started
    // the recorder, or press the button again, as Enter's do.
    if (e.repeat && (waiting || e.key === "Enter")) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!waiting) {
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
    const binding = asDefault(id, pressed.binding, platform, e);
    const text = bindingText(t, binding, platform);
    // The rules of a binding first, and then what the key runs as it is
    // pressed, on this keyboard, whose clash is here.
    const rules = keymap.refusalOf(id, binding);
    const runs =
      rules === undefined ? keymap.pressedRefusal(id, e, platform) : undefined;
    const refusal = rules ?? runs;
    if (refusal !== undefined) {
      onRefuse(
        refusalText(
          t,
          refusal,
          text,
          runs !== undefined ||
            clashesHere(keymap, id, refusal, binding, platform),
        ),
      );
      return;
    }
    onAdd(binding, text);
  };
  return (
    <LastingButton
      ref={button}
      unavailable={busy && !waiting}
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
    </LastingButton>
  );
}

/**
 * Reports whether the key of refusal that binding is, of a command's of id
 * that it duplicates, or of the command that has it, is on platform, the
 * page's, where the settings show it, or else on another platform alone.
 */
function clashesHere(
  keymap: Keymap,
  id: CommandId,
  refusal: Refusal,
  binding: Binding,
  platform: Platform,
): boolean {
  const of =
    refusal.kind === "taken"
      ? refusal.by
      : refusal.kind === "duplicate"
        ? id
        : undefined;
  return (
    of === undefined ||
    keymap.keysOf(of).some((b) => overlapsOn(b, binding, platform))
  );
}
