// What the pages of the instance-admin area share (PRD FR-ADMIN-03): the
// names of an account's or a workspace's status, the search of their
// lists, and the button of an action of a list's item that asks first, as
// a suspension or a deletion.

import type { TFunction } from "i18next";
import { AlertDialog } from "radix-ui";
import { type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/Button";
import {
  ConfirmButtons,
  ConfirmFrame,
  closesUnlessPending,
} from "../ui/Dialog";
import { SelectField, TextField } from "../ui/Field";
import {
  type AdminListSearch,
  type AdminStatus,
  adminStatuses,
  queryOf,
  statusOf,
} from "./queries";

/** Returns the name of an account's or a workspace's status. */
export function statusLabel(t: TFunction, status: AdminStatus): string {
  switch (status) {
    case "active":
      return t("admin.status.active");
    case "suspended":
      return t("admin.status.suspended");
    case "pending_deletion":
      return t("admin.status.pending_deletion");
  }
}

/** The classes of a tag beside an item's name, as its status. */
export const tagClass = "rounded-full bg-surface px-2 text-sm font-normal";

/**
 * Returns search without what it does not say, which the page's address
 * then does not spell either.
 */
export function definedOf<T extends object>(search: T): T {
  return Object.fromEntries(
    Object.entries(search).filter(([, v]) => v !== undefined),
  ) as T;
}

/**
 * The search of a list of accounts or of workspaces: the text that it
 * looks for, which the list takes once it is submitted, and the status,
 * which it takes as it is chosen, with the text as the field holds it then,
 * both of which the page's address holds, so that Back goes back through
 * them.
 */
export function ListSearch({
  search,
  label,
  onSearch,
}: {
  search: AdminListSearch;
  /** The label of the field of the text, which says what it looks in. */
  label: string;
  onSearch: (next: AdminListSearch) => void;
}) {
  const { t } = useTranslation();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSearch({ ...search, query: queryOf(data.get("query")) });
  };
  return (
    <search>
      {/* Shown anew once the address's text changes, as after Back, rather
          than keeping what was typed before. */}
      <form
        key={search.query ?? ""}
        className="flex flex-wrap items-end gap-4"
        onSubmit={submit}
      >
        <div className="min-w-48 flex-1">
          <TextField
            label={label}
            name="query"
            type="search"
            autoComplete="off"
            spellCheck={false}
            defaultValue={search.query ?? ""}
          />
        </div>
        <SelectField
          label={t("admin.status_filter")}
          value={search.status ?? ""}
          onChange={(event) => {
            // The text typed and not yet submitted goes with the status,
            // rather than the list showing another text than the field.
            const form = event.currentTarget.form;
            onSearch({
              query:
                form === null
                  ? search.query
                  : queryOf(new FormData(form).get("query")),
              status: statusOf(event.currentTarget.value),
            });
          }}
        >
          <option value="">{t("admin.status_any")}</option>
          {adminStatuses.map((s) => (
            <option key={s} value={s}>
              {statusLabel(t, s)}
            </option>
          ))}
        </SelectField>
        <Button type="submit">{t("admin.search")}</Button>
      </form>
    </search>
  );
}

/** What ConfirmedButton reads of its request, a mutation. */
interface ConfirmedRequest {
  isPending: boolean;
  reset: () => void;
}

/**
 * The button of an action of a list's item that asks first, as a
 * suspension or a deletion, whose confirmation says what the action does,
 * and what the server refused of it (refusal), and stays open while its
 * request is under way: onConfirm sends it, and closes the confirmation
 * with close once it is done.
 */
export function ConfirmedButton({
  label,
  describedBy,
  title,
  description,
  confirm,
  cancel,
  request,
  disabled = false,
  onConfirm,
  refusal,
}: {
  label: string;
  /** The IDs of what names the item, which the button is of. */
  describedBy: string;
  title: string;
  description: string;
  confirm: string;
  /** The label of the button that closes the confirmation, if not Cancel. */
  cancel?: string;
  request: ConfirmedRequest;
  disabled?: boolean;
  onConfirm: (close: () => void) => void;
  refusal?: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={closesUnlessPending(setOpen, request)}
    >
      <AlertDialog.Trigger asChild>
        <Button
          variant="danger"
          aria-describedby={describedBy}
          disabled={disabled}
        >
          {label}
        </Button>
      </AlertDialog.Trigger>
      <ConfirmFrame title={title} description={description}>
        {refusal}
        <ConfirmButtons
          cancel={cancel ?? t("admin.cancel")}
          confirm={confirm}
          pending={request.isPending}
          onConfirm={() => onConfirm(() => setOpen(false))}
        />
      </ConfirmFrame>
    </AlertDialog.Root>
  );
}
