import type { AccountBody } from "@storycreep/shared/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp, testAccount, testInstance, testSession } from "../test/app";
import { fakeApi } from "../test/fake";

// Whether the account is emailed the mentions of its user (PRD
// FR-COMMENT-02, plan note N146), on its profile: the choice that the
// account keeps, which saving changes, and where no mention is emailed all
// the same, which the section says.

/** Answers the account's reads and changes as the server keeps them, from start, and returns the calls. */
function accountApi(start: AccountBody) {
  let account = start;
  return fakeApi((operation, input) => {
    switch (operation) {
      case "getAccount":
        return account;
      case "updateAccount": {
        const body = (input as { body: { mention_emails?: boolean } }).body;
        account = {
          ...account,
          mention_emails: body.mention_emails ?? account.mention_emails,
        };
        return account;
      }
    }
    throw new Error(`unexpected ${operation}`);
  });
}

/** Returns the section of the account's email notifications. */
async function section() {
  return screen.findByRole("region", { name: "Email notifications" });
}

const checkbox = (region: HTMLElement) =>
  within(region).getByRole("checkbox", {
    name: "Email me when someone mentions me in a comment",
  });

describe("the account's email notifications", () => {
  it("turn mention emails off and on again, as the account keeps them", async () => {
    const user = userEvent.setup();
    const verified = { ...testAccount, email_verified: true };
    const calls = accountApi(verified);
    renderApp("/account", {
      session: testSession,
      account: verified,
      instance: { ...testInstance, email_configured: true },
    });
    const region = await section();
    // On until the user turns them off, and nothing keeps them from being
    // sent, so the section says nothing of that.
    expect((checkbox(region) as HTMLInputElement).checked).toBe(true);
    expect(within(region).queryByText(/no mention is emailed/)).toBeNull();
    expect(checkbox(region).getAttribute("aria-describedby")).not.toBeNull();

    await user.click(checkbox(region));
    await user.click(
      within(region).getByRole("button", { name: "Save email notifications" }),
    );
    await waitFor(() =>
      expect(
        calls.mock.calls.filter(([op]) => op === "updateAccount"),
      ).toHaveLength(1),
    );
    expect(
      calls.mock.calls.find(([op]) => op === "updateAccount")?.[1],
    ).toEqual(expect.objectContaining({ body: { mention_emails: false } }));
    expect(await within(region).findByText("Saved.")).toBeDefined();
    expect((checkbox(region) as HTMLInputElement).checked).toBe(false);

    await user.click(checkbox(region));
    await user.click(
      within(region).getByRole("button", { name: "Save email notifications" }),
    );
    await waitFor(() =>
      expect(
        calls.mock.calls.filter(([op]) => op === "updateAccount"),
      ).toHaveLength(2),
    );
    expect(
      calls.mock.calls.filter(([op]) => op === "updateAccount")[1]?.[1],
    ).toEqual(expect.objectContaining({ body: { mention_emails: true } }));
    await waitFor(() =>
      expect((checkbox(region) as HTMLInputElement).checked).toBe(true),
    );
  });

  it("keep the focus on the box as Enter in it saves the choice", async () => {
    const user = userEvent.setup();
    const verified = { ...testAccount, email_verified: true };
    accountApi(verified);
    renderApp("/account", {
      session: testSession,
      account: verified,
      instance: { ...testInstance, email_configured: true },
    });
    const region = await section();
    checkbox(region).focus();
    await user.keyboard(" {Enter}");
    expect(await within(region).findByText("Saved.")).toBeDefined();
    expect((checkbox(region) as HTMLInputElement).checked).toBe(false);
    expect(document.activeElement).toBe(checkbox(region));
  });

  it("stay off as the language, saved just before, is answered late", async () => {
    const user = userEvent.setup();
    let account: AccountBody = { ...testAccount, email_verified: true };
    const release = Promise.withResolvers<void>();
    const sent: unknown[] = [];
    fakeApi(async (operation, input) => {
      if (operation === "getAccount") {
        return account;
      }
      if (operation !== "updateAccount") {
        throw new Error(`unexpected ${operation}`);
      }
      const { body } = input as { body: Partial<AccountBody> };
      sent.push(body);
      account = { ...account, ...body };
      const answer = account;
      if (body.locale !== undefined) {
        await release.promise;
      }
      return answer;
    });
    renderApp("/account", {
      session: testSession,
      account,
      instance: { ...testInstance, email_configured: true },
    });
    const region = await section();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Language" }),
      "en",
    );
    await user.click(screen.getByRole("button", { name: "Save the language" }));
    await user.click(checkbox(region));
    await user.click(
      within(region).getByRole("button", { name: "Save email notifications" }),
    );
    // Sent once the language is answered, so that the last answer is the one
    // of the last change, which holds both.
    expect(sent).toEqual([{ locale: "en" }]);
    release.resolve();
    expect(await within(region).findByText("Saved.")).toBeDefined();
    expect(sent).toEqual([{ locale: "en" }, { mention_emails: false }]);
    expect((checkbox(region) as HTMLInputElement).checked).toBe(false);
  });

  it("stay off as a shortcut, changed just before on its own page, is answered late", async () => {
    const user = userEvent.setup();
    let account: AccountBody = { ...testAccount, email_verified: true };
    const release = Promise.withResolvers<void>();
    const sent: unknown[] = [];
    fakeApi(async (operation, input) => {
      if (operation === "getAccount") {
        return account;
      }
      if (operation !== "updateAccount") {
        throw new Error(`unexpected ${operation}`);
      }
      const { body } = input as { body: Partial<AccountBody> };
      sent.push(body);
      account = { ...account, ...body };
      const answer = account;
      if (body.shortcuts !== undefined) {
        await release.promise;
      }
      return answer;
    });
    renderApp("/account/shortcuts", {
      session: testSession,
      account,
      instance: { ...testInstance, email_configured: true },
    });
    const palette = await screen.findByRole("listitem", {
      name: "Open the command palette",
    });
    await user.click(
      within(palette).getByRole("button", {
        name: "Add a key to “Open the command palette”",
      }),
    );
    fireEvent.keyDown(
      within(palette).getByRole("button", {
        name: "Press the keys for “Open the command palette”, or Esc",
      }),
      { key: "(", code: "Digit9", ctrlKey: true, shiftKey: true },
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.click(screen.getByRole("link", { name: "Profile" }));
    const region = await section();
    await user.click(checkbox(region));
    await user.click(
      within(region).getByRole("button", { name: "Save email notifications" }),
    );
    // Sent once the shortcut is answered, whose answer has the emails on.
    expect(sent).toHaveLength(1);
    release.resolve();
    expect(await within(region).findByText("Saved.")).toBeDefined();
    expect(sent[1]).toEqual({ mention_emails: false });
    expect((checkbox(region) as HTMLInputElement).checked).toBe(false);
  });

  it("show a choice that the account kept elsewhere, as off", async () => {
    const off = { ...testAccount, email_verified: true, mention_emails: false };
    accountApi(off);
    renderApp("/account", {
      session: testSession,
      account: off,
      instance: { ...testInstance, email_configured: true },
    });
    expect((checkbox(await section()) as HTMLInputElement).checked).toBe(false);
  });

  it("say that an instance without email emails no mention", async () => {
    accountApi(testAccount);
    renderApp("/account", { session: testSession, account: testAccount });
    const region = await section();
    expect(
      within(region).getByText(
        "This instance sends no email, so no mention is emailed to you until an instance admin sets email up.",
      ),
    ).toBeDefined();
    expect(within(region).queryByText(/not verified/)).toBeNull();
  });

  it("say that an address that is not verified is emailed no mention", async () => {
    accountApi(testAccount);
    renderApp("/account", {
      session: testSession,
      account: testAccount,
      instance: { ...testInstance, email_configured: true },
    });
    const region = await section();
    expect(
      within(region).getByText(
        "Your email address is not verified, so no mention is emailed to it until you verify it.",
      ),
    ).toBeDefined();
  });
});
