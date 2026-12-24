import { join } from "node:path";
import type { PlaytestLinkBody } from "@storycreep/shared/api";
import { conformance, edited, readTree } from "@storycreep/shared/flow/testing";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { projectQuery } from "../project/queries";
import { renderApp, testAccount, testSession } from "../test/app";
import { fakeApi, refused, testProject } from "../test/fake";
import { zipOf } from "../test/release";

// A playtest link's page, which needs no account, and the links' section and
// dialog on the releases page (PRD FR-PLAY-07, plan item 135).

const files = readTree(join(conformance, "choices/snapshot"));

/** The answer of a link's release of the files played, as the API's client gives a zip. */
async function release(played: ReadonlyMap<string, Uint8Array> = files) {
  const zip = await zipOf(played as Map<string, Uint8Array<ArrayBuffer>>);
  return { arrayBuffer: async () => zip.buffer };
}

const content = () => within(screen.getByRole("main"));

describe("a playtest link's page", () => {
  it("plays the release without an account, and sends feedback on the node that the tester is at", async () => {
    const user = userEvent.setup();
    const call = fakeApi((operation) => {
      switch (operation) {
        case "loadPlaytest":
          return release();
        case "leavePlaytestFeedback":
          return undefined;
      }
      throw new Error(`unexpected ${operation}`);
    });
    renderApp("/playtest#token=prj_a.secret");
    await screen.findByRole("heading", { level: 1, name: "Choices" });
    expect(call.mock.calls[0]?.[1]).toEqual({
      body: { token: "prj_a.secret", schema: 1 },
    });
    const scene = screen.getByRole("region", { name: "Where you are" });
    expect(scene.textContent).toMatch(/^Hello, /);
    // The page shows itself without taking the focus from where it is.
    expect(document.activeElement).not.toBe(scene);
    const back = screen.getByRole("button", { name: "Step back" });
    expect(back).toHaveProperty("disabled", true);

    const offered = within(screen.getByRole("region", { name: "Choices" }));
    await user.click(offered.getAllByRole("button")[0] as HTMLElement);
    expect(scene.textContent).toMatch(/^Elara is calm/);
    expect(document.activeElement).toBe(scene);

    const text = screen.getByRole("textbox", { name: /tell the authors/ });
    await user.type(text, "The lamp is out.");
    await user.type(screen.getByRole("textbox", { name: /Your name/ }), "Petr");
    await user.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByText("Sent. Thank you.");
    expect(call.mock.lastCall?.slice(0, 2)).toEqual([
      "leavePlaytestFeedback",
      {
        body: {
          token: "prj_a.secret",
          body: "The lamp is out.",
          tester_name: "Petr",
          node_id: "nd_0000000000000000000000CHAT",
        },
      },
    ]);
    expect(text).toHaveProperty("value", "");
    // What was sent is said until the tester writes again.
    await user.type(text, "A");
    expect(screen.queryByText("Sent. Thank you.")).toBeNull();
  });

  it("describes the scene that takes the focus by its text, and by the error that stopped the story at it", async () => {
    const user = userEvent.setup();
    // Entering the node that the first choice leads to divides by zero.
    const broken = edited(files, {
      "boards/main.json": (f) => {
        const chat = f.nodes.find((n: { id: string }) => n.id.endsWith("CHAT"));
        const int = (value: number) => ({ kind: "lit", type: "int", value });
        chat.onEnter = {
          ast: {
            kind: "script",
            statements: [
              {
                kind: "assign",
                op: "=",
                target: {
                  kind: "var",
                  name: "gold",
                  ref: "var_0000000000000000000000CASH",
                },
                value: {
                  kind: "binary",
                  op: "mod",
                  left: int(1),
                  right: int(0),
                },
              },
            ],
          },
          source: "gold = 1 % 0",
        };
      },
    });
    fakeApi(() => release(broken));
    renderApp("/playtest#token=prj_a.secret");
    const scene = await screen.findByRole("region", { name: "Where you are" });
    const described = () =>
      scene
        .getAttribute("aria-describedby")
        ?.split(" ")
        .map((id) => document.getElementById(id)?.textContent);
    expect(described()).toEqual([expect.stringMatching(/^Hello, /)]);
    await user.click(
      within(screen.getByRole("region", { name: "Choices" })).getAllByRole(
        "button",
      )[0] as HTMLElement,
    );
    expect(document.activeElement).toBe(scene);
    expect(described()).toEqual([
      expect.stringMatching(/^Elara is /),
      expect.stringMatching(/^The story stopped here at an error in it\./),
    ]);
  });

  it("asks for the link's password, says that one is wrong, and sends the right one with the feedback", async () => {
    const user = userEvent.setup();
    const call = fakeApi((operation, input) => {
      const { password } = (input as { body: { password?: string } }).body;
      if (password !== "open sesame") {
        throw refused(403, { code: "playtest_password_required" });
      }
      return operation === "loadPlaytest" ? release() : undefined;
    });
    renderApp("/playtest#token=prj_a.secret");
    const password = await screen.findByLabelText("Password");
    expect(content().getByRole("alert").textContent).toBe("");
    await user.type(password, "guess");
    await user.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByText(/This is not the playtest's password/);
    expect(document.activeElement).toBe(password);
    await user.clear(password);
    await user.type(password, "open sesame{Enter}");
    const scene = await screen.findByRole("region", { name: "Where you are" });
    // The password's form is gone, and the scene that follows it has the
    // focus.
    expect(document.activeElement).toBe(scene);
    await user.type(
      screen.getByRole("textbox", { name: /tell the authors/ }),
      "Good.",
    );
    await user.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByText("Sent. Thank you.");
    expect(call.mock.lastCall?.[1]).toMatchObject({
      body: { password: "open sesame" },
    });
  });

  // Verifies: FR-PLAY-07/AC2
  it("says that a link does not work, and keeps the feedback that a link revoked meanwhile refused", async () => {
    const user = userEvent.setup();
    let revoked = false;
    fakeApi((operation) => {
      if (revoked) {
        throw refused(404, { code: "playtest_link_invalid" });
      }
      return operation === "loadPlaytest" ? release() : undefined;
    });
    renderApp("/playtest#token=prj_a.secret");
    await screen.findByRole("region", { name: "Where you are" });
    revoked = true;
    const text = screen.getByRole("textbox", { name: /tell the authors/ });
    await user.type(text, "The lamp is out.");
    await user.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByText(/this playtest link no longer works/);
    expect(text).toHaveProperty("value", "The lamp is out.");
    // What the page plays needs nothing of the link.
    await user.click(
      within(screen.getByRole("region", { name: "Choices" })).getAllByRole(
        "button",
      )[0] as HTMLElement,
    );
    expect(
      screen.getByRole("region", { name: "Where you are" }).textContent,
    ).toMatch(/^Elara is calm/);
  });

  it("says that a playtest has taken all the feedback of an hour, and when it takes more, rather than that this tester sent too much", async () => {
    const user = userEvent.setup();
    let bucket = "playtest_feedback";
    fakeApi((operation) => {
      if (operation === "loadPlaytest") {
        return release();
      }
      throw refused(
        429,
        { code: "rate_limited", details: { reason: "rate", bucket } },
        { "Retry-After": "1501" },
      );
    });
    renderApp("/playtest#token=prj_a.secret");
    const text = await screen.findByRole("textbox", {
      name: /tell the authors/,
    });
    await user.type(text, "The lamp is out.");
    await user.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByText(
      /this playtest has taken all the feedback .* in 26 minutes\./,
    );
    expect(text).toHaveProperty("value", "The lamp is out.");
    // The limit of the address, whose requests are the tester's own.
    bucket = "playtest";
    await user.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByText(/^Too many requests/);
  });

  it("says that a link does not work, of one revoked or cut short, and of an address without one", async () => {
    fakeApi(() => {
      throw refused(404, { code: "playtest_link_invalid" });
    });
    const { unmount } = renderApp("/playtest#token=prj_a.secret");
    await screen.findByText(/This playtest link does not work/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    unmount();
    renderApp("/playtest");
    await screen.findByText(/This address has no playtest in it/);
  });

  it("keeps what the tester is writing, and where they are, once another tab has signed in", async () => {
    const user = userEvent.setup();
    let session: typeof testSession | null = null;
    fakeApi((operation) => {
      switch (operation) {
        case "loadPlaytest":
          return release();
        case "getSession":
          if (session === null) {
            throw refused(401, { code: "unauthenticated" });
          }
          return session;
        case "getAccount":
          return testAccount;
      }
      throw new Error(`unexpected ${operation}`);
    });
    const { checkSession } = renderApp("/playtest#token=prj_a.secret");
    const scene = await screen.findByRole("region", { name: "Where you are" });
    await user.click(
      within(screen.getByRole("region", { name: "Choices" })).getAllByRole(
        "button",
      )[0] as HTMLElement,
    );
    await user.type(
      screen.getByRole("textbox", { name: /tell the authors/ }),
      "The lamp is out.",
    );
    await user.type(screen.getByRole("textbox", { name: /Your name/ }), "Petr");
    session = testSession;
    await checkSession();
    await waitFor(() => expect(scene.isConnected).toBe(false));
    expect(
      (await screen.findByRole("region", { name: "Where you are" }))
        .textContent,
    ).toMatch(/^Elara is calm/);
    expect(
      screen.getByRole("textbox", { name: /tell the authors/ }),
    ).toHaveProperty("value", "The lamp is out.");
    expect(screen.getByRole("textbox", { name: /Your name/ })).toHaveProperty(
      "value",
      "Petr",
    );
  });

  it("says what became of feedback that was on its way as the page showed itself anew, and sends it once", async () => {
    const user = userEvent.setup();
    let session: typeof testSession | null = null;
    let answer: (refusal?: Error) => void = () => {};
    const call = fakeApi((operation) => {
      switch (operation) {
        case "loadPlaytest":
          return release();
        case "getSession":
          if (session === null) {
            throw refused(401, { code: "unauthenticated" });
          }
          return session;
        case "getAccount":
          return testAccount;
        case "leavePlaytestFeedback":
          return new Promise<void>((resolve, reject) => {
            answer = (refusal) =>
              refusal === undefined ? resolve() : reject(refusal);
          });
      }
      throw new Error(`unexpected ${operation}`);
    });
    const { checkSession } = renderApp("/playtest#token=prj_a.secret");
    const text = () =>
      screen.getByRole("textbox", { name: /tell the authors/ });
    const send = () => screen.getByRole("button", { name: "Send feedback" });
    /** Sends the feedback, and has another tab change the page's session before the answer. */
    const sendAcross = async (next: typeof testSession | null) => {
      await user.click(send());
      const form = text();
      session = next;
      await checkSession();
      await waitFor(() => expect(form.isConnected).toBe(false));
      // It is on its way still, and cannot be sent again, nor changed.
      await waitFor(() => expect(send()).toHaveProperty("disabled", true));
      expect(text()).toHaveProperty("readOnly", true);
    };
    await screen.findByRole("region", { name: "Where you are" });

    await user.type(text(), "  The lamp is out. ");
    await sendAcross(testSession);
    answer();
    await screen.findByText("Sent. Thank you.");
    expect(text()).toHaveProperty("value", "");

    // The answer to the next is a refusal, of the text, which the page keeps.
    await user.type(text(), "It is dark.");
    expect(screen.queryByText("Sent. Thank you.")).toBeNull();
    await sendAcross(null);
    answer(refused(404, { code: "playtest_link_invalid" }));
    await screen.findByText(/this playtest link no longer works/);
    expect(text()).toHaveProperty("value", "It is dark.");
    expect(send()).toHaveProperty("disabled", false);
    expect(
      call.mock.calls.flatMap(([op, input]) =>
        op === "leavePlaytestFeedback"
          ? [(input as { body: { body: string } }).body.body]
          : [],
      ),
    ).toEqual(["The lamp is out.", "It is dark."]);
  });

  it("asks once for a release that it cannot play, says so, and does not offer to try again", async () => {
    const call = fakeApi(() => ({
      arrayBuffer: async () => new TextEncoder().encode("no zip").buffer,
    }));
    renderApp("/playtest#token=prj_a.secret");
    await screen.findByText(/This version cannot be played here/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(call.mock.calls.map(([op]) => op)).toEqual(["loadPlaytest"]);
  });

  it("offers to try again what the server could not answer", async () => {
    const user = userEvent.setup();
    let limited = true;
    fakeApi(() => {
      if (limited) {
        throw refused(429, { code: "rate_limited" }, { "Retry-After": "30" });
      }
      return release();
    });
    renderApp("/playtest#token=prj_a.secret");
    await screen.findByText(/30 seconds/);
    limited = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("region", { name: "Where you are" });
  });
});

describe("the playtest links of the releases page", () => {
  const link: PlaytestLinkBody = {
    id: "ptl_a",
    project_id: testProject.id,
    snapshot_id: "snp_a",
    version: "1.2.0",
    name: "Friends",
    has_password: true,
    created_by: { id: "usr_test", display_name: "Jo" },
    created_at: "2026-12-01T10:00:00Z",
    expires_at: "2026-12-08T10:00:00Z",
    expired: false,
    works: true,
  };
  const snapshot = {
    id: "snp_a",
    project_id: testProject.id,
    version: "1.2.0",
    status: "ready",
    note: "",
    published_at: "2026-12-01T09:00:00Z",
    published_by_name: "Jo",
  };

  /** Answers the releases page of project, whose links are links, both as they are when it asks. */
  function serve(project: object, links: PlaytestLinkBody[]) {
    return fakeApi((operation, input) => {
      switch (operation) {
        case "getProject":
          return { ...testProject, ...project };
        case "listSnapshots":
          return { items: [snapshot], next_cursor: null };
        case "listPlaytestLinks":
          return { items: [...links], next_cursor: null };
        case "createPlaytestLink": {
          const { body } = input as { body: { name: string } };
          const made = { ...link, id: "ptl_b", name: body.name };
          links.unshift(made);
          return {
            link: made,
            url: "https://story.example/app/playtest#token=prj_a.secret",
          };
        }
        case "revokePlaytestLink":
          links.shift();
          return undefined;
      }
      return { items: [], next_cursor: null };
    });
  }

  it("makes a link, shows its URL once, lists it, and revokes it once confirmed", async () => {
    const user = userEvent.setup();
    const call = serve({}, []);
    renderApp(`/projects/${testProject.id}/releases`, { session: testSession });
    await screen.findByText(/There are no playtest links/);
    await user.click(
      screen.getByRole("button", { name: "Make a playtest link to 1.2.0" }),
    );
    let dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText("Name"), "Friends");
    await user.selectOptions(dialog.getByLabelText("Works for"), "30 days");
    await user.type(
      dialog.getByLabelText("Password (optional)"),
      "open sesame",
    );
    await user.click(dialog.getByRole("button", { name: "Make link" }));
    expect(await dialog.findByLabelText("Link")).toHaveProperty(
      "value",
      "https://story.example/app/playtest#token=prj_a.secret",
    );
    expect(
      call.mock.calls.find(([op]) => op === "createPlaytestLink")?.[1],
    ).toMatchObject({
      path: { project_id: testProject.id },
      body: {
        snapshot_id: "snp_a",
        name: "Friends",
        expires_in_days: 30,
        password: "open sesame",
      },
    });
    await user.click(dialog.getByRole("button", { name: "Done" }));
    const list = await screen.findByRole("list", { name: "Playtest links" });
    expect(within(list).getByText("Friends · release 1.2.0")).toBeDefined();

    // The dialog opened again makes another, and shows nothing of the last.
    await user.click(
      screen.getByRole("button", { name: "Make a playtest link to 1.2.0" }),
    );
    dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByLabelText("Link")).toBeNull();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    await user.click(within(list).getByRole("button", { name: "Revoke" }));
    const confirm = within(await screen.findByRole("alertdialog"));
    await user.click(confirm.getByRole("button", { name: "Revoke" }));
    await screen.findByText(/There are no playtest links/);
    // The item is gone, and a live region says why.
    expect(
      (await screen.findByText(/^Link Friends revoked/)).closest(
        "[role=status]",
      ),
    ).not.toBeNull();
    expect(
      call.mock.calls.find(([op]) => op === "revokePlaytestLink")?.[1],
    ).toMatchObject({ path: { link_id: "ptl_b" } });
  });

  it("says why a link does not work, that it expired or that its maker may make none, and until when another does", async () => {
    serve({}, [
      { ...link, name: "Works" },
      { ...link, id: "ptl_b", name: "Expired", expired: true, works: false },
      { ...link, id: "ptl_c", name: "Stopped", works: false },
    ]);
    renderApp(`/projects/${testProject.id}/releases`, { session: testSession });
    const list = await screen.findByRole("list", { name: "Playtest links" });
    const said = (name: string) =>
      within(list)
        .getAllByRole("listitem")
        .find((item) => item.textContent?.startsWith(name))?.textContent;
    expect(said("Works")).toMatch(/Works until/);
    expect(said("Expired")).toMatch(/Expired Dec/);
    expect(said("Stopped")).toMatch(/Does not work, because whoever made it/);
    expect(said("Stopped")).not.toMatch(/Works until/);
  });

  it("keeps a new link's URL on the page once another member archives the project", async () => {
    const user = userEvent.setup();
    const project: { archived_at?: string } = {};
    serve(project, []);
    const { queryClient } = renderApp(`/projects/${testProject.id}/releases`, {
      session: testSession,
    });
    await screen.findByText(/There are no playtest links/);
    await user.click(
      screen.getByRole("button", { name: "Make a playtest link to 1.2.0" }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText("Name"), "Friends");
    await user.click(dialog.getByRole("button", { name: "Make link" }));
    await dialog.findByLabelText("Link");
    project.archived_at = "2026-12-02T10:00:00Z";
    await queryClient.invalidateQueries();
    await waitFor(() =>
      expect(
        queryClient.getQueryData<{ archived_at?: string }>(
          projectQuery(testProject.id).queryKey,
        )?.archived_at,
      ).toBeDefined(),
    );
    expect(dialog.getByLabelText("Link")).toHaveProperty(
      "value",
      "https://story.example/app/playtest#token=prj_a.secret",
    );
    await user.click(dialog.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.queryByRole("button", { name: /Make a playtest link/ }),
    ).toBeNull();
  });

  it("says anew that a link was revoked, of one of the same name as the last", async () => {
    const user = userEvent.setup();
    const links = [link, { ...link, id: "ptl_b" }];
    let answer = () => {};
    fakeApi((operation) => {
      switch (operation) {
        case "getProject":
          return testProject;
        case "listSnapshots":
          return { items: [snapshot], next_cursor: null };
        case "listPlaytestLinks":
          return { items: [...links], next_cursor: null };
        case "revokePlaytestLink":
          return new Promise<void>((resolve) => {
            answer = () => {
              links.shift();
              resolve();
            };
          });
      }
      return { items: [], next_cursor: null };
    });
    renderApp(`/projects/${testProject.id}/releases`, { session: testSession });
    const revoke = async () => {
      const [first] = await screen.findAllByRole("button", { name: "Revoke" });
      await user.click(first as HTMLElement);
      const confirm = within(await screen.findByRole("alertdialog"));
      await user.click(confirm.getByRole("button", { name: "Revoke" }));
    };
    await revoke();
    answer();
    await screen.findByText(/^Link Friends revoked/);
    await revoke();
    await waitFor(() =>
      expect(screen.queryByText(/^Link Friends revoked/)).toBeNull(),
    );
    answer();
    await screen.findByText(/^Link Friends revoked/);
  });

  it("says anew that a link was revoked, of one of the same name whose revocation began before the list was read without the last", async () => {
    const user = userEvent.setup();
    const links = [link, { ...link, id: "ptl_b" }];
    // The first revocation is answered at once, and the read of the list
    // after it once the test lets it be, as is the second revocation.
    const read = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    let revocations = 0;
    fakeApi(async (operation) => {
      switch (operation) {
        case "getProject":
          return testProject;
        case "listSnapshots":
          return { items: [snapshot], next_cursor: null };
        case "listPlaytestLinks":
          if (revocations > 0) {
            await read.promise;
          }
          return { items: [...links], next_cursor: null };
        case "revokePlaytestLink":
          revocations++;
          if (revocations === 2) {
            await second.promise;
          }
          links.shift();
          return undefined;
      }
      return { items: [], next_cursor: null };
    });
    renderApp(`/projects/${testProject.id}/releases`, { session: testSession });
    const list = await screen.findByRole("list", { name: "Playtest links" });
    const revoke = async (i: number) => {
      const buttons = within(list).getAllByRole("button", { name: "Revoke" });
      await user.click(buttons[i] as HTMLElement);
      const confirm = within(await screen.findByRole("alertdialog"));
      await user.click(confirm.getByRole("button", { name: "Revoke" }));
    };
    await revoke(0);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await revoke(1);
    await waitFor(() => expect(revocations).toBe(2));
    read.resolve();
    const first = await screen.findByText(/^Link Friends revoked/);
    second.resolve();
    // The second message is another element, which the live region says.
    await waitFor(() => expect(first.isConnected).toBe(false));
    const last = screen.getByText(/^Link Friends revoked/);
    expect(last.textContent).toBe(first.textContent);
    expect(last.closest("[role=status]")).not.toBeNull();
  });

  it("takes a link that another editor revoked for revoked, but not one of a project that is gone, whose links work still", async () => {
    const user = userEvent.setup();
    let links: PlaytestLinkBody[] | "gone" = [link];
    fakeApi((operation) => {
      switch (operation) {
        case "getProject":
          return testProject;
        case "listSnapshots":
          return { items: [snapshot], next_cursor: null };
        case "listPlaytestLinks":
          if (links !== "gone") {
            return { items: links, next_cursor: null };
          }
          throw refused(404, { code: "not_found" });
        case "revokePlaytestLink":
          // Of a link that is revoked, and of a project that is gone, alike.
          throw refused(404, { code: "not_found" });
      }
      return { items: [], next_cursor: null };
    });
    renderApp(`/projects/${testProject.id}/releases`, { session: testSession });
    await user.click(await screen.findByRole("button", { name: "Revoke" }));
    const confirm = within(await screen.findByRole("alertdialog"));
    links = "gone";
    await user.click(confirm.getByRole("button", { name: "Revoke" }));
    await confirm.findByText(/^The link was not revoked, because the project/);
    expect(screen.queryByText(/^Link Friends revoked/)).toBeNull();
    links = [];
    await user.click(confirm.getByRole("button", { name: "Revoke" }));
    await screen.findByText(/^Link Friends revoked/);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("says that it reads the links until it has them", async () => {
    let answer = (_: unknown) => {};
    fakeApi((operation) => {
      switch (operation) {
        case "getProject":
          return { ...testProject, role: "editor" };
        case "listSnapshots":
          return { items: [snapshot], next_cursor: null };
        case "listPlaytestLinks":
          return new Promise((resolve) => {
            answer = resolve;
          });
      }
      return { items: [], next_cursor: null };
    });
    renderApp(`/projects/${testProject.id}/releases`, { session: testSession });
    const section = await screen.findByRole("region", {
      name: "Playtest links",
    });
    within(section).getByText("Reading the playtest links…");
    answer({ items: [], next_cursor: null });
    await within(section).findByText(/There are no playtest links/);
    expect(within(section).queryByText(/Reading/)).toBeNull();
  });

  it("shows no links to a role below editor, and offers none to make on an archived project", async () => {
    const viewer = serve({ role: "viewer" }, [link]);
    const { unmount } = renderApp(`/projects/${testProject.id}/releases`, {
      session: testSession,
    });
    await screen.findByRole("heading", { level: 2, name: /1\.2\.0/ });
    expect(viewer.mock.calls.map(([op]) => op)).not.toContain(
      "listPlaytestLinks",
    );
    expect(
      screen.queryByRole("button", { name: /Make a playtest link/ }),
    ).toBeNull();
    unmount();
    serve({ archived_at: "2026-12-02T10:00:00Z" }, [link]);
    renderApp(`/projects/${testProject.id}/releases`, { session: testSession });
    const list = await screen.findByRole("list", { name: "Playtest links" });
    await waitFor(() =>
      expect(
        within(list).getByRole("button", { name: "Revoke" }),
      ).toBeDefined(),
    );
    expect(
      screen.queryByRole("button", { name: /Make a playtest link/ }),
    ).toBeNull();
  });

  it("says how to make a link where there is none, but not on an archived project, which gains none", async () => {
    serve({}, []);
    const { unmount } = renderApp(`/projects/${testProject.id}/releases`, {
      session: testSession,
    });
    const none = await screen.findByText(/^There are no playtest links/);
    expect(none.textContent).toMatch(/Make one from a ready release/);
    unmount();
    serve({ archived_at: "2026-12-02T10:00:00Z" }, []);
    renderApp(`/projects/${testProject.id}/releases`, { session: testSession });
    expect(
      (await screen.findByText(/^There are no playtest links/)).textContent,
    ).toBe("There are no playtest links.");
  });
});
