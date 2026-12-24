import {
  ApiError,
  type Diff,
  type Finding,
  NetworkError,
  type Report,
  type Snapshot,
} from "@storycreep/shared/api";
import { newId } from "@storycreep/shared/ids";
import { focusManager } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Command } from "./document/store";
import { readProjectAgain } from "./project/queries";
import {
  readReleasesAgain,
  releaseReportQuery,
  withoutKept,
} from "./releases/queries";
import { renderApp, testSession } from "./test/app";
import { fakeApi, refused, startPage, testProject } from "./test/fake";
import { fakeRealtime } from "./test/realtime";
import { harbourId, releaseFiles, towerId, zipOf } from "./test/release";
import { validationKey } from "./validation/queries";

// A project's releases (PRD FR-SNAP-01, FR-SNAP-02, FR-SNAP-04, FR-DEP-04,
// plan note N88), as the router shows them, over a fake of the API's client.

afterEach(() => {
  vi.restoreAllMocks();
});

const olderId = newId("snapshot");
const newerId = newId("snapshot");

/** A snapshot of the test project. */
function snapshot(more: Partial<Snapshot> & Pick<Snapshot, "id">): Snapshot {
  return {
    acknowledged_seq: 1,
    note: "Harbour intro",
    project_id: testProject.id,
    published_at: "2026-11-10T10:00:00Z",
    published_by: "usr_test",
    published_by_name: "Jo",
    status: "ready",
    version: "1.3.0",
    counts: {
      boards: 2,
      components: 1,
      connections: 3,
      nodes: 6,
      variables: 2,
    },
    ...more,
  };
}

const older = snapshot({ id: olderId, version: "1.3.0" });
const newer = snapshot({ id: newerId, version: "1.4.0", note: "Keeper gate" });

/** A warning of the node Greet. */
function warning(more: Partial<Finding> = {}): Finding {
  return {
    code: "dead_end",
    severity: "warning",
    message: "Nothing leaves this node.",
    entity_type: "node",
    entity_id: "nd_a",
    board_id: "bd_a",
    board_name: "Harbour",
    node_id: "nd_a",
    node_title: "Greet",
    ...more,
  };
}

/** The report of findings, as of seq. */
function report(findings: Finding[], seq = 7): Report {
  return {
    seq,
    findings,
    muted: [],
    counts: {
      errors: findings.filter((f) => f.severity === "error").length,
      warnings: findings.filter((f) => f.severity === "warning").length,
      infos: 0,
      muted: 0,
    },
  };
}

const noCounts = { added: 0, cosmetic: 0, modified: 0, moved: 0, removed: 0 };

/** A diff of nothing but what more says. */
function diffOf(more: Partial<Diff> = {}): Diff {
  return {
    boards: [],
    from: { kind: "snapshot", contentHash: "", id: olderId, version: "1.3.0" },
    to: { kind: "snapshot", contentHash: "", id: newerId, version: "1.4.0" },
    schemaVersion: 1,
    truncated: false,
    project: {
      attributes: [],
      componentTypes: [],
      components: [],
      fields: [],
      omitted: 0,
      variables: [],
    },
    summary: {
      ...noCounts,
      kinds: {
        attribute: noCounts,
        board: noCounts,
        branch_output: noCounts,
        component: noCounts,
        component_type: noCounts,
        connection: noCounts,
        node: noCounts,
        project: noCounts,
        variable: noCounts,
      },
    },
    ...more,
  };
}

interface Answers {
  role?: (typeof testProject)["role"];
  list?: () => Snapshot[];
  validation?: () => Report;
  /** The report stored with a release. */
  stored?: () => Report;
  diff?: () => Diff | Promise<Diff>;
  publish?: (body: unknown) => Snapshot;
  zip?: Uint8Array<ArrayBuffer>;
  /** The cursor of the list's next page, of which it has none otherwise. */
  nextCursor?: string;
  /** The version that publishing proposes. */
  next?: () => unknown;
  /** The answer to a batch of commands. */
  apply?: (commands: Command[]) => unknown;
  /** When the project was archived, if it was. */
  archivedAt?: string;
}

/** Answers the pages of the project's releases. */
function releasesPage(answers: Answers = {}) {
  const list = answers.list ?? (() => [newer, older]);
  // The project is as of the last batch that applied, as the server's is.
  let seq = testProject.seq;
  return fakeApi(async (operation, input) => {
    switch (operation) {
      case "getProject":
        return {
          ...testProject,
          seq,
          role: answers.role ?? "owner",
          ...(answers.archivedAt === undefined
            ? {}
            : { archived_at: answers.archivedAt }),
        };
      case "listSnapshots": {
        const { query } = input as {
          query?: { status?: string; limit?: number };
        };
        const items = list().filter(
          (s) => query?.status === undefined || s.status === query.status,
        );
        return {
          items: items.slice(0, query?.limit ?? items.length),
          next_cursor:
            query?.status === undefined ? (answers.nextCursor ?? null) : null,
        };
      }
      case "getSnapshot": {
        const { path } = input as { path: { snapshot_id: string } };
        const found = list().find((s) => s.id === path.snapshot_id);
        if (found === undefined) {
          throw refused(404, { code: "not_found" });
        }
        return found;
      }
      case "getSnapshotValidation":
        return answers.stored?.() ?? report([warning()]);
      case "getNextSnapshotVersion":
        return (
          answers.next?.() ?? { version: "1.4.1", latest_version: "1.4.0" }
        );
      case "validateProject":
        return (answers.validation ?? (() => report([])))();
      case "diffSnapshots":
        return (answers.diff ?? (() => diffOf()))();
      case "applyCommands": {
        const answer = await answers.apply?.(
          (input as { body: { commands: Command[] } }).body.commands,
        );
        seq = (answer as { seq?: number } | undefined)?.seq ?? seq;
        return answer;
      }
      case "publishSnapshot":
        return answers.publish?.((input as { body: unknown }).body);
      case "exportSnapshot":
        return new Response(
          answers.zip ?? (await zipOf(releaseFiles())),
        ).blob();
      case "listVariables":
      case "listFolders":
      case "listBoards":
        return { items: [], next_cursor: null };
    }
    const start = startPage(operation);
    if (start === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return start;
  });
}

/** Has calls answer an export with what answer resolves to, a whole answer of the client's. */
function answerExport(
  calls: ReturnType<typeof fakeApi>,
  answer: () => Promise<unknown>,
) {
  const rest = calls.getMockImplementation() as (...a: unknown[]) => unknown;
  calls.mockImplementation(((operation: string, ...more: unknown[]) =>
    operation === "exportSnapshot"
      ? answer()
      : rest(operation, ...more)) as never);
}

/** Renders the list of releases, and waits for its heading. */
async function openReleases() {
  const view = renderApp(`/projects/${testProject.id}/releases`, {
    session: testSession,
  });
  await screen.findByRole("heading", { level: 1, name: "Releases" });
  return view;
}

/** Opens the dialog that publishes, and returns it once it has read the draft's report. */
async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Publish" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Publish a release",
  });
  await within(dialog).findByText(/\d+ errors?, \d+ warnings?/);
  return dialog;
}

/** A refusal of a version as the server words it, at the version's field. */
const notNewerBody = {
  code: "version_not_newer",
  message: "This version is not newer than the project's latest release.",
  details: {
    latest_version: "1.4.1",
    proposed_version: "1.4.2",
    errors: [
      {
        location: "body.version",
        message: "is not greater than 1.4.1, the newest version",
      },
    ],
  },
};

/** Returns the release's files with the JSON of the file at path changed by change. */
function filesWith(path: string, change: (file: never) => void) {
  const files = releaseFiles();
  const file = JSON.parse(new TextDecoder().decode(files.get(path))) as never;
  change(file);
  files.set(
    path,
    new TextEncoder().encode(JSON.stringify(file)) as Uint8Array<ArrayBuffer>,
  );
  return files;
}

/** Returns the calls of operation that calls made. */
function callsOf(calls: ReturnType<typeof fakeApi>, operation: string) {
  return calls.mock.calls.filter(([op]) => op === operation);
}

describe("the list of a project's releases", () => {
  it("shows each with its status, facts, and what can be done with it", async () => {
    releasesPage({
      list: () => [
        snapshot({
          id: newId("snapshot"),
          version: "1.5.0",
          status: "failed",
          failure_code: "validation_changed",
          counts: undefined,
          published_by: undefined,
          published_by_name: undefined,
        }),
        snapshot({
          id: newId("snapshot"),
          version: "1.4.1",
          status: "building",
          counts: undefined,
        }),
        newer,
        older,
      ],
    });
    await openReleases();
    expect(document.title).toContain("Releases of Harbour");
    expect(screen.getByText("Failed")).toBeDefined();
    expect(screen.getByText("Building")).toBeDefined();
    expect(screen.getByText(/gained a warning/)).toBeDefined();
    // A failed release's version may have been published since.
    expect(screen.queryByText(/still free/)).toBeNull();
    expect(screen.getByText(/Published by a former member/)).toBeDefined();
    expect(screen.getByText("Keeper gate")).toBeDefined();
    expect(
      screen.getAllByText(
        "2 boards · 6 nodes · 3 connections · 2 variables · 1 component",
      ),
    ).toHaveLength(2);
    // Only a ready release has files to download or compare.
    expect(
      screen.queryByRole("button", { name: "Download 1.5.0 as a zip" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Download 1.4.0 as a zip" }),
    ).toBeDefined();
    const compare = screen
      .getByRole("link", { name: "Compare 1.4.0 with 1.3.0" })
      .getAttribute("href");
    expect(compare).toContain(`from=${olderId}`);
    expect(compare).toContain(`to=${newerId}`);
    // The oldest has none before it, and compares with the draft.
    expect(
      screen
        .getByRole("link", { name: "Compare 1.3.0 with the draft" })
        .getAttribute("href"),
    ).toContain("to=draft");
  });

  it("offers publishing only to a role that may publish", async () => {
    releasesPage({ role: "viewer" });
    await openReleases();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("reads a building release again until its build ends", async () => {
    let status: Snapshot["status"] = "building";
    releasesPage({
      list: () => [snapshot({ id: newerId, version: "1.4.0", status })],
    });
    await openReleases();
    expect(screen.getByText("Building")).toBeDefined();
    status = "ready";
    expect(
      await screen.findByText("Ready", undefined, { timeout: 4000 }),
    ).toBeDefined();
  });

  it("follows a build by its snapshot, without reading the list's pages again", async () => {
    const calls = releasesPage({
      list: () => [
        snapshot({ id: newerId, version: "1.4.0", status: "building" }),
        older,
      ],
    });
    await openReleases();
    const listReads = () =>
      callsOf(calls, "listSnapshots").filter(
        ([, input]) =>
          (input as { query?: { status?: string } }).query?.status ===
          undefined,
      ).length;
    const before = listReads();
    await waitFor(
      () =>
        expect(callsOf(calls, "getSnapshot").length).toBeGreaterThanOrEqual(2),
      { timeout: 4000 },
    );
    expect(listReads()).toBe(before);
  });

  it("links the last release that it has read to the one before it, while older ones are unread", async () => {
    releasesPage({ list: () => [newer], nextCursor: "next" });
    await openReleases();
    const compare = screen
      .getByRole("link", {
        name: "Compare 1.4.0 with the release before it, or with the draft if it has none",
      })
      .getAttribute("href");
    expect(compare).toContain(`to=${newerId}`);
    expect(compare).not.toContain("from=");
  });

  it("reads the newest ready release again once a build ends", async () => {
    let status: Snapshot["status"] = "building";
    const calls = releasesPage({
      list: () => [snapshot({ id: newerId, version: "1.4.0", status }), older],
    });
    await openReleases();
    await openDialog(userEvent.setup());
    const latestReads = () =>
      callsOf(calls, "listSnapshots").filter(
        ([, input]) =>
          (input as { query?: { limit?: number } }).query?.limit === 1,
      ).length;
    await waitFor(() => expect(latestReads()).toBe(1));
    status = "ready";
    await waitFor(() => expect(latestReads()).toBeGreaterThan(1), {
      timeout: 4000,
    });
  });

  it("downloads a release's zip under the server's name", async () => {
    const calls = releasesPage();
    answerExport(calls, async () => ({
      status: 200,
      body: await new Response(await zipOf(releaseFiles())).blob(),
      response: new Response(null, {
        headers: {
          "Content-Disposition": "attachment; filename=harbour-1.4.0.zip",
        },
      }),
    }));
    const created = vi.fn((_: Blob) => "blob:release");
    const { createObjectURL, revokeObjectURL } = URL;
    onTestFinished(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });
    URL.createObjectURL = created;
    URL.revokeObjectURL = vi.fn();
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });
    await openReleases();
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Download 1.4.0 as a zip" }),
    );
    await waitFor(() => expect(created).toHaveBeenCalledOnce());
    expect(clicked).toEqual(["harbour-1.4.0.zip"]);
    // The release's own files, at its own version of the format.
    expect(callsOf(calls, "exportSnapshot")[0][1]).toEqual({
      path: { project_id: testProject.id, snapshot_id: newerId },
    });
  });

  it("says why a download was refused", async () => {
    const calls = releasesPage();
    answerExport(calls, () =>
      Promise.reject(
        refused(429, { code: "rate_limited" }, { "Retry-After": "30" }),
      ),
    );
    await openReleases();
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Download 1.4.0 as a zip" }),
    );
    expect(
      await screen.findByText("Too many requests. Try again in 30 seconds."),
    ).toBeDefined();
  });
});

describe("publishing a release", () => {
  // Verifies: FR-DEP-04/AC1
  it("cannot publish a draft with an error", async () => {
    const calls = releasesPage({
      validation: () =>
        report([
          warning({
            code: "expr_invalid",
            severity: "error",
            message: "The condition does not compile.",
          }),
        ]),
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    expect(within(dialog).getByText("1 error, 0 warnings")).toBeDefined();
    expect(
      within(dialog).getByText("The condition does not compile."),
    ).toBeDefined();
    expect(
      within(dialog).getByRole("link", {
        name: "Open the project's validation",
      }),
    ).toBeDefined();
    const submit = within(dialog).getByRole("button", { name: "Publish" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "A note{Enter}",
    );
    expect(callsOf(calls, "publishSnapshot")).toHaveLength(0);
  });

  it("publishes the proposed version once its warnings are acknowledged", async () => {
    const bodies: unknown[] = [];
    const published = snapshot({
      id: newId("snapshot"),
      version: "1.4.1",
      status: "building",
      counts: undefined,
    });
    let list = [newer, older];
    releasesPage({
      list: () => list,
      validation: () =>
        report([
          warning({
            target: { type: "node", id: "nd_b" },
            field: "target",
          }),
        ]),
      publish: (body) => {
        bodies.push(body);
        list = [published, newer, older];
        return published;
      },
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", { name: /Version/ });
    await waitFor(() =>
      expect((version as HTMLInputElement).value).toBe("1.4.1"),
    );
    const submit = within(dialog).getByRole("button", { name: "Publish" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: "I have read this warning and want to publish with it",
      }),
    );
    expect((submit as HTMLButtonElement).disabled).toBe(false);

    // The note is required.
    await user.click(submit);
    expect(
      await within(dialog).findByText(
        "Write a note of what this release changes.",
      ),
    ).toBeDefined();
    expect(bodies).toHaveLength(0);

    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "  Harbour intro  ",
    );
    await user.click(submit);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bodies).toEqual([
      {
        version: "1.4.1",
        note: "Harbour intro",
        acknowledged_seq: 7,
        acknowledged_warnings: [
          {
            code: "dead_end",
            entity_id: "nd_a",
            field: "target",
            target: { type: "node", id: "nd_b" },
          },
        ],
      },
    ]);
    expect(
      await screen.findByText("Publishing 1.4.1. Its build has started."),
    ).toBeDefined();
    expect(
      await screen.findByRole("heading", { level: 2, name: /1\.4\.1/ }),
    ).toBeDefined();
  });

  it("does not propose the version just published as the dialog opens again", async () => {
    const published = snapshot({
      id: newId("snapshot"),
      version: "1.4.1",
      status: "building",
      counts: undefined,
    });
    let list = [newer, older];
    let reads = 0;
    let answerNext: (proposal: unknown) => void = () => {};
    releasesPage({
      list: () => list,
      validation: () => report([]),
      next: () => {
        reads += 1;
        return reads === 1
          ? { version: "1.4.1", latest_version: "1.4.0" }
          : new Promise((resolve) => {
              answerNext = resolve;
            });
      },
      publish: () => {
        list = [published, newer, older];
        return published;
      },
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = () =>
      within(screen.getByRole("dialog")).getByRole("textbox", {
        name: /Version/,
      }) as HTMLInputElement;
    await waitFor(() => expect(version().value).toBe("1.4.1"));
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "Harbour intro",
    );
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await openDialog(user);
    expect(version().value).toBe("");
    await act(async () =>
      answerNext({ version: "1.4.2", latest_version: "1.4.1" }),
    );
    await waitFor(() => expect(version().value).toBe("1.4.2"));
  });

  it("clears the acknowledgement once a warning joins the report", async () => {
    let findings = [warning()];
    const calls = releasesPage({ validation: () => report(findings) });
    const { queryClient } = await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const box = within(dialog).getByRole("checkbox") as HTMLInputElement;
    await user.click(box);
    expect(box.checked).toBe(true);

    findings = [
      warning(),
      warning({ entity_id: "nd_b", node_id: "nd_b", node_title: "Reply" }),
    ];
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: validationKey(testProject.id),
      }),
    );
    const again = await within(dialog).findByRole("checkbox", {
      name: "I have read these 2 warnings and want to publish with them",
    });
    expect((again as HTMLInputElement).checked).toBe(false);
    expect(
      within(dialog).getByText(/The warnings changed after you ticked this/),
    ).toBeDefined();
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Publish",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(callsOf(calls, "publishSnapshot")).toHaveLength(0);
  });

  it("lists every warning that its box acknowledges", async () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      warning({
        entity_id: `nd_${i}`,
        node_id: `nd_${i}`,
        message: `Warning number ${i}.`,
      }),
    );
    releasesPage({ validation: () => report(many) });
    await openReleases();
    const dialog = await openDialog(userEvent.setup());
    for (const finding of many) {
      expect(within(dialog).getByText(finding.message)).toBeDefined();
    }
    expect(
      within(dialog).getByRole("checkbox", {
        name: "I have read these 25 warnings and want to publish with them",
      }),
    ).toBeDefined();
  });

  it("waits for the page's batches before it publishes", async () => {
    const calls = releasesPage();
    const { documents } = await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", { name: /Version/ });
    await waitFor(() =>
      expect((version as HTMLInputElement).value).toBe("1.4.1"),
    );
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "A note",
    );
    const doc = documents.get(testProject.id);
    act(() => doc.store.setState({ sending: 1 }));
    const submit = within(dialog).getByRole("button", {
      name: "Publish",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(within(dialog).getByText(/still being saved/)).toBeDefined();
    fireEvent.submit(submit.closest("form") as HTMLFormElement);
    expect(callsOf(calls, "publishSnapshot")).toHaveLength(0);
    act(() => doc.store.setState({ sending: 0 }));
    expect(submit.disabled).toBe(false);
    expect(within(dialog).queryByText(/still being saved/)).toBeNull();
  });

  it("does not call a project with releases new where the proposed version could not be read", async () => {
    releasesPage({
      next: () => {
        throw refused(500, { code: "internal" });
      },
    });
    await openReleases();
    const dialog = await openDialog(userEvent.setup());
    expect(
      await within(dialog).findByText(/proposed version could not be read/),
    ).toBeDefined();
    expect(within(dialog).queryByText(/first release/)).toBeNull();
    // It cannot tell whether a major version is due, and says so.
    expect(
      await within(dialog).findByText(/could not be compared/),
    ).toBeDefined();
  });

  it("keeps a field's own error through an edit of the other, and leaves the focus", async () => {
    releasesPage();
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    const note = within(dialog).getByRole("textbox", {
      name: /Changelog note/,
    }) as HTMLTextAreaElement;
    await waitFor(() => expect(version.value).toBe("1.4.1"));
    await user.clear(version);
    await user.type(version, "abc");
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(version.getAttribute("aria-invalid")).toBe("true"),
    );
    expect(note.getAttribute("aria-invalid")).toBe("true");

    await user.type(note, "A note");
    expect(document.activeElement).toBe(note);
    expect(note.getAttribute("aria-invalid")).not.toBe("true");
    expect(version.getAttribute("aria-invalid")).toBe("true");

    await user.type(version, "d");
    expect(version.getAttribute("aria-invalid")).not.toBe("true");
  });

  it("suggests a major version where the diff removes content, and takes it", async () => {
    releasesPage({
      diff: () => diffOf({ summary: { ...diffOf().summary, removed: 2 } }),
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    expect(
      await within(dialog).findByText(
        "This draft removes content or retypes a variable. Consider the major version 2.0.0.",
      ),
    ).toBeDefined();
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    await waitFor(() => expect(version.value).toBe("1.4.1"));
    await user.click(within(dialog).getByRole("button", { name: "Use 2.0.0" }));
    expect(version.value).toBe("2.0.0");
    // A major version is what it suggested, so it says no more.
    expect(
      within(dialog).queryByRole("button", { name: "Use 2.0.0" }),
    ).toBeNull();
    // The button went, and the field that it changed has the focus.
    expect(document.activeElement).toBe(version);
  });

  it("does not send a failed diff again as the newest release is read again", async () => {
    const calls = releasesPage({
      diff: () => {
        throw refused(500, { code: "internal" });
      },
    });
    const { queryClient } = await openReleases();
    const dialog = await openDialog(userEvent.setup());
    await within(dialog).findByText(/could not be compared/);
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
    const reads = callsOf(calls, "listSnapshots").length;
    await act(() => readReleasesAgain(queryClient, testProject.id));
    await waitFor(() =>
      expect(callsOf(calls, "listSnapshots").length).toBeGreaterThan(reads),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
    expect(within(dialog).getByText(/could not be compared/)).toBeDefined();
  });

  it("keeps the suggestion and the version's hint through a failed read again", async () => {
    let fails = false;
    const failing = <T,>(answer: T): T => {
      if (fails) {
        throw refused(429, { code: "rate_limited" });
      }
      return answer;
    };
    releasesPage({
      list: () => failing([newer, older]),
      next: () => failing({ version: "1.4.1", latest_version: "1.4.0" }),
      diff: () => diffOf({ summary: { ...diffOf().summary, removed: 1 } }),
    });
    const { queryClient } = await openReleases();
    const dialog = await openDialog(userEvent.setup());
    await within(dialog).findByRole("button", { name: "Use 2.0.0" });
    fails = true;
    await act(() => readReleasesAgain(queryClient, testProject.id));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(
      within(dialog).getByRole("button", { name: "Use 2.0.0" }),
    ).toBeDefined();
    expect(within(dialog).queryByText(/could not be compared/)).toBeNull();
    expect(
      within(dialog).queryByText(/proposed version could not be read/),
    ).toBeNull();
  });

  it("reads the lists again after a publication that no answer came to", async () => {
    const calls = releasesPage({
      publish: () => {
        throw new NetworkError("no answer");
      },
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", { name: /Version/ });
    await waitFor(() =>
      expect((version as HTMLInputElement).value).toBe("1.4.1"),
    );
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "A note",
    );
    const reads = callsOf(calls, "getNextSnapshotVersion").length;
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(callsOf(calls, "getNextSnapshotVersion").length).toBeGreaterThan(
        reads,
      ),
    );
    // It may have been published, which the author is told before trying again.
    expect(
      await within(dialog).findByText(/may have been published all the same/),
    ).toBeDefined();
  });

  it("holds what it sent until the server answers, and marks the note refused", async () => {
    let refuse: () => void = () => undefined;
    const answer = new Promise<never>((_, reject) => {
      refuse = () =>
        reject(
          refused(422, {
            code: "validation_failed",
            message: "The request is not valid.",
            details: {
              errors: [
                { location: "body.note", message: "has a control character" },
              ],
            },
          }),
        );
    });
    releasesPage({
      publish: () => answer as never,
      diff: () => diffOf({ summary: { ...diffOf().summary, removed: 1 } }),
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    await waitFor(() => expect(version.value).toBe("1.4.1"));
    const use = await within(dialog).findByRole("button", {
      name: "Use 2.0.0",
    });
    const note = within(dialog).getByRole("textbox", {
      name: /Changelog note/,
    }) as HTMLTextAreaElement;
    await user.type(note, "A note");
    const submit = within(dialog).getByRole("button", {
      name: "Publish",
    }) as HTMLButtonElement;
    await user.click(submit);
    await waitFor(() => expect(submit.disabled).toBe(true));
    await user.type(note, " mended");
    await user.type(version, "9");
    await user.click(use);
    expect(note.value).toBe("A note");
    expect(version.value).toBe("1.4.1");
    await act(async () => refuse());
    await waitFor(() => expect(submit.disabled).toBe(false));
    expect(note.getAttribute("aria-invalid")).toBe("true");
    expect(within(dialog).getByText(/control character/)).toBeDefined();
  });

  it("keeps a refusal of the version through an edit of the note", async () => {
    releasesPage({
      publish: () => {
        throw refused(409, notNewerBody);
      },
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    await waitFor(() => expect(version.value).toBe("1.4.1"));
    const note = within(dialog).getByRole("textbox", {
      name: /Changelog note/,
    });
    await user.type(note, "A note");
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(version.getAttribute("aria-invalid")).toBe("true"),
    );
    await user.type(note, " more");
    expect(version.getAttribute("aria-invalid")).toBe("true");
    expect(within(dialog).getByText(/is not greater/i)).toBeDefined();
  });

  it("suggests nothing while a newer release is building", async () => {
    const calls = releasesPage({
      list: () => [
        snapshot({
          id: newId("snapshot"),
          status: "building",
          version: "2.0.0",
          counts: undefined,
        }),
        newer,
        older,
      ],
      next: () => ({ version: "2.0.1", latest_version: "2.0.0" }),
      diff: () => diffOf({ summary: { ...diffOf().summary, removed: 1 } }),
    });
    await openReleases();
    const dialog = await openDialog(userEvent.setup());
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    await waitFor(() => expect(version.value).toBe("2.0.1"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(0);
    expect(within(dialog).queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("says anew that a build started when the same version is published again", async () => {
    let answer: (published: Snapshot) => void = () => undefined;
    const pending = new Promise<Snapshot>((resolve) => {
      answer = resolve;
    });
    let attempts = 0;
    const building = snapshot({
      id: newId("snapshot"),
      status: "building",
      version: "1.4.1",
    });
    releasesPage({
      publish: () => {
        attempts += 1;
        return (attempts === 1 ? building : pending) as Snapshot;
      },
    });
    await openReleases();
    const user = userEvent.setup();
    const publishOnce = async () => {
      const dialog = await openDialog(user);
      const version = within(dialog).getByRole("textbox", { name: /Version/ });
      await waitFor(() =>
        expect((version as HTMLInputElement).value).toBe("1.4.1"),
      );
      await user.type(
        within(dialog).getByRole("textbox", { name: /Changelog note/ }),
        "A note",
      );
      await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    };
    const said = /1\.4\.1.*build/i;
    await publishOnce();
    expect(await screen.findByText(said)).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await publishOnce();
    await waitFor(() => expect(attempts).toBe(2));
    expect(screen.queryByText(said)).toBeNull();
    await act(async () => answer(building));
    expect(await screen.findByText(said)).toBeDefined();
  });

  it("suggests a major version where a variable is retyped", async () => {
    releasesPage({
      diff: () =>
        diffOf({
          project: {
            ...diffOf().project,
            variables: [
              {
                id: "var_a",
                kind: "variable",
                change: "modified",
                key: "gold",
                fields: [{ field: "type", before: "int", after: "string" }],
              },
            ],
          },
          summary: {
            ...diffOf().summary,
            modified: 1,
            kinds: {
              ...diffOf().summary.kinds,
              variable: { ...noCounts, modified: 1 },
            },
          },
        }),
    });
    await openReleases();
    const dialog = await openDialog(userEvent.setup());
    expect(
      await within(dialog).findByText(
        "This draft removes content or retypes a variable. Consider the major version 2.0.0.",
      ),
    ).toBeDefined();
  });

  it("suggests nothing of a diff that neither removes nor retypes", async () => {
    const calls = releasesPage();
    await openReleases();
    const dialog = await openDialog(userEvent.setup());
    await waitFor(() =>
      expect(callsOf(calls, "diffSnapshots").length).toBeGreaterThan(0),
    );
    expect(within(dialog).queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("reads the diff that it suggests from once the page's batches are answered", async () => {
    const calls = releasesPage({
      diff: () => diffOf({ summary: { ...diffOf().summary, removed: 1 } }),
    });
    const { documents } = await openReleases();
    const doc = documents.get(testProject.id);
    act(() => doc.store.setState({ sending: 1 }));
    const dialog = await openDialog(userEvent.setup());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(0);
    act(() => doc.store.setState({ sending: 0 }));
    expect(
      await within(dialog).findByText(/Consider the major version 2\.0\.0/),
    ).toBeDefined();
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
  });

  it("says nothing of a failed comparison once the version is of a greater major", async () => {
    const calls = releasesPage({
      diff: () => {
        throw refused(500, { code: "internal" });
      },
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const notice = /could not be compared/;
    expect(await within(dialog).findByText(notice)).toBeDefined();
    // The route counts in the rate limit of writes, so it is sent once.
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
    const version = within(dialog).getByRole("textbox", { name: /Version/ });
    await waitFor(() =>
      expect((version as HTMLInputElement).value).toBe("1.4.1"),
    );
    await user.clear(version);
    await user.type(version, "2.0.0");
    expect(within(dialog).queryByText(notice)).toBeNull();
  });

  it("shows a version that is not newer at its field", async () => {
    releasesPage({
      publish: () => {
        throw refused(409, notNewerBody);
      },
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", { name: /Version/ });
    await waitFor(() =>
      expect((version as HTMLInputElement).value).toBe("1.4.1"),
    );
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "A note",
    );
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(version.getAttribute("aria-invalid")).toBe("true"),
    );
    expect(document.activeElement).toBe(version);
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("keeps a refused version in its field as a newer proposal arrives", async () => {
    let proposed = "1.4.1";
    const calls = releasesPage({
      next: () => ({ version: proposed, latest_version: "1.4.0" }),
      publish: () => {
        proposed = "1.4.2";
        throw refused(409, notNewerBody);
      },
    });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    await waitFor(() => expect(version.value).toBe("1.4.1"));
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "A note",
    );
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(version.getAttribute("aria-invalid")).toBe("true"),
    );
    await waitFor(() =>
      expect(callsOf(calls, "getNextSnapshotVersion").length).toBeGreaterThan(
        1,
      ),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(version.value).toBe("1.4.1");
    expect(version.getAttribute("aria-invalid")).toBe("true");
    expect(within(dialog).getByText(/is not greater/i)).toBeDefined();
    await user.clear(version);
    await user.type(version, "1.4.2");
    expect(version.getAttribute("aria-invalid")).not.toBe("true");
    expect(within(dialog).queryByText(/is not greater/i)).toBeNull();
  });

  it("says that the report may be out of date where reading it again failed", async () => {
    const blocking = warning({ code: "jumper_broken", severity: "error" });
    let fails = false;
    releasesPage({
      validation: () => {
        if (fails) {
          throw refused(429, { code: "rate_limited" });
        }
        return report([blocking]);
      },
    });
    const { queryClient } = await openReleases();
    const dialog = await openDialog(userEvent.setup());
    expect(within(dialog).queryByText(/may be out of date/)).toBeNull();
    fails = true;
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: validationKey(testProject.id),
      }),
    );
    expect(await within(dialog).findByText(/may be out of date/)).toBeDefined();
    expect(within(dialog).getByText(blocking.message)).toBeDefined();
    fails = false;
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: validationKey(testProject.id),
      }),
    );
    await waitFor(() =>
      expect(within(dialog).queryByText(/may be out of date/)).toBeNull(),
    );
  });

  it("drops a refusal of the report once a newer report has come", async () => {
    let current = report([]);
    releasesPage({
      validation: () => current,
      publish: () => {
        throw refused(409, {
          code: "publish_blocked",
          message: "The draft has errors.",
        });
      },
    });
    const { queryClient } = await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    await waitFor(() => expect(version.value).toBe("1.4.1"));
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "A note",
    );
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    const alerts = () =>
      within(dialog)
        .getAllByRole("alert")
        .map((alert) => alert.textContent)
        .join("");
    await waitFor(() => expect(alerts()).not.toBe(""));
    current = report([], 8);
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: validationKey(testProject.id),
      }),
    );
    await waitFor(() => expect(alerts()).toBe(""));
  });

  it("keeps a refusal of the report until a report as of what it refused has come", async () => {
    let current = report([]);
    releasesPage({
      validation: () => current,
      publish: () => {
        throw refused(409, {
          code: "warnings_unacknowledged",
          message: "The draft has new warnings.",
          details: { seq: 9, findings: [] },
        });
      },
    });
    const { queryClient } = await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    await waitFor(() => expect(version.value).toBe("1.4.1"));
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "A note",
    );
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    const alerts = () =>
      within(dialog)
        .getAllByRole("alert")
        .map((alert) => alert.textContent)
        .join("");
    await waitFor(() => expect(alerts()).not.toBe(""));
    const readAgain = () =>
      act(() =>
        queryClient.invalidateQueries({
          queryKey: validationKey(testProject.id),
        }),
      );
    current = report([], 8);
    await readAgain();
    expect(alerts()).not.toBe("");
    current = report([], 9);
    await readAgain();
    await waitFor(() => expect(alerts()).toBe(""));
  });

  it("drops its complaint of an empty version once the proposal fills the field", async () => {
    let answer: (proposal: unknown) => void = () => {};
    const proposal = new Promise((resolve) => {
      answer = resolve;
    });
    releasesPage({ next: () => proposal });
    await openReleases();
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const version = within(dialog).getByRole("textbox", {
      name: /Version/,
    }) as HTMLInputElement;
    await user.type(
      within(dialog).getByRole("textbox", { name: /Changelog note/ }),
      "A note",
    );
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(version.getAttribute("aria-invalid")).toBe("true"),
    );
    await act(async () => {
      answer({ version: "1.4.1", latest_version: "1.4.0" });
    });
    await waitFor(() => expect(version.value).toBe("1.4.1"));
    expect(version.getAttribute("aria-invalid")).not.toBe("true");
  });

  it("compares with the newest ready release rather than the one that it kept", async () => {
    let list = [older];
    const calls = releasesPage({
      list: () => list,
      next: () => ({ version: "1.4.1", latest_version: list[0].version }),
    });
    const { queryClient } = await openReleases();
    const user = userEvent.setup();
    const first = await openDialog(user);
    await waitFor(() =>
      expect(callsOf(calls, "diffSnapshots")).toHaveLength(1),
    );
    await user.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    list = [newer, older];
    await act(() => readReleasesAgain(queryClient, testProject.id));
    await openDialog(user);
    await waitFor(() =>
      expect(callsOf(calls, "diffSnapshots").length).toBeGreaterThan(1),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const sent = callsOf(calls, "diffSnapshots").map(
      ([, input]) => (input as { body: { from: string } }).body.from,
    );
    expect(sent).toEqual([olderId, newerId]);
  });
});

describe("a release's read-only view", () => {
  // Verifies: FR-SNAP-02/AC2
  it("shows what the release holds, and cannot emit a command", async () => {
    const calls = releasesPage({ role: "owner" });
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    await screen.findByRole("heading", { level: 1, name: "Release 1.4.0" });
    await screen.findByText("Welcome to the harbour.");
    expect(
      screen.getByText(/read-only view of what was published/),
    ).toBeDefined();
    expect(screen.getByText("Spoken by Elara")).toBeDefined();
    expect(screen.getByText("gold > 0")).toBeDefined();
    expect(screen.getByText("Not reached from the entry node")).toBeDefined();
    expect(screen.getByText("gold")).toBeDefined();
    expect(screen.getByText("Elara")).toBeDefined();
    expect(
      within(screen.getByRole("region", { name: "Components" })).getByText(
        "Mood",
      ),
    ).toBeDefined();
    expect(screen.getByText("Wary of strangers")).toBeDefined();

    // Nothing on the page edits: no field, and neither the undo nor the
    // redo that the project's other pages show an editor.
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Redo/ })).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole("link", { name: "Tower" }));
    await screen.findByText("The wind howls.");
    await user.keyboard("{Control>}z{/Control}{Control>}y{/Control}");
    await user.click(screen.getByRole("link", { name: "Harbour" }));
    await user.click(
      await screen.findByRole("link", { name: "Jumps to Summit on Tower" }),
    );
    await screen.findByText("The wind howls.");
    expect(callsOf(calls, "applyCommands")).toEqual([]);
    expect(calls.mock.calls.map(([op]) => op)).not.toContain("applyCommands");
  });

  it("reads the release's files once, at the version that it reads", async () => {
    const calls = releasesPage();
    const { router } = renderApp(
      `/projects/${testProject.id}/releases/${newerId}?board=${towerId}`,
      { session: testSession },
    );
    await screen.findByText("The wind howls.");
    await act(() =>
      router.navigate({
        to: "/projects/$projectId/releases/$snapshotId",
        params: { projectId: testProject.id, snapshotId: newerId },
        search: { board: harbourId },
      }),
    );
    await screen.findByText("Welcome to the harbour.");
    const exports = callsOf(calls, "exportSnapshot");
    expect(exports).toHaveLength(1);
    expect(exports[0][1]).toEqual({
      path: { project_id: testProject.id, snapshot_id: newerId },
      query: { schema: 1 },
    });
  });

  it("opens the board of a jumper's target", async () => {
    releasesPage();
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("link", { name: "Jumps to Summit on Tower" }),
    );
    await screen.findByText("The wind howls.");
    expect(
      screen.getByRole("link", { name: "Tower" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  // Verifies: FR-SNAP-02/AC2
  it("shows each field that the release's files hold", async () => {
    releasesPage();
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    await screen.findByText("Welcome to the harbour.");

    // The project's entry and signals.
    const project = screen.getByRole("region", { name: "Project" });
    expect(
      within(project).getByText("Starts at Greet on Harbour"),
    ).toBeDefined();
    expect(
      within(project).getByText("Signals: bell_rung, lighthouse_lit"),
    ).toBeDefined();

    // Each host function's name, type, and parameters, and where it is called.
    const functions = screen.getByRole("region", { name: "Game functions" });
    expect(within(functions).getByText("has_item(item)")).toBeDefined();
    expect(functions.textContent).toContain(
      "true or false (bool) · Conditions and scripts",
    );
    expect(functions.textContent).toContain("item · text (string)");
    expect(
      within(functions).getByText("Whether the player has the item."),
    ).toBeDefined();
    expect(functions.textContent).toContain(
      "whole number (int) · Scripts only",
    );

    // An element's kind and tags, beside its entry and ending.
    const headings = screen
      .getAllByRole("heading", { level: 4 })
      .map((heading) => heading.textContent);
    expect(headings).toContain("Greet · dialogue · entry");
    expect(headings).toContain("Reply · narration · ending");
    expect(screen.getByText("Tags: intro, Harbour watch")).toBeDefined();

    // Whether a board's variable resets, which a global one has no say in.
    const variables = screen.getByRole("region", { name: "Variables" });
    expect(
      within(variables).getAllByText(
        "Goes back to its default each time the story enters its board",
      ),
    ).toHaveLength(1);

    // A component type's key, and each attribute's key, type, default,
    // whether it is runtime, and an enum's options.
    const types = screen.getByRole("region", { name: "Component types" });
    expect(within(types).getByText("Person")).toBeDefined();
    expect(within(types).getByText("person")).toBeDefined();
    expect(within(types).getByText("mood")).toBeDefined();
    expect(
      within(types).getByText(
        /^text \(string\) · default\s+· not part of the game's state$/,
      ),
    ).toBeDefined();
    expect(within(types).getByText("stance")).toBeDefined();
    expect(
      within(types).getByText(
        "one of a list (enum) · default neutral · part of the game's state",
      ),
    ).toBeDefined();
    expect(
      within(types).getByText("Options: neutral, ally, rival"),
    ).toBeDefined();
    const components = screen.getByRole("region", { name: "Components" });
    expect(within(components).getByText("ally")).toBeDefined();
  });

  it("says that a board's variable keeps its value, and that a release has no entry or signals", async () => {
    const files = filesWith(
      "project/variables.json",
      (file: { variables: { resetOnEnter?: boolean }[] }) => {
        for (const variable of file.variables) {
          delete variable.resetOnEnter;
        }
      },
    );
    files.set(
      "project/settings.json",
      new TextEncoder().encode(
        JSON.stringify({ schemaVersion: 1, signals: [] }),
      ) as Uint8Array<ArrayBuffer>,
    );
    releasesPage({ zip: await zipOf(files) });
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    await screen.findByText("Welcome to the harbour.");
    expect(screen.getByText("This release has no entry node.")).toBeDefined();
    expect(screen.getByText("This release has no signals.")).toBeDefined();
    expect(
      screen.getByText("Keeps its value when the story enters its board"),
    ).toBeDefined();
  });

  it("comes back to a jumper's board with the browser's Back", async () => {
    releasesPage();
    const { router } = renderApp(
      `/projects/${testProject.id}/releases/${newerId}`,
      { session: testSession },
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("link", { name: "Jumps to Summit on Tower" }),
    );
    await screen.findByText("The wind howls.");
    act(() => router.history.back());
    await screen.findByText("Welcome to the harbour.");
    expect(
      screen
        .getByRole("link", { name: "Harbour" })
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  it("does not take a proxy's 404 for a release without a report", async () => {
    releasesPage({
      stored: () => {
        throw new ApiError(new Response("<html>", { status: 404 }), undefined);
      },
    });
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    await screen.findByText("Welcome to the harbour.");
    await waitFor(() =>
      expect(
        screen.getAllByRole("alert").some((alert) => alert.textContent !== ""),
      ).toBe(true),
    );
  });

  it("shows no report of a release that the server says has none", async () => {
    releasesPage({
      stored: () => {
        throw refused(404, { code: "not_found" });
      },
    });
    const { queryClient } = renderApp(
      `/projects/${testProject.id}/releases/${newerId}`,
      { session: testSession },
    );
    await screen.findByText("Welcome to the harbour.");
    const { queryKey } = releaseReportQuery(testProject.id, newerId);
    await waitFor(() =>
      expect(queryClient.getQueryState(queryKey)?.status).toBe("success"),
    );
    expect(
      screen.getAllByRole("alert").every((alert) => alert.textContent === ""),
    ).toBe(true);
    expect(
      screen.queryByRole("heading", { name: "Validation report" }),
    ).toBeNull();
  });

  it("names a jumper's target on its own board, with no link", async () => {
    const files = filesWith(
      "boards/harbour.json",
      (file: { nodes: { id: string; target?: unknown }[] }) => {
        const jumper = file.nodes.find((n) => n.id === "nd_e");
        if (jumper !== undefined) {
          jumper.target = { boardId: harbourId, nodeId: "nd_b" };
        }
      },
    );
    releasesPage({ zip: await zipOf(files) });
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    expect(await screen.findByText("Jumps to Reply on Harbour")).toBeDefined();
    expect(
      screen.queryByRole("link", { name: "Jumps to Reply on Harbour" }),
    ).toBeNull();
  });

  it("calls no node unreached on a board without an entry node", async () => {
    const files = filesWith(
      "boards/tower.json",
      (file: { board: { entryNodeId?: string } }) => {
        delete file.board.entryNodeId;
      },
    );
    releasesPage({ zip: await zipOf(files) });
    renderApp(
      `/projects/${testProject.id}/releases/${newerId}?board=${towerId}`,
      { session: testSession },
    );
    await screen.findByText("The wind howls.");
    expect(screen.queryByText("Not reached from the entry node")).toBeNull();
  });

  it("keeps the stored report on the page where reading it again fails", async () => {
    let fails = false;
    releasesPage({
      stored: () => {
        if (fails) {
          throw refused(429, { code: "rate_limited" });
        }
        return report([warning()]);
      },
    });
    const { queryClient } = renderApp(
      `/projects/${testProject.id}/releases/${newerId}`,
      { session: testSession },
    );
    await screen.findByText("Nothing leaves this node.");
    fails = true;
    const { queryKey } = releaseReportQuery(testProject.id, newerId);
    await act(() => queryClient.invalidateQueries({ queryKey }));
    expect(queryClient.getQueryState(queryKey)?.status).toBe("error");
    expect(screen.getByText("Nothing leaves this node.")).toBeDefined();
  });

  it("shows the blank line of a text that begins with an empty paragraph", async () => {
    const files = filesWith(
      "boards/tower.json",
      (file: { nodes: { text?: { segments: unknown[] } }[] }) => {
        file.nodes[0].text?.segments.unshift({ kind: "paragraph" });
      },
    );
    releasesPage({ zip: await zipOf(files) });
    renderApp(
      `/projects/${testProject.id}/releases/${newerId}?board=${towerId}`,
      { session: testSession },
    );
    const line = await screen.findByText("The wind howls.");
    const paragraph = line.closest("p") as HTMLElement;
    const before = paragraph.previousElementSibling;
    expect(before?.tagName).toBe("P");
    expect(before?.querySelector("br")).not.toBeNull();
    expect(before?.textContent).toBe("");
  });

  it("spends no export on a read that failed as the window gets the focus again", async () => {
    const calls = releasesPage({ zip: new Uint8Array(8) });
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    await screen.findByText(
      "This release could not be read here. Download its zip instead.",
    );
    try {
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    } finally {
      focusManager.setFocused(undefined);
    }
    expect(callsOf(calls, "exportSnapshot")).toHaveLength(1);
  });

  it("spends one export on a read whose answer was cut off", async () => {
    const calls = releasesPage();
    answerExport(calls, () =>
      Promise.reject(new NetworkError(new TypeError("body stream ended"))),
    );
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    await screen.findByRole("heading", { level: 1, name: "Release 1.4.0" });
    await waitFor(() =>
      expect(callsOf(calls, "exportSnapshot")).toHaveLength(1),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(callsOf(calls, "exportSnapshot")).toHaveLength(1);
  });

  it("spends no export on its files as the project is read again", async () => {
    const calls = releasesPage();
    const { queryClient } = renderApp(
      `/projects/${testProject.id}/releases/${newerId}`,
      { session: testSession },
    );
    await screen.findByText("Welcome to the harbour.");
    await act(() => readProjectAgain(queryClient, testProject.id));
    expect(callsOf(calls, "exportSnapshot")).toHaveLength(1);
  });

  it("lists the stored report by severity, with what is muted apart", async () => {
    const stored = report([
      warning({
        code: "expr_invalid",
        severity: "error",
        message: "The condition does not compile.",
      }),
      warning({ entity_id: "nd_b", node_id: "nd_b" }),
    ]);
    releasesPage({
      stored: () => ({
        ...stored,
        muted: [
          warning({
            entity_id: "nd_c",
            node_id: "nd_c",
            message: "A muted warning.",
            mute: { reason: "Fine.", muted_at: "2026-11-14T10:00:00Z" },
          }),
        ],
      }),
    });
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    await screen.findByRole("heading", { name: "Error (1)" });
    expect(screen.getByRole("heading", { name: "Warning (1)" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Muted (1)" })).toBeDefined();
    expect(screen.getByText("Reason: Fine.")).toBeDefined();
  });

  it("says why a release that it cannot read is not shown", async () => {
    const calls = releasesPage({ zip: new Uint8Array(8) });
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    expect(
      await screen.findByText(
        "This release could not be read here. Download its zip instead.",
      ),
    ).toBeDefined();
    // Each export counts against the hourly limit, and the same zip would
    // read the same again.
    expect(callsOf(calls, "exportSnapshot")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Download 1.4.0 as a zip" }),
    ).toBeDefined();
  });

  it("shows a failed release's reason and stored report, without files", async () => {
    const failed = snapshot({
      id: newerId,
      version: "1.4.0",
      status: "failed",
      failure_code: "validation_failed",
      counts: undefined,
    });
    const calls = releasesPage({ list: () => [failed] });
    renderApp(`/projects/${testProject.id}/releases/${newerId}`, {
      session: testSession,
    });
    await screen.findByText(/found validation errors/);
    // Nothing was published, so the page does not call this what was.
    expect(
      screen.queryByText(/read-only view of what was published/),
    ).toBeNull();
    expect(
      await screen.findByRole("heading", { name: "Validation report" }),
    ).toBeDefined();
    expect(screen.getByText("Nothing leaves this node.")).toBeDefined();
    expect(callsOf(calls, "exportSnapshot")).toEqual([]);
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
  });
});

describe("comparing releases", () => {
  // Verifies: FR-SNAP-04/AC4
  it("shows the summary, each change, a text's words, and collapses a change of position", async () => {
    const calls = releasesPage({
      diff: () =>
        diffOf({
          truncated: true,
          summary: {
            added: 12,
            cosmetic: 1,
            modified: 3,
            moved: 0,
            removed: 0,
            kinds: {
              ...diffOf().summary.kinds,
              node: { ...noCounts, added: 12, modified: 3, cosmetic: 1 },
            },
          },
          boards: [
            {
              board: { id: harbourId, name: "Harbour", slug: "harbour" },
              omitted: 4,
              changes: [
                {
                  id: "nd_a",
                  kind: "node",
                  change: "modified",
                  type: "element",
                  title: "Greet",
                  fields: [
                    {
                      field: "text",
                      before: "Hello there",
                      after: "Hello world",
                      words: [
                        { op: "equal", text: "Hello " },
                        { op: "delete", text: "there" },
                        { op: "insert", text: "world" },
                      ],
                    },
                    {
                      field: "condition",
                      before: "gold > 1",
                      after: "gold > 2",
                      refsChanged: true,
                    },
                  ],
                },
                {
                  id: "nd_b",
                  kind: "node",
                  change: "modified",
                  cosmetic: true,
                  type: "element",
                  title: "Reply",
                  fields: [
                    {
                      field: "position",
                      before: { x: 0, y: 0 },
                      after: { x: 1, y: 0 },
                    },
                  ],
                },
              ],
            },
          ],
        }),
    });
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${olderId}&to=${newerId}`,
      { session: testSession },
    );
    await screen.findByRole("heading", { level: 1, name: "Compare releases" });
    const row = (await screen.findByRole("rowheader", { name: "Nodes" }))
      .parentElement as HTMLElement;
    expect(
      within(row)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["12", "3", "0", "0", "1"]);
    expect(screen.getByText(/too large to list whole/)).toBeDefined();
    expect(screen.getByText("4 more changes are not listed.")).toBeDefined();
    expect(screen.getByText("there").tagName).toBe("DEL");
    expect(screen.getByText("world").tagName).toBe("INS");
    expect(screen.getByText("Before: gold > 1")).toBeDefined();
    expect(
      screen.getByText("What this expression refers to changed."),
    ).toBeDefined();
    // A change of position alone is collapsed.
    const collapsed = screen
      .getByText("1 change of position only")
      .closest("details");
    expect(collapsed?.open).toBe(false);
    expect(collapsed?.textContent).toContain("Reply");
    expect(callsOf(calls, "diffSnapshots")[0][1]).toMatchObject({
      body: { from: olderId, to: newerId },
      headers: { "X-CSRF-Token": testSession.csrf_token },
    });
  });

  it("names each host function whose declaration changed, with its declaration on either side", async () => {
    const declared = { parameters: [], pure: true, returns: "bool" };
    releasesPage({
      diff: () =>
        diffOf({
          project: {
            ...diffOf().project,
            fields: [
              {
                field: "functions",
                function: "has_boat",
                after: { name: "has_boat", ...declared },
              },
              {
                field: "functions",
                function: "tide",
                before: { name: "tide", ...declared },
              },
            ],
          },
        }),
    });
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${olderId}&to=${newerId}`,
      { session: testSession },
    );
    const project = await screen.findByRole("region", { name: "Project" });
    const [boat, tide] = ["has_boat", "tide"].map(
      (name) =>
        within(project).getByText(name).closest("dt")?.nextElementSibling
          ?.textContent,
    );
    expect(boat).toContain("Before: (none)");
    expect(boat).toContain('After: {"name":"has_boat"');
    expect(tide).toContain('Before: {"name":"tide"');
    expect(tide).toContain("After: (none)");
  });

  it("tells apart a component's attributes, and nodes that have no name", async () => {
    releasesPage({
      diff: () =>
        diffOf({
          project: {
            ...diffOf().project,
            attributes: [
              {
                id: "atr_health_a",
                kind: "attribute",
                change: "modified",
                name: "Health",
                componentType: "cty_hero",
              },
              {
                id: "atr_health_b",
                kind: "attribute",
                change: "modified",
                name: "Health",
                componentType: "cty_foe",
              },
            ],
            components: [
              {
                id: "cmp_elara",
                kind: "component",
                change: "modified",
                name: "Elara",
                fields: [
                  {
                    field: "attributes",
                    attribute: "atr_mood",
                    before: "calm",
                    after: "angry",
                  },
                  {
                    field: "attributes",
                    attribute: "atr_trust",
                    before: 1,
                    after: 2,
                  },
                ],
              },
            ],
          },
          boards: [
            {
              board: { id: harbourId, name: "Harbour", slug: "harbour" },
              omitted: 0,
              changes: [
                {
                  id: "nd_untitled",
                  kind: "node",
                  change: "modified",
                  type: "branch",
                },
                {
                  id: "out_yes",
                  kind: "branch_output",
                  change: "added",
                  branch: "nd_fork",
                },
                {
                  id: "con_plain",
                  kind: "connection",
                  change: "added",
                  from: "nd_a",
                  to: "nd_b",
                },
              ],
            },
          ],
        }),
    });
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${olderId}&to=${newerId}`,
      { session: testSession },
    );
    expect(await screen.findByText("atr_mood")).toBeDefined();
    expect(screen.getByText("atr_trust")).toBeDefined();
    expect(screen.getByText(/nd_untitled/)).toBeDefined();
    expect(screen.getByText("Of component type cty_hero")).toBeDefined();
    expect(screen.getByText("Of component type cty_foe")).toBeDefined();
    expect(screen.getByText("Of branch nd_fork")).toBeDefined();
    expect(screen.getByText("From nd_a to nd_b")).toBeDefined();
  });

  it("compares the newest two by default, and with the draft once asked", async () => {
    const calls = releasesPage();
    renderApp(`/projects/${testProject.id}/releases/compare`, {
      session: testSession,
    });
    await screen.findByText("These two are the same.");
    expect(callsOf(calls, "diffSnapshots")[0][1]).toMatchObject({
      body: { from: olderId, to: newerId },
    });
    const user = userEvent.setup();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "To" }),
      "draft",
    );
    await waitFor(() =>
      expect(
        callsOf(calls, "diffSnapshots").some(
          ([, input]) =>
            (input as { body: { to: string } }).body.to === "draft",
        ),
      ).toBe(true),
    );
  });

  it("holds the pair that it picked as a newer release becomes ready", async () => {
    let list = [newer, older];
    const calls = releasesPage({ list: () => list });
    const { router, queryClient } = renderApp(
      `/projects/${testProject.id}/releases/compare`,
      { session: testSession },
    );
    await screen.findByText("These two are the same.");
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        from: olderId,
        to: newerId,
      }),
    );
    list = [
      snapshot({ id: newId("snapshot"), version: "1.5.0" }),
      newer,
      older,
    ];
    await act(() => readReleasesAgain(queryClient, testProject.id));
    await waitFor(() => expect(screen.getAllByText("1.5.0")).toHaveLength(2));
    expect(
      (screen.getByRole("combobox", { name: "From" }) as HTMLSelectElement)
        .value,
    ).toBe(olderId);
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
  });

  it("shows no diff of the pair before while it reads the next", async () => {
    let answer: () => Diff | Promise<Diff> = () => diffOf({ truncated: true });
    let finish: (diff: Diff) => void = () => undefined;
    releasesPage({ diff: () => answer() });
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${olderId}&to=${newerId}`,
      { session: testSession },
    );
    await screen.findByText(/too large to list whole/);
    answer = () =>
      new Promise<Diff>((resolve) => {
        finish = resolve;
      });
    const user = userEvent.setup();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "To" }),
      "draft",
    );
    expect(await screen.findByText("Comparing…")).toBeDefined();
    expect(screen.queryByText(/too large to list whole/)).toBeNull();
    await act(async () => finish(diffOf()));
    expect(await screen.findByText("These two are the same.")).toBeDefined();
  });

  it("reads a comparison with the draft once, and again when asked", async () => {
    const realtime = fakeRealtime();
    const calls = releasesPage();
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${newerId}&to=draft`,
      { session: testSession, realtime },
    );
    await screen.findByText("These two are the same.");
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "node.update", payload: { id: "nd_a", title: "Greet" } }],
        [{ id: "nd_a", rev: 2 }],
      ),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Compare again" }));
    await waitFor(() =>
      expect(callsOf(calls, "diffSnapshots")).toHaveLength(2),
    );
  });

  it("offers no new comparison of two releases, which never change", async () => {
    releasesPage();
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${olderId}&to=${newerId}`,
      { session: testSession },
    );
    await screen.findByText("These two are the same.");
    expect(screen.queryByRole("button", { name: "Compare again" })).toBeNull();
  });

  it("offers a failed comparison of two releases again", async () => {
    let fails = true;
    const calls = releasesPage({
      diff: () => {
        if (fails) {
          throw refused(500, { code: "internal" });
        }
        return diffOf();
      },
    });
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${olderId}&to=${newerId}`,
      { session: testSession },
    );
    const again = await screen.findByRole("button", { name: "Compare again" });
    // The route counts in the rate limit of writes, so it is sent once.
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
    fails = false;
    await userEvent.setup().click(again);
    await screen.findByText("These two are the same.");
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Compare again" })).toBeNull();
  });

  it("names a side that no ready release is as what it is", async () => {
    const gone = newId("snapshot");
    releasesPage();
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${gone}&to=${newerId}`,
      { session: testSession },
    );
    const from = (await screen.findByRole("combobox", {
      name: "From",
    })) as HTMLSelectElement;
    expect(from.value).toBe(gone);
    expect(from.selectedOptions[0].textContent).toBe(
      "A release not listed here",
    );
  });

  it("says so where a text's words are the same, without saying what else changed", async () => {
    releasesPage({
      diff: () =>
        diffOf({
          summary: {
            ...diffOf().summary,
            modified: 1,
            kinds: {
              ...diffOf().summary.kinds,
              node: { ...noCounts, modified: 1 },
            },
          },
          boards: [
            {
              board: { id: harbourId, name: "Harbour", slug: "harbour" },
              omitted: 0,
              changes: [
                {
                  id: "nd_a",
                  kind: "node",
                  change: "modified",
                  type: "element",
                  title: "Greet",
                  fields: [
                    {
                      field: "text",
                      before: "Hello",
                      after: "Hello",
                      words: [{ op: "equal", text: "Hello" }],
                    },
                  ],
                },
              ],
            },
          ],
        }),
    });
    renderApp(
      `/projects/${testProject.id}/releases/compare?from=${olderId}&to=${newerId}`,
      { session: testSession },
    );
    expect(
      await screen.findByText(
        "Its words are the same. Its formatting, links, or what it refers to changed.",
      ),
    ).toBeDefined();
  });

  it("says so where there is nothing to compare", async () => {
    releasesPage({ list: () => [] });
    renderApp(`/projects/${testProject.id}/releases/compare`, {
      session: testSession,
    });
    expect(
      await screen.findByText("There is no ready release to compare yet."),
    ).toBeDefined();
  });
});

/** The content hash of the draft as the diff of round, from 1, read it. */
function hashOf(round: number): string {
  return `sha256:${String(round).padStart(64, "0")}`;
}

/** A diff of the draft, of the content hash of round, into the older release, which changes a node, but for what more says. */
function restoration(round = 1, more: Partial<Diff> = {}): Diff {
  const diff = diffOf();
  return {
    ...diff,
    from: { kind: "draft", contentHash: hashOf(round) },
    to: { ...diff.from },
    summary: {
      ...diff.summary,
      modified: 1,
      kinds: { ...diff.summary.kinds, node: { ...noCounts, modified: 1 } },
    },
    boards: [
      {
        board: { id: harbourId, name: "Harbour", slug: "harbour" },
        omitted: 0,
        changes: [
          {
            id: "nd_a",
            kind: "node",
            change: "modified",
            title: `Greet, round ${round}`,
            fields: [],
          },
        ],
      },
    ],
    ...more,
  };
}

/** The answer to a restoration that applied, or to its undo, of seq. */
function restoredAnswer(seq = 2) {
  return {
    status: "applied",
    seq,
    revisions: [{ id: "nd_a", rev: seq + 2 }],
    not_reconnected: [],
    undo: [
      {
        type: "draft.revert",
        payload: { command_id: "0190f7a0-0000-7000-8000-000000000001" },
        expected_rev: { nd_a: seq + 2 },
      },
    ],
  };
}

/** Renders the page that restores the draft from the older release, and returns it, with a user of it, once its heading is there. */
async function openRestoration() {
  const view = renderApp(
    `/projects/${testProject.id}/releases/restore?release=${olderId}`,
    { session: testSession },
  );
  await screen.findByRole("heading", { level: 1, name: "Restore the draft" });
  return { ...view, user: userEvent.setup() };
}

/** Returns the button that confirms the restoration. */
function confirmButton() {
  return screen.getByRole("button", { name: "Restore the draft" });
}

/** Reports whether the button that confirms the restoration can be used. */
function confirms(): boolean {
  return confirmButton().getAttribute("aria-disabled") !== "true";
}

describe("restoring the draft from a release", () => {
  // Verifies: FR-SNAP-05/AC1
  it("shows what it changes in the draft, and restores it once that is confirmed, as the draft of the diff", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const sent: Command[][] = [];
    const calls = releasesPage({
      diff: () => restoration(),
      apply: (commands) => {
        sent.push(commands);
        return new Promise((resolve) => {
          answer = resolve;
        });
      },
    });
    const { user } = await openRestoration();
    expect(document.title).toContain("Restore the draft of Harbour");
    await screen.findByText(/Greet, round 1/);
    expect(callsOf(calls, "diffSnapshots")[0][1]).toMatchObject({
      body: { from: "draft", to: olderId },
    });
    // Undo expects what the restoration changed to be as it left it.
    expect(screen.getByText(/^Folders, colours, sizes/).textContent).toMatch(
      /Undo takes the whole restoration back, as long as nobody else has changed anything that it changed\.$/,
    );
    expect(sent).toEqual([]);

    await user.click(confirmButton());
    expect(await screen.findByText("Restoring the draft…")).toBeDefined();
    // The page's own restoration is no edit that it waits for.
    expect(screen.queryByText(/still being saved/)).toBeNull();
    await user.click(confirmButton());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toHaveLength(1);
    expect(sent[0][0]).toMatchObject({
      type: "draft.restore",
      payload: { snapshot_id: olderId, draft_hash: hashOf(1) },
    });
    await act(async () => answer(restoredAnswer()));
    expect(
      await screen.findByText(
        "The draft was restored from 1.3.0. Undo takes it back.",
      ),
    ).toBeDefined();
    // What was confirmed is done, and the focus is on what is left.
    expect(screen.queryByText(/Greet, round 1/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Restore the draft" }),
    ).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Compare again" }),
    );
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
  });

  // What the page says of a restoration holds until it is undone, and the
  // Undo that it names is then of the step before.
  // Verifies: FR-SNAP-05/AC2
  it("compares again once the restoration is undone, rather than say that Undo takes it back", async () => {
    let round = 0;
    const sent: string[] = [];
    const calls = releasesPage({
      diff: () => restoration(++round),
      apply: ([command]) => {
        sent.push(command.type);
        return restoredAnswer(1 + sent.length);
      },
    });
    const { user } = await openRestoration();
    await screen.findByText(/Greet, round 1/);
    await user.click(confirmButton());
    await screen.findByText(/Undo takes it back/);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText(/Greet, round 2/);
    expect(sent).toEqual(["draft.restore", "draft.revert"]);
    expect(screen.queryByText(/The draft was restored/)).toBeNull();
    expect(confirms()).toBe(true);
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(2);
  });

  // The app's general words of a slug that is taken are of a workspace's
  // address, and the server's details, in English, name what keeps the undo
  // by its ID.
  it.each([
    [
      "slug_taken",
      409,
      "Couldn't undo: The slug that would come back belongs to another board by now, maybe one in the trash.",
    ],
    [
      "key_taken",
      409,
      "Couldn't undo: The key that would come back belongs to something else by now.",
    ],
    [
      "validation_failed",
      422,
      "Couldn't undo: A branch's outputs have changed since, or something was deleted for good, or the restoration was too long ago. The draft stays as it is. You can still restore it from a release.",
    ],
  ])(
    "says why its undo is refused with %s in words of the undo's own",
    async (code, status, told) => {
      releasesPage({
        diff: () => restoration(),
        apply: ([command]) => {
          if (command.type === "draft.restore") {
            return restoredAnswer();
          }
          throw refused(status, {
            code,
            details: {
              errors: [
                {
                  location: "body.commands[0].payload.command_id",
                  message:
                    "can no longer be undone: bd_a had the slug that bd_b has now",
                },
              ],
            },
          });
        },
      });
      const { user } = await openRestoration();
      await screen.findByText(/Greet, round 1/);
      await user.click(confirmButton());
      await screen.findByText(/Undo takes it back/);
      await user.click(screen.getByRole("button", { name: "Undo" }));
      expect(await screen.findByText(told)).toBeDefined();
    },
  );

  // Whoever does not see the changes hears of them, as each comparison ends
  // while the focus stays where it is.
  it("tells a screen reader that it compares, and how much the restoration changes, or that it changes nothing", async () => {
    let finish: (diff: Diff) => void = () => undefined;
    releasesPage({
      diff: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const told = () =>
      within(screen.getByRole("main"))
        .getAllByRole("status")
        .map((region) => region.textContent)
        .filter((text) => text !== "All changes saved")
        .join("");
    const { user } = await openRestoration();
    await waitFor(() => expect(told()).toBe("Comparing…"));
    await act(async () => finish(restoration()));
    await waitFor(() =>
      expect(told()).toBe("Restoring the draft makes 1 change."),
    );
    await user.click(screen.getByRole("button", { name: "Compare again" }));
    await waitFor(() => expect(told()).toBe("Comparing…"));
    await act(async () =>
      finish(restoration(2, { summary: diffOf().summary, boards: [] })),
    );
    await waitFor(() =>
      expect(told()).toMatch(/^The draft already holds what this release/),
    );
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Compare again" }),
    );
  });

  it("names no undo of a restoration whose answer brought none, as one that changed nothing", async () => {
    releasesPage({
      diff: () => restoration(),
      apply: () => ({ ...restoredAnswer(), revisions: [], undo: [] }),
    });
    const { user } = await openRestoration();
    await screen.findByText(/Greet, round 1/);
    await user.click(confirmButton());
    expect(
      await screen.findByText("The draft was restored from 1.3.0."),
    ).toBeDefined();
  });

  it("compares again, and asks again, where the draft has changed since it was compared", async () => {
    let round = 0;
    const hashes: unknown[] = [];
    let finish: (diff: Diff) => void = () => undefined;
    releasesPage({
      diff: () => {
        round++;
        return round === 1
          ? restoration(1)
          : new Promise((resolve) => {
              finish = resolve;
            });
      },
      apply: ([command]) => {
        hashes.push((command.payload as { draft_hash: string }).draft_hash);
        if (hashes.length === 1) {
          throw refused(409, {
            code: "draft_changed",
            message: "The draft has changed since you were shown it.",
            details: {
              errors: [
                {
                  location: "body.commands[0].payload.draft_hash",
                  message: "is not the content hash of the draft",
                },
              ],
            },
          });
        }
        return restoredAnswer();
      },
    });
    const { user } = await openRestoration();
    await screen.findByText(/Greet, round 1/);
    await user.click(confirmButton());
    expect(
      await screen.findByText("The draft has changed since you were shown it."),
    ).toBeDefined();
    // What was refused is not shown, nor confirmed, as the next is read.
    await waitFor(() => expect(round).toBe(2));
    expect(screen.queryByText(/Greet, round 1/)).toBeNull();
    expect(confirms()).toBe(false);
    expect(document.activeElement).toBe(confirmButton());
    await user.click(confirmButton());
    expect(hashes).toEqual([hashOf(1)]);
    await act(async () => finish(restoration(2)));
    await screen.findByText(/Greet, round 2/);
    expect(
      screen.getByText("The draft has changed since you were shown it."),
    ).toBeDefined();
    await user.click(confirmButton());
    await screen.findByText(/The draft was restored from 1\.3\.0/);
    expect(hashes).toEqual([hashOf(1), hashOf(2)]);
    expect(
      screen.queryByText("The draft has changed since you were shown it."),
    ).toBeNull();
  });

  it("says that the draft may have been restored where no answer came, keeps nothing to send later, and compares again", async () => {
    let round = 0;
    const calls = releasesPage({
      diff: () => {
        round++;
        return round === 1
          ? restoration(1)
          : restoration(2, { summary: diffOf().summary, boards: [] });
      },
      apply: () => {
        throw new NetworkError(new TypeError("Failed to fetch"));
      },
    });
    const { user, documents } = await openRestoration();
    await screen.findByText(/Greet, round 1/);
    await user.click(confirmButton());
    expect(
      await screen.findByText(
        /The draft may have been restored all the same, which Undo would not take back/,
      ),
    ).toBeDefined();
    expect(
      await screen.findByText(
        /^The draft already holds what this release holds, so there is nothing to restore, and the draft stays as it is\./,
      ),
    ).toBeDefined();
    expect(confirms()).toBe(false);
    expect(callsOf(calls, "applyCommands")).toHaveLength(1);
    expect(documents.get(testProject.id).store.getState()).toMatchObject({
      sending: 0,
      queued: 0,
    });
  });

  it("waits for the page's batches, and for what becomes of those that the server refused", async () => {
    const calls = releasesPage({ diff: () => restoration() });
    const { user, documents } = await openRestoration();
    await screen.findByText(/Greet, round 1/);
    const { store } = documents.get(testProject.id);
    act(() => store.setState({ sending: 1 }));
    expect(
      screen.getByText(/latest edits are still being saved/),
    ).toBeDefined();
    await user.click(confirmButton());
    act(() => store.setState({ review: 1 }));
    expect(screen.getByText(/wait for your review/)).toBeDefined();
    await user.click(confirmButton());
    expect(callsOf(calls, "applyCommands")).toEqual([]);
    act(() => store.setState({ sending: 0, review: 0 }));
    expect(confirms()).toBe(true);
    expect(screen.queryByText(/still being saved/)).toBeNull();
  });

  it("says that there is nothing to restore where the project's name and slug alone differ, which it keeps", async () => {
    const diff = diffOf();
    releasesPage({
      diff: () =>
        restoration(1, {
          boards: [],
          project: {
            ...diff.project,
            fields: [
              { field: "name", before: "Harbour", after: "Port" },
              { field: "slug", before: "harbour", after: "port" },
            ],
          },
          summary: {
            ...diff.summary,
            modified: 1,
            kinds: {
              ...diff.summary.kinds,
              project: { ...noCounts, modified: 1 },
            },
          },
        }),
    });
    await openRestoration();
    expect(await screen.findByText(/nothing to restore/)).toBeDefined();
    expect(confirms()).toBe(false);
    expect(screen.queryByText(/After: Port/)).toBeNull();
  });

  it("leaves the project's name and slug alone out of what a restoration changes", () => {
    const diff = restoration(1);
    expect(withoutKept(diff)).toBe(diff);
    const entry = { field: "entry", after: { boardId: harbourId } };
    const changed: Diff = {
      ...diff,
      project: {
        ...diff.project,
        fields: [entry, { field: "name", before: "Harbour", after: "Port" }],
      },
      summary: {
        ...diff.summary,
        modified: 2,
        kinds: {
          ...diff.summary.kinds,
          project: { ...noCounts, modified: 1 },
        },
      },
    };
    const kept = withoutKept(changed);
    expect(kept.project.fields).toEqual([entry]);
    expect(kept.summary).toEqual(changed.summary);
  });

  it("restores from the release that the user chooses, the newest at first, and drops what it said of another", async () => {
    const targets: unknown[] = [];
    const calls = releasesPage({
      diff: () => restoration(),
      apply: () => {
        throw refused(409, { code: "snapshot_not_ready", message: "Not yet." });
      },
    });
    const { router } = renderApp(
      `/projects/${testProject.id}/releases/restore`,
      { session: testSession },
    );
    const select = (await screen.findByRole("combobox", {
      name: "Release to restore from",
    })) as HTMLSelectElement;
    expect(select.value).toBe(newerId);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ release: newerId }),
    );
    await screen.findByText(/Greet, round 1/);
    const user = userEvent.setup();
    await user.click(confirmButton());
    await screen.findByText("Not yet.");
    // The server's own refusal of the release leaves the comparison.
    expect(callsOf(calls, "diffSnapshots")).toHaveLength(1);
    await user.selectOptions(select, olderId);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ release: olderId }),
    );
    expect(screen.queryByText("Not yet.")).toBeNull();
    await screen.findByText(/Greet, round 1/);
    for (const [, input] of callsOf(calls, "diffSnapshots")) {
      targets.push((input as { body: unknown }).body);
    }
    expect(targets).toEqual([
      { from: "draft", to: newerId },
      { from: "draft", to: olderId },
    ]);
  });

  // What the page read before the restoration is no longer what one changes.
  it("shows no comparison from before the restoration once another release is chosen", async () => {
    let round = 0;
    const calls = releasesPage({
      diff: () => restoration(++round),
      apply: () => restoredAnswer(),
    });
    const { user } = await openRestoration();
    await screen.findByText(/Greet, round 1/);
    await user.click(confirmButton());
    await screen.findByText(/Undo takes it back/);
    const shown: string[] = [];
    const watch = new MutationObserver(() => {
      shown.push(document.body.textContent ?? "");
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Release to restore from" }),
      newerId,
    );
    await waitFor(() =>
      expect(callsOf(calls, "diffSnapshots").at(-1)?.[1]).toMatchObject({
        body: { from: "draft", to: newerId },
      }),
    );
    await screen.findByText(/Greet, round/);
    watch.disconnect();
    expect(shown.filter((text) => text.includes("Greet, round 1"))).toEqual([]);
  });

  it("is linked from each ready release for an owner or an admin of a project that is not archived alone", async () => {
    releasesPage({ role: "admin" });
    const { unmount } = await openReleases();
    const link = screen.getByRole("link", {
      name: "Restore the draft from 1.3.0",
    });
    expect(link.getAttribute("href")).toContain(
      `/releases/restore?release=${olderId}`,
    );
    unmount();
    for (const answers of [
      { role: "editor" },
      { role: "owner", archivedAt: "2026-11-12T10:00:00Z" },
    ] as const) {
      releasesPage({ ...answers, diff: () => restoration() });
      const list = await openReleases();
      expect(screen.queryByRole("link", { name: /^Restore/ })).toBeNull();
      list.unmount();
      const page = await openRestoration();
      expect(
        screen.getByText(
          /Only an owner or an admin of the project can restore/,
        ),
      ).toBeDefined();
      expect(
        screen.queryByRole("button", { name: "Restore the draft" }),
      ).toBeNull();
      page.unmount();
    }
  });

  it("says so where there is no release to restore from", async () => {
    releasesPage({ list: () => [] });
    renderApp(`/projects/${testProject.id}/releases/restore`, {
      session: testSession,
    });
    expect(
      await screen.findByText("There is no ready release to restore from yet."),
    ).toBeDefined();
  });
});
