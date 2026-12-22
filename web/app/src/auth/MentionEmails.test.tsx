import { type AccountBody, NetworkError } from "@storycreep/shared/api";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { accountQuery } from "../api";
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

type User = ReturnType<typeof userEvent.setup>;

/** Saves the browser's language as the account's, on its profile. */
async function saveLanguage(user: User) {
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Language" }),
    "en",
  );
  await user.click(screen.getByRole("button", { name: "Save the language" }));
}

/** Ticks or unticks the box of the mention emails, on the account's profile, and saves it. */
async function saveMentionEmails(user: User) {
  const region = await section();
  await user.click(checkbox(region));
  await user.click(
    within(region).getByRole("button", { name: "Save email notifications" }),
  );
}

/** Gives the command palette a key of the user's, on the page of the keyboard shortcuts, which it goes to. */
async function addShortcut(user: User) {
  await user.click(screen.getByRole("link", { name: "Keyboard shortcuts" }));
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
}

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
    await saveLanguage(user);
    await saveMentionEmails(user);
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
    await screen.findByRole("listitem", { name: "Open the command palette" });
    await addShortcut(user);
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.click(screen.getByRole("link", { name: "Profile" }));
    const region = await section();
    await saveMentionEmails(user);
    // Sent once the shortcut is answered, whose answer has the emails on.
    expect(sent).toHaveLength(1);
    release.resolve();
    expect(await within(region).findByText("Saved.")).toBeDefined();
    expect(sent[1]).toEqual({ mention_emails: false });
    expect((checkbox(region) as HTMLInputElement).checked).toBe(false);
  });

  it("keep a tick that the user makes while the save before it is under way", async () => {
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
      await release.promise;
      return answer;
    });
    renderApp("/account", {
      session: testSession,
      account,
      instance: { ...testInstance, email_configured: true },
    });
    const region = await section();
    await saveMentionEmails(user);
    await user.click(checkbox(region));
    release.resolve();
    expect(await within(region).findByText("Saved.")).toBeDefined();
    expect((checkbox(region) as HTMLInputElement).checked).toBe(true);
    // Saved, the box is what the account keeps, on again.
    await user.click(
      within(region).getByRole("button", { name: "Save email notifications" }),
    );
    await waitFor(() =>
      expect(sent).toEqual([
        { mention_emails: false },
        { mention_emails: true },
      ]),
    );
    expect((checkbox(region) as HTMLInputElement).checked).toBe(true);
  });

  // The box of a user who put it back as it was, saving nothing, or whose save
  // failed, has no choice of theirs to keep: it shows what the account keeps
  // once another device changes that, rather than the choice before, which
  // saving would write back.
  it.each([
    ["ticked again unsaved", false],
    ["ticked again after its save failed", true],
  ])("show the emails turned off elsewhere in a box %s", async (_, saves) => {
    const user = userEvent.setup();
    const account: AccountBody = { ...testAccount, email_verified: true };
    fakeApi((operation) => {
      if (operation === "getAccount") {
        return account;
      }
      throw new NetworkError(new TypeError("Failed to fetch"));
    });
    const { queryClient } = renderApp("/account", {
      session: testSession,
      account,
      instance: { ...testInstance, email_configured: true },
    });
    const region = await section();
    if (saves) {
      await saveMentionEmails(user);
      await within(region).findByRole("alert");
    } else {
      await user.click(checkbox(region));
    }
    expect((checkbox(region) as HTMLInputElement).checked).toBe(false);
    await user.click(checkbox(region));
    expect((checkbox(region) as HTMLInputElement).checked).toBe(true);
    act(() => {
      queryClient.setQueryData(accountQuery.queryKey, {
        ...account,
        mention_emails: false,
      });
    });
    await waitFor(() =>
      expect((checkbox(region) as HTMLInputElement).checked).toBe(false),
    );
  });

  // A save that waits for its turn is made with the session that the page has
  // by then, as of another account, which another tab signed in to meanwhile,
  // and whose own form the page does not show yet, as while the server does
  // not answer the account's read.
  it.each([
    ["the mention emails", saveLanguage, saveMentionEmails],
    ["the language", saveMentionEmails, saveLanguage],
  ])(
    "send no other account %s, which waited as another tab signed in",
    async (_, first, second) => {
      const user = userEvent.setup();
      const account: AccountBody = { ...testAccount, email_verified: true };
      const other: AccountBody = {
        ...account,
        id: "usr_other",
        email: "other@example.com",
      };
      let page = { session: testSession, account };
      let reads = 0;
      const release = Promise.withResolvers<void>();
      const answered = Promise.withResolvers<void>();
      const sentWith: string[] = [];
      fakeApi(async (operation, input) => {
        switch (operation) {
          case "getSession":
            return page.session;
          case "getAccount":
            if (page.account === other) {
              reads++;
              if (reads === 1) {
                throw new NetworkError(new TypeError("Failed to fetch"));
              }
              await answered.promise;
            }
            return page.account;
          case "updateAccount": {
            const { body, headers } = input as {
              body: Partial<AccountBody>;
              headers: { "X-CSRF-Token": string };
            };
            sentWith.push(headers["X-CSRF-Token"]);
            const answer = { ...page.account, ...body };
            await release.promise;
            return answer;
          }
        }
        throw new Error(`unexpected ${operation}`);
      });
      const { checkSession, queryClient } = renderApp("/account", {
        session: testSession,
        account,
        instance: { ...testInstance, email_configured: true },
      });
      await section();
      await first(user);
      await second(user);
      expect(queryClient.isMutating()).toBe(2);
      page = {
        session: { ...testSession, user_id: other.id, csrf_token: "other" },
        account: other,
      };
      await checkSession();
      // The form, still shown, has the other account's session by then.
      await new Promise((resolve) => setTimeout(resolve, 20));
      release.resolve();
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      expect(sentWith).not.toContain("other");
      answered.resolve();
      await waitFor(() =>
        expect(queryClient.getQueryData(accountQuery.queryKey)).toEqual(other),
      );
    },
  );

  // A save that waits for its turn is made with the session that the page has
  // by then once the user has left its form too, as after a change of the
  // password meanwhile, which gave the session another token: the server
  // would refuse the one before it, and the page say nothing of that.
  it.each([
    ["the mention emails", saveLanguage, saveMentionEmails, "Sessions"],
    ["the language", saveMentionEmails, saveLanguage, "Sessions"],
    ["a shortcut", saveLanguage, addShortcut, "Profile"],
  ])(
    "save %s, which waited as the user left the form, with the session's new token",
    async (_, first, second, next) => {
      const user = userEvent.setup();
      let account: AccountBody = { ...testAccount, email_verified: true };
      let session = testSession;
      const release = Promise.withResolvers<void>();
      const sentWith: string[] = [];
      fakeApi(async (operation, input) => {
        switch (operation) {
          case "getSession":
            return session;
          case "getAccount":
            return account;
          case "listSessions":
            return { items: [], next_cursor: null };
          case "updateAccount": {
            const { body, headers } = input as {
              body: Partial<AccountBody>;
              headers: { "X-CSRF-Token": string };
            };
            sentWith.push(headers["X-CSRF-Token"]);
            account = { ...account, ...body };
            const answer = account;
            await release.promise;
            return answer;
          }
        }
        throw new Error(`unexpected ${operation}`);
      });
      const { checkSession, queryClient } = renderApp("/account", {
        session: testSession,
        account,
        instance: { ...testInstance, email_configured: true },
      });
      await section();
      await first(user);
      await second(user);
      await user.click(screen.getByRole("link", { name: next }));
      await screen.findByRole("heading", {
        name: next === "Profile" ? "Account" : next,
        level: 1,
      });
      expect(queryClient.isMutating()).toBe(2);
      session = { ...testSession, csrf_token: "changed" };
      await checkSession();
      release.resolve();
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      expect(sentWith).toEqual([testSession.csrf_token, "changed"]);
    },
  );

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

  it("show as on in an account that the device kept before the setting", async () => {
    const { mention_emails: _, ...before } = testAccount;
    accountApi(testAccount);
    renderApp("/account", {
      session: testSession,
      account: before as AccountBody,
    });
    expect((checkbox(await section()) as HTMLInputElement).checked).toBe(true);
  });

  it("say that an instance without email emails no mention", async () => {
    accountApi(testAccount);
    renderApp("/account", { session: testSession, account: testAccount });
    const region = await section();
    expect(
      within(region).getByText(
        "This instance sends no email, so no mention is emailed to you until its operator sets email up.",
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
