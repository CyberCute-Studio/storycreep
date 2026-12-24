import "fake-indexeddb/auto";
import { newId } from "@storycreep/shared/ids";
import { onlineManager } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { I18nextProvider } from "react-i18next";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { App } from "../App";
import { createErrorLog } from "../errors/log";
import { createAppI18n } from "../i18n";
import { openWait } from "../offline/db";
import { sampleProject } from "../test/sample";
import { openDemo } from "./app";
import { runAsDemo } from "./mode";
import { Failed, Resume, start } from "./start";
import { type DemoStore, tabDemo } from "./store";
import { demoCatalogs } from "./words";

// The demo's pages (PRD FR-PUB-03), as its entry opens them over the tab's
// demo, with a fetch that fails the test if it is called: the banner, the
// sample at its entry, what needs a server disabled with why, a change that
// a reload finds again, and what ends the demo.

let asPage: () => void;
const fetch = vi.fn();

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("fetch", fetch);
  window.history.replaceState(null, "", "/demo");
  onlineManager.setOnline(false);
  asPage = runAsDemo();
});

afterEach(() => {
  asPage();
  onlineManager.setOnline(true);
  // Verifies by itself that no page asked the server for anything (AC1).
  expect(fetch).not.toHaveBeenCalled();
  expect(document.cookie).toBe("");
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

/** Opens the tab's demo at hash, an address within it, as a load of the page does. */
async function openAt(hash = "", languages = ["en"]) {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
  onTestFinished(() => void vi.restoreAllMocks());
  window.history.replaceState(null, "", `/demo${hash}`);
  const store: DemoStore = await tabDemo(window.sessionStorage, undefined);
  if (!store.kept) {
    await store.seed(await sampleProject());
  }
  const log = createErrorLog();
  const i18n = createAppI18n(
    languages,
    document.documentElement,
    demoCatalogs(),
  );
  const page = { restart: vi.fn(), leave: vi.fn(), reload: vi.fn() };
  const { queryClient, documents, router } = openDemo(store, {
    i18n,
    log,
    page,
  });
  const view = render(
    <App i18n={i18n} queryClient={queryClient} router={router} log={log} />,
  );
  /** Has the page go, as a reload does, once it has written what it changed. */
  let gone = false;
  const unload = async () => {
    if (gone) {
      return;
    }
    gone = true;
    view.unmount();
    await documents.whenWritten(openWait);
    documents.close();
    await documents.whenLetGo(openWait);
    await store.db.close();
  };
  onTestFinished(unload);
  return { store, router, log, page, documents, unload };
}

describe("the demo", () => {
  // Verifies: FR-PUB-03/AC1, FR-PUB-03/AC2
  it("opens the sample at its entry, under a banner that says that nothing is saved, and where to sign up or host it", async () => {
    const { log } = await openAt();
    await screen.findByRole("heading", { name: "Harbour Intro" });
    const banner = screen.getByRole("region", { name: "Demo" });
    expect(banner.textContent).toContain("Nothing is saved");
    const link = (name: string) =>
      within(banner).getByRole("link", { name }).getAttribute("href");
    expect(link("Sign up")).toBe("/app/signup");
    expect(link("Host it yourself")).toBe("/self-hosting");
    expect(window.location.pathname).toBe("/demo");
    expect(window.location.hash).toMatch(/^#\/projects\/prj_\w+\/boards\/bd_/);
    expect(log.entries()).toEqual([]);
  });

  // Verifies: FR-PUB-03/AC3
  it("shows the pages that need a server disabled in the navigation, with why, and the others as links", async () => {
    await openAt();
    const nav = await screen.findByRole("navigation", { name: /project/i });
    const entries = within(nav).getAllByRole("link");
    const disabled = entries.filter(
      (e) => e.getAttribute("aria-disabled") === "true",
    );
    expect(disabled.map((e) => e.textContent)).toEqual([
      "Search",
      "Statistics",
      "Releases",
      "Comments",
      "Trash",
      "Access",
      "Settings",
    ]);
    for (const entry of disabled) {
      expect(entry.getAttribute("href")).toBeNull();
      const why = document.getElementById(
        entry.getAttribute("aria-describedby") ?? "",
      );
      expect(why?.textContent).toMatch(/need a server/);
    }
    expect(
      entries.filter((e) => !disabled.includes(e)).map((e) => e.textContent),
    ).toEqual([
      "Boards",
      "Variables",
      "Components",
      "Component types",
      "Functions",
      "Validation",
      "Dependencies",
    ]);
  });

  // Verifies: FR-PUB-03/AC3
  it("says of each page that needs a server that it does, and leads back to the project", async () => {
    const { store, router, log } = await openAt();
    await screen.findByRole("heading", { name: "Harbour Intro" });
    for (const to of [
      "/search",
      "/statistics",
      "/releases",
      "/comments",
      "/trash",
      "/access",
      "/settings",
    ]) {
      await router.navigate({ href: `/projects/${store.projectId}${to}` });
      expect(
        await screen.findByRole("heading", {
          name: "This page needs a server",
        }),
        to,
      ).toBeTruthy();
    }
    for (const href of ["/projects", "/account", "/notifications", "/login"]) {
      await router.navigate({ href });
      expect(
        await screen.findByRole("heading", {
          name: "This page needs a server",
        }),
        href,
      ).toBeTruthy();
    }
    await userEvent.click(
      screen.getByRole("link", { name: "Go to the project" }),
    );
    // The board that it showed last.
    await screen.findByRole("heading", { name: "Harbour Intro" });
    expect(log.entries()).toEqual([]);
  });

  // Verifies: FR-PUB-03/AC2
  it("keeps a change, which a reload of the tab finds again", async () => {
    const user = userEvent.setup();
    const first = await openAt();
    await screen.findByRole("heading", { name: "Harbour Intro" });
    const at = `#/projects/${first.store.projectId}/variables`;
    await first.router.navigate({ href: at.slice(1) });
    await user.click(
      await screen.findByRole("button", { name: "New variable" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByRole("textbox", { name: "Key" }),
      "storm_near",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Create the variable" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await screen.findAllByText("storm_near")).length).toBeGreaterThan(
      0,
    );
    await first.unload();

    const again = await openAt(at);
    expect(again.store.kept).toBe(true);
    expect((await screen.findAllByText("storm_near")).length).toBeGreaterThan(
      0,
    );
    expect(again.log.entries()).toEqual([]);
  });

  // Verifies: FR-PUB-03/AC5
  it("asks before it starts over or leaves, and then deletes the demo", async () => {
    const user = userEvent.setup();
    for (const [button, ends] of [
      ["Start over", "restart"],
      ["Delete and leave", "leave"],
    ] as const) {
      const { page, unload } = await openAt();
      await user.click(
        await screen.findByRole("button", { name: "Start over…" }),
      );
      const dialog = await screen.findByRole("dialog");
      expect(page[ends]).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole("button", { name: button }));
      await waitFor(() => expect(page[ends]).toHaveBeenCalledOnce());
      expect(await indexedDB.databases()).toEqual([]);
      expect(Object.keys(window.sessionStorage)).toEqual([]);
      expect(Object.keys(window.localStorage)).toEqual([]);
      await unload();
    }
  });

  it("says so where the browser does not delete it, and lets the visitor try again", async () => {
    const user = userEvent.setup();
    const { store, page } = await openAt();
    vi.spyOn(store.db, "end").mockRejectedValueOnce(new Error("refused"));
    await user.click(
      await screen.findByRole("button", { name: "Start over…" }),
    );
    const dialog = await screen.findByRole("dialog");
    const button = within(dialog).getByRole("button", { name: "Start over" });
    await user.click(button);
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "could not delete the demo",
    );
    expect(page.restart).not.toHaveBeenCalled();
    // The tab has the demo still, for a page loaded anew.
    expect(store.projectId).not.toBe("");
    await user.click(button);
    await waitFor(() => expect(page.restart).toHaveBeenCalledOnce());
  });

  // Verifies: FR-PUB-03/AC2
  it("loads the page anew once the visitor cancels after that, as this one has let go of the demo", async () => {
    const user = userEvent.setup();
    const { store, page } = await openAt();
    vi.spyOn(store.db, "end").mockRejectedValueOnce(new Error("refused"));
    await user.click(
      await screen.findByRole("button", { name: "Start over…" }),
    );
    const dialog = await screen.findByRole("dialog");
    const button = (name: string) =>
      within(dialog).getByRole("button", { name });
    await user.click(button("Delete and leave"));
    await within(dialog).findByRole("alert");
    expect(page.reload).not.toHaveBeenCalled();
    await user.click(button("Cancel"));
    expect(page.reload).toHaveBeenCalledOnce();
    expect(page.leave).not.toHaveBeenCalled();
  });

  // Verifies: FR-PUB-03/AC2
  it("refuses what the server would refuse, at the form's field, and lists what uses what is to be deleted", async () => {
    const user = userEvent.setup();
    const { store, router } = await openAt();
    await screen.findByRole("heading", { name: "Harbour Intro" });
    await router.navigate({ href: `/projects/${store.projectId}/variables` });
    await user.click(
      await screen.findByRole("button", { name: "New variable" }),
    );
    const dialog = await screen.findByRole("dialog");
    const key = within(dialog).getByRole("textbox", { name: "Key" });
    const create = within(dialog).getByRole("button", {
      name: "Create the variable",
    });
    await user.type(key, "gold amount");
    await user.click(create);
    expect(
      await within(dialog).findByText(/^A key is at most 64 letters/),
    ).toBeTruthy();
    await user.clear(key);
    await user.type(key, "coins");
    await user.click(create);
    expect(
      await within(dialog).findByText(/^Another variable of its scope/),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await user.click(await screen.findByRole("button", { name: /^has_oil/ }));
    await user.click(
      await screen.findByRole("button", { name: "Delete the variable" }),
    );
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: /^Delete/ }));
    expect(
      await within(confirm).findByText(/So it was not deleted\.$/),
    ).toBeTruthy();
    expect(
      within(within(confirm).getByRole("list")).getAllByRole("listitem").length,
    ).toBeGreaterThan(1);
    await user.click(within(confirm).getByRole("button", { name: /anyway/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.queryByRole("button", { name: /^has_oil/ })).toBeNull();
  });

  // Verifies: FR-PUB-03/AC2
  it("declares a host function, which it says that it keeps, once its name is one that no other has", async () => {
    const user = userEvent.setup();
    const { store, router } = await openAt();
    await screen.findByRole("heading", { name: "Harbour Intro" });
    await router.navigate({ href: `/projects/${store.projectId}/functions` });
    const create = async (name: string) => {
      await user.click(
        await screen.findByRole("button", { name: "New function" }),
      );
      const dialog = await screen.findByRole("dialog");
      if (name !== "") {
        await user.type(
          within(dialog).getByRole("textbox", { name: "Name" }),
          name,
        );
      }
      await user.click(
        within(dialog).getByRole("button", { name: "Create the function" }),
      );
      return dialog;
    };
    const nameless = await create("");
    expect(
      await within(nameless).findByText(/^A name is at most 64 characters/),
    ).toBeTruthy();
    await user.click(within(nameless).getByRole("button", { name: "Cancel" }));
    await create("has_item");
    expect(
      await screen.findByText("Function has_item is kept in this demo."),
    ).toBeTruthy();
    const taken = await create("has_item");
    expect(
      await within(taken).findByText(/^Another function of the project/),
    ).toBeTruthy();
    await user.click(within(taken).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Delete has_item" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    expect(
      await screen.findByText("Function has_item was deleted."),
    ).toBeTruthy();
  });

  // Verifies: FR-PUB-03/AC2
  it("deletes a variable, with its uses, and lists the jumpers to a board, while the project has a board that the visitor made and has not opened since the page loaded", async () => {
    const user = userEvent.setup();
    const first = await openAt();
    await screen.findByRole("heading", { name: "Harbour Intro" });
    const boards = `/projects/${first.store.projectId}`;
    /** Deletes the variable of key on the variables' page, forced where used says that something uses it, which the dialog then lists. */
    const deleteVariable = async (
      router: typeof first.router,
      key: string,
      used = false,
    ) => {
      await router.navigate({ href: `${boards}/variables` });
      await user.click(
        await screen.findByRole("button", { name: new RegExp(`^${key}`) }),
      );
      await user.click(
        await screen.findByRole("button", { name: "Delete the variable" }),
      );
      const confirm = await screen.findByRole("alertdialog");
      await user.click(
        within(confirm).getByRole("button", { name: /^Delete/ }),
      );
      if (used) {
        await within(confirm).findByText(/So it was not deleted\.$/);
        expect(within(confirm).getAllByRole("listitem")).toHaveLength(1);
        await user.click(
          within(confirm).getByRole("button", { name: /anyway/i }),
        );
      }
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(
        screen.queryByRole("button", { name: new RegExp(`^${key}`) }),
      ).toBeNull();
    };
    const variable = (key: string) => ({
      type: "variable.create" as const,
      payload: {
        id: newId("variable"),
        scope: "global" as const,
        key,
        type: "int" as const,
      },
    });
    const doc = first.documents.get(first.store.projectId);
    await doc.send([variable("lone"), variable("other")]);
    // A board made in the tree, which stays on the tree's page.
    await first.router.navigate({ href: boards });
    await user.click(await screen.findByRole("button", { name: "New board" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Cave");
    await user.click(within(dialog).getByRole("button", { name: /^Create/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await deleteVariable(first.router, "lone");

    // A node of the visitor's on it that uses the other variable, and a
    // jumper to a node of the sample's.
    const { view } = doc.store.getState();
    const cave = [...view.boards.values()].find((b) => b.name === "Cave");
    const target = [...view.nodes.values()].find(
      (n) =>
        n.type === "element" &&
        view.boards.get(n.board_id)?.name === "Harbourmaster",
    );
    await doc.send([
      {
        type: "node.create",
        payload: {
          id: newId("node"),
          board_id: cave?.id ?? "",
          type: "element",
          position: { x: 0, y: 200 },
          on_enter: "other = 1",
        },
      },
      {
        type: "node.create",
        payload: {
          id: newId("node"),
          board_id: cave?.id ?? "",
          type: "jumper",
          title: "Back to the office",
          position: { x: 0, y: 0 },
          target: { board_id: target?.board_id, node_id: target?.id },
        },
      },
    ]);
    await first.unload();

    // Loaded anew, on a page that does not show the board.
    const again = await openAt(`#${boards}/variables`);
    await deleteVariable(again.router, "other", true);
    await again.router.navigate({ href: boards });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbourmaster" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(
      within(confirm)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toContainEqual(expect.stringContaining("Back to the office"));
  });

  it("leaves what undo took out as it is where a change is refused, which changes nothing", async () => {
    const { store, documents } = await openAt();
    await screen.findByRole("heading", { name: "Harbour Intro" });
    const doc = documents.get(store.projectId);
    const create = (key: string) =>
      doc.send([
        {
          type: "variable.create",
          payload: { id: newId("variable"), scope: "global", key, type: "int" },
        },
      ]);
    await create("storm_near");
    await doc.undo();
    expect(doc.store.getState().redoable).toBe(1);
    await expect(create("not a key")).rejects.toThrow("key_invalid");
    expect(doc.store.getState().redoable).toBe(1);
    await doc.redo();
    await expect(create("storm_near")).rejects.toThrow("key_taken");
  });

  // Verifies: FR-PUB-03/AC3
  it("has no page of a board that the project does not have, rather than say that it needs a server", async () => {
    const { store, router, log } = await openAt();
    await screen.findByRole("heading", { name: "Harbour Intro" });
    await router.navigate({
      href: `/projects/${store.projectId}/boards/${newId("board")}`,
    });
    expect(
      await screen.findByRole("heading", { name: "Page not found" }),
    ).toBeTruthy();
    expect(log.entries()).toEqual([]);
  });

  it("speaks Czech to a browser that does, and leads to the site's Czech pages", async () => {
    await openAt("", ["cs"]);
    const link = await screen.findByRole("link", { name: "Provozovat u sebe" });
    expect(link.getAttribute("href")).toBe("/cs/self-hosting");
  });
});

describe("what the demo's page shows before the app", () => {
  const shown = (page: React.ReactNode) =>
    render(
      <I18nextProvider
        i18n={createAppI18n(["en"], document.documentElement, demoCatalogs())}
      >
        {page}
      </I18nextProvider>,
    );

  // Verifies: FR-PUB-03/AC2
  it("says that the demo starts, once that takes a while, and that it could not where the browser has no database", async () => {
    vi.stubGlobal("indexedDB", undefined);
    let grant = () => {};
    vi.stubGlobal("navigator", {
      ...navigator,
      languages: ["en"],
      locks: {
        request: (_name: string, _options: object, granted: () => void) =>
          new Promise<never>(() => {
            grant = granted;
          }),
      },
    });
    const container = document.body.appendChild(document.createElement("div"));
    onTestFinished(() => container.remove());
    const started = start(container);
    expect(container.textContent).toBe("");
    await within(container).findByRole(
      "heading",
      { name: "The demo is starting…" },
      { timeout: 5_000 },
    );
    grant();
    await started;
    await within(container).findByRole("heading", {
      name: "The demo could not start",
    });
    // The tab keeps nothing of the demo that could not be made.
    expect(Object.keys(window.sessionStorage)).toEqual([]);
  });

  // Verifies: FR-PUB-03/AC2
  it("waits for the demo that the tab's last page had, longer than for that of a tab that this one was duplicated from, and says as it goes that it had it", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const waits: AbortSignal[] = [];
    let grant = () => {};
    vi.stubGlobal("navigator", {
      ...navigator,
      languages: ["en"],
      locks: {
        request: (
          _name: string,
          { signal }: { signal: AbortSignal },
          granted: () => void,
        ) => {
          waits.push(signal);
          grant = granted;
          return new Promise<never>(() => {});
        },
      },
    });
    const container = document.body.appendChild(document.createElement("div"));
    onTestFinished(() => {
      container.remove();
      window.sessionStorage.clear();
    });
    window.sessionStorage.setItem("storycreep.demo", "a");
    window.sessionStorage.setItem("storycreep.demo.a.left", "true");
    const started = start(container);
    expect(Object.keys(window.sessionStorage)).toEqual(["storycreep.demo"]);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(waits.map((signal) => signal.aborted)).toEqual([false]);
    grant();
    await started;
    window.dispatchEvent(new Event("pagehide"));
    expect(
      window.sessionStorage.getItem("storycreep.demo.a.left"),
    ).not.toBeNull();
  });

  // Verifies: FR-PUB-03/AC2
  it("offers to resume the demo, or to start over, and says so where the browser does not delete it", async () => {
    const user = userEvent.setup();
    const onResume = vi.fn();
    const onStartOver = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("refused"))
      .mockResolvedValueOnce();
    const onReload = vi.fn();
    shown(
      <Resume
        onResume={onResume}
        onReload={onReload}
        onStartOver={onStartOver}
      />,
    );
    const resume = screen.getByRole("button", {
      name: "Resume where you left off",
    });
    await user.click(resume);
    expect(onResume).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Start over" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "could not delete the demo",
    );
    // The page has let go of the demo, which only another resumes.
    await user.click(resume);
    expect(onResume).toHaveBeenCalledOnce();
    expect(onReload).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Start over" }));
    expect(onStartOver).toHaveBeenCalledTimes(2);
  });

  it("says that it could not start, and leads to the site", () => {
    shown(<Failed />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Go to the home page" })
        .getAttribute("href"),
    ).toBe("/");
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
  });

  // Verifies: FR-PUB-03/AC2
  it("says that it could not read the demo that the tab has, and starts over only if the visitor asks", async () => {
    const onStartOver = vi.fn();
    shown(<Failed onStartOver={onStartOver} />);
    expect(screen.getByText(/could not read the demo/)).toBeTruthy();
    expect(onStartOver).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(onStartOver).toHaveBeenCalledOnce();
  });
});
