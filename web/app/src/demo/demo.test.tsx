import "fake-indexeddb/auto";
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
import { Failed, Resume } from "./start";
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
  const page = { restart: vi.fn(), leave: vi.fn() };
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
    await user.click(button);
    await waitFor(() => expect(page.restart).toHaveBeenCalledOnce());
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
  it("offers to resume the demo, or to start over, and says so where the browser does not delete it", async () => {
    const user = userEvent.setup();
    const onResume = vi.fn();
    const onStartOver = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("refused"))
      .mockResolvedValueOnce();
    shown(<Resume onResume={onResume} onStartOver={onStartOver} />);
    await user.click(
      screen.getByRole("button", { name: "Resume where you left off" }),
    );
    expect(onResume).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Start over" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "could not delete the demo",
    );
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
  });
});
