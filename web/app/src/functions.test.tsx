import "fake-indexeddb/auto";
import {
  type HostFunction,
  NetworkError,
  type ProjectBody,
} from "@storycreep/shared/api";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testSession } from "./test/app";
import { fakeApi, refused, startPage, testProject } from "./test/fake";
import { fakeRealtime } from "./test/realtime";

// The page of a project's host functions, as the router shows it, over a
// fake of the API's client (PRD FR-EXPR-05, plan note N149): the list, what
// the dialogs send, their refusals, and what a viewer sees.

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const giveItem: HostFunction = {
  name: "give_item",
  parameters: [
    { name: "item", type: "string" },
    { name: "count", type: "int" },
  ],
  returns: "int",
  pure: false,
};
const hasItem: HostFunction = {
  name: "has_item",
  description: "Whether the player has the item.",
  parameters: [{ name: "item", type: "string" }],
  returns: "bool",
  pure: true,
};

/** Answers the page of project, whose batches answer answers, each applied by default. */
function functionsPage(
  project: ProjectBody = { ...testProject, functions: [giveItem, hasItem] },
  answer: (batch: number) => unknown = (batch) => ({
    status: "applied",
    seq: 2 + batch,
    revisions: [{ id: testProject.id, rev: 2 + batch }],
    not_reconnected: [],
    undo: [],
  }),
) {
  let batch = 0;
  return fakeApi((operation) => {
    switch (operation) {
      case "getProject":
        return project;
      case "listFolders":
      case "listBoards":
        return { items: [], next_cursor: null };
      case "applyCommands":
        return answer(batch++);
    }
    const start = startPage(operation);
    if (start === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return start;
  });
}

/** Returns the commands of the batches that calls sent, without their IDs. */
function sent(calls: ReturnType<typeof fakeApi>) {
  return calls.mock.calls
    .filter(([operation]) => operation === "applyCommands")
    .map(([, input]) =>
      (
        input as {
          body: { commands: { command_id: string; type: string }[] };
        }
      ).body.commands.map(({ command_id: _, ...command }) => command),
    );
}

async function open(options: Parameters<typeof renderApp>[1] = {}) {
  renderApp(`/projects/${testProject.id}/functions`, {
    session: testSession,
    ...options,
  });
  return screen.findByRole("region", { name: "All functions" });
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("the page of a project's host functions", () => {
  it("lists each with what it takes and gives, and where it may be called", async () => {
    functionsPage();
    const list = await open();
    expect(
      screen.getByRole("heading", { level: 1, name: "Game functions" }),
    ).toBeDefined();
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(
      within(items[0]).getByRole("heading", { name: "give_item(item, count)" }),
    ).toBeDefined();
    expect(items[0].textContent).toContain("countwhole number (int)");
    expect(items[0].textContent).toContain("Scripts only");
    expect(items[1].textContent).toContain("Whether the player has the item.");
    expect(items[1].textContent).toContain("true or false (bool)");
    expect(items[1].textContent).toContain("Conditions and scripts");
    // The project's navigation has the page, and says that it is the one shown.
    expect(
      within(
        screen.getByRole("navigation", { name: "Project Harbour" }),
      ).getByRole("link", { name: "Functions", current: "page" }),
    ).toBeDefined();
  });

  it("shows a viewer the functions, and offers no change of them, nor to anyone in an archived project", async () => {
    functionsPage({ ...testProject, role: "viewer", functions: [hasItem] });
    const list = await open();
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).queryAllByRole("button")).toEqual([]);
  });

  it("offers no change in an archived project", async () => {
    functionsPage({
      ...testProject,
      archived_at: "2026-11-01T10:00:00Z",
    });
    const list = await open();
    expect(within(list).getByText("No game functions yet.")).toBeDefined();
    expect(within(list).queryAllByRole("button")).toEqual([]);
  });

  it("declares a function with its parameters in the order that the form shows them, and gives the focus back", async () => {
    const user = userEvent.setup();
    const calls = functionsPage(testProject);
    await open();
    await user.click(button("New function"));
    const dialog = await screen.findByRole("dialog", { name: "New function" });
    const form = within(dialog);
    await user.type(form.getByLabelText("Name"), " open_chest ");
    // Each parameter's name has the focus as it is added, and the button that
    // adds one as one is removed.
    const add = form.getByRole("button", { name: "Add a parameter" });
    for (const name of ["place", "wrong", "loud"]) {
      await user.click(add);
      await user.keyboard(name);
    }
    await user.click(form.getByRole("button", { name: "Remove parameter 2" }));
    await waitFor(() => expect(document.activeElement).toBe(add));
    await user.selectOptions(
      form.getByLabelText("Type of parameter 2"),
      "bool",
    );
    await user.selectOptions(form.getByLabelText("Returns"), "int");
    await user.click(form.getByRole("checkbox"));
    await user.type(form.getByLabelText("Description"), "Opens a chest.");
    await user.click(form.getByRole("button", { name: "Create the function" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(calls)).toEqual([
      [
        {
          type: "project.add_function",
          payload: {
            function: {
              name: "open_chest",
              description: "Opens a chest.",
              parameters: [
                { name: "place", type: "string" },
                { name: "loud", type: "bool" },
              ],
              returns: "int",
              pure: false,
            },
          },
        },
      ],
    ]);
    expect(screen.getByText("Function open_chest was saved.")).toBeDefined();
    expect(
      screen.getByRole("heading", { name: "open_chest(place, loud)" }),
    ).toBeDefined();
    expect(document.activeElement).toBe(button("New function"));
  });

  it("says why it offers no new function once the project has as many as it can", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 199 }, (_, i) => ({
      ...hasItem,
      name: `has_${String(i).padStart(3, "0")}`,
    }));
    functionsPage({ ...testProject, functions: many });
    await open();
    expect(screen.queryByText(/the most that it can have/)).toBeNull();
    await user.click(button("New function"));
    const form = within(await screen.findByRole("dialog"));
    await user.type(form.getByLabelText("Name"), "last");
    await user.click(form.getByRole("button", { name: "Create the function" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "New function" })).toBeNull();
    expect(
      screen.getByText(
        "The project has 200 functions, the most that it can have. Delete one to add another.",
      ),
    ).toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "All functions" }),
    );
  });

  it("offers no ninth parameter", async () => {
    const user = userEvent.setup();
    functionsPage(testProject);
    await open();
    await user.click(button("New function"));
    const form = within(await screen.findByRole("dialog"));
    for (let i = 0; i < 8; i++) {
      await user.click(form.getByRole("button", { name: "Add a parameter" }));
    }
    expect(form.getByLabelText("Name of parameter 8")).toBeDefined();
    expect(form.queryByRole("button", { name: "Add a parameter" })).toBeNull();
    await user.click(form.getByRole("button", { name: "Remove parameter 1" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        form.getByRole("button", { name: "Add a parameter" }),
      ),
    );
  });

  it("changes a function whole, expecting the project as it was, and says that a new name rewrites no call", async () => {
    const user = userEvent.setup();
    const calls = functionsPage();
    await open();
    await user.click(button("Change has_item"));
    const dialog = await screen.findByRole("dialog", {
      name: "Change has_item",
    });
    const form = within(dialog);
    const name = form.getByLabelText("Name") as HTMLInputElement;
    expect(name.value).toBe("has_item");
    expect(dialog.textContent).toContain(
      "Expressions that call the function by its old name are not rewritten.",
    );
    // What becomes of the calls that the change does not fit, as of another
    // number of parameters.
    const about = document.getElementById(
      dialog.getAttribute("aria-describedby") ?? "",
    );
    expect(about?.textContent).toContain(
      "Those that no longer fit it, such as ones that give it too few values, are not valid until you fix them.",
    );
    expect((form.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
    await user.clear(name);
    await user.type(name, "holds");
    await user.clear(form.getByLabelText("Description"));
    await user.click(form.getByRole("button", { name: "Save the function" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(calls)).toEqual([
      [
        {
          type: "project.change_function",
          payload: {
            name: "has_item",
            function: {
              name: "holds",
              parameters: [{ name: "item", type: "string" }],
              returns: "bool",
              pure: true,
            },
          },
          expected_rev: { [testProject.id]: 1 },
        },
      ],
    ]);
    expect(screen.getByRole("heading", { name: "holds(item)" })).toBeDefined();
    // Its item, and the button in it, has gone with the old name.
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "All functions" }),
    );
  });

  it("says a refusal under the field that it is of, and gives that the focus", async () => {
    const user = userEvent.setup();
    const refusals = [
      refused(409, {
        code: "key_taken",
        details: {
          errors: [
            {
              location: "body.commands[0].payload.function.name",
              message: "is the name of another function of the project",
            },
          ],
        },
      }),
      refused(422, {
        code: "key_invalid",
        details: {
          errors: [
            {
              location: "body.commands[0].payload.function.parameters[1].name",
              message: "is a reserved word",
            },
          ],
        },
      }),
    ];
    functionsPage(undefined, (batch) => {
      throw refusals[batch];
    });
    await open();
    await user.click(button("Change give_item"));
    const form = within(await screen.findByRole("dialog"));
    const save = form.getByRole("button", { name: "Save the function" });
    await user.clear(form.getByLabelText("Name"));
    await user.type(form.getByLabelText("Name"), "has_item");
    await user.click(save);
    expect(
      await form.findByText(
        "Another function of the project has this name. Choose another.",
      ),
    ).toBeDefined();
    const name = form.getByLabelText("Name");
    await waitFor(() => expect(document.activeElement).toBe(name));
    await user.click(save);
    const second = form.getByLabelText("Name of parameter 2");
    await waitFor(() => expect(document.activeElement).toBe(second));
    expect(second.getAttribute("aria-invalid")).toBe("true");
    // Removing a parameter takes the refusal of a place away with it.
    await user.click(form.getByRole("button", { name: "Remove parameter 1" }));
    expect(
      form.getByLabelText("Name of parameter 1").getAttribute("aria-invalid"),
    ).not.toBe("true");
  });

  it("deletes a function once confirmed, which says that calls of it stop being valid", async () => {
    const user = userEvent.setup();
    const calls = functionsPage();
    await open();
    await user.click(button("Delete has_item"));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete has_item?",
    });
    expect(dialog.textContent).toContain("are not valid until");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(sent(calls)).toEqual([
      [
        {
          type: "project.delete_function",
          payload: { name: "has_item" },
          expected_rev: { [testProject.id]: 1 },
        },
      ],
    ]);
    expect(screen.queryByRole("heading", { name: /has_item/ })).toBeNull();
    expect(screen.getByText("Function has_item was deleted.")).toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "All functions" }),
    );
  });

  /** The refusal of a batch for the project's revision, which has the functions as they are now, at rev 2. */
  const changedSince = (functions: HostFunction[]) =>
    refused(409, {
      code: "revision_conflict",
      details: {
        conflicts: [
          {
            command: 0,
            command_id: "00000000-0000-7000-8000-000000000001",
            type: "project.change_function",
            id: testProject.id,
            expected_rev: 1,
            exists: true,
            current_rev: 2,
          },
        ],
        states: { [testProject.id]: { ...testProject, rev: 2, functions } },
      },
    });

  /** Opens the change of has_item, and has another session change it to theirs meanwhile. */
  async function changedMeanwhile(theirs: HostFunction) {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = functionsPage(undefined, (batch) => ({
      status: "applied",
      seq: 3 + batch,
      revisions: [{ id: testProject.id, rev: 3 + batch }],
      not_reconnected: [],
      undo: [],
    }));
    const list = await open({ realtime });
    await user.click(button("Change has_item"));
    const form = within(await screen.findByRole("dialog"));
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "project.change_function",
            payload: { name: "has_item", function: theirs },
          },
        ],
        [{ id: testProject.id, rev: 2 }],
      ),
    );
    await waitFor(() =>
      expect(
        within(list).queryAllByRole("heading", { hidden: true }).length,
      ).toBeGreaterThan(1),
    );
    return {
      user,
      calls,
      form,
      save: () =>
        user.click(form.getByRole("button", { name: "Save the function" })),
    };
  }

  it("saves a change over what another member changed of the function's other fields, and takes back none of it", async () => {
    const theirs: HostFunction = { ...hasItem, returns: "int" };
    const { user, calls, form, save } = await changedMeanwhile(theirs);
    // The form shows the function as the dialog opened with it.
    expect((form.getByLabelText("Returns") as HTMLSelectElement).value).toBe(
      "bool",
    );
    await user.clear(form.getByLabelText("Description"));
    await user.type(form.getByLabelText("Description"), "How many.");
    await save();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(calls)).toEqual([
      [
        {
          type: "project.change_function",
          payload: {
            name: "has_item",
            function: { ...theirs, description: "How many." },
          },
          expected_rev: { [testProject.id]: 2 },
        },
      ],
    ]);
  });

  it("shows both values of what another member changed too, and saves over theirs only once the user saves again", async () => {
    const theirs: HostFunction = {
      ...hasItem,
      description: "Theirs.",
      parameters: [{ name: "thing", type: "string" }],
      returns: "int",
      pure: false,
    };
    const { user, calls, form, save } = await changedMeanwhile(theirs);
    await user.selectOptions(form.getByLabelText("Returns"), "float");
    await user.click(form.getByRole("button", { name: "Add a parameter" }));
    await user.keyboard("count");
    await user.selectOptions(form.getByLabelText("Type of parameter 2"), "int");
    await save();
    expect(await form.findByText(/^Someone else changed this/)).toBeDefined();
    expect(form.getAllByRole("listitem").map((i) => i.textContent)).toEqual(
      expect.arrayContaining([
        "Parameters: now “(thing: string)”, yours “(item: string, count: int)”",
        "Returns: now “whole number (int)”, yours “number (float)”",
      ]),
    );
    expect(sent(calls)).toEqual([]);
    // What they alone changed is as they left it.
    expect(
      (form.getByLabelText("Description") as HTMLTextAreaElement).value,
    ).toBe("Theirs.");
    expect((form.getByRole("checkbox") as HTMLInputElement).checked).toBe(
      false,
    );
    await save();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(calls)).toEqual([
      [
        {
          type: "project.change_function",
          payload: {
            name: "has_item",
            function: {
              ...theirs,
              returns: "float",
              parameters: [
                { name: "item", type: "string" },
                { name: "count", type: "int" },
              ],
            },
          },
          expected_rev: { [testProject.id]: 2 },
        },
      ],
    ]);
  });

  it("shows the function as another member left it where the user takes their version", async () => {
    const theirs: HostFunction = { ...hasItem, returns: "int" };
    const { user, calls, form, save } = await changedMeanwhile(theirs);
    await user.selectOptions(form.getByLabelText("Returns"), "float");
    await user.clear(form.getByLabelText("Name"));
    await user.type(form.getByLabelText("Name"), "holds");
    await save();
    await user.click(
      await form.findByRole("button", { name: "Use their version" }),
    );
    expect(form.queryByText(/^Someone else changed this/)).toBeNull();
    expect((form.getByLabelText("Returns") as HTMLSelectElement).value).toBe(
      "int",
    );
    expect((form.getByLabelText("Name") as HTMLInputElement).value).toBe(
      "has_item",
    );
    expect(sent(calls)).toEqual([]);
  });

  it("saves over what the server's refusal tells of the function, as the channel tells it later, and shows what both changed", async () => {
    const user = userEvent.setup();
    const answers = [
      changedSince([giveItem, { ...hasItem, pure: false }]),
      changedSince([giveItem, { ...hasItem, pure: false, returns: "int" }]),
    ];
    const calls = functionsPage(undefined, (batch) => {
      throw answers[batch];
    });
    await open();
    await user.click(button("Change has_item"));
    const form = within(await screen.findByRole("dialog"));
    await user.selectOptions(form.getByLabelText("Returns"), "float");
    await user.click(form.getByRole("button", { name: "Save the function" }));
    expect(
      await form.findByText(
        "Returns: now “whole number (int)”, yours “number (float)”",
      ),
    ).toBeDefined();
    // The first refusal told of a change of another field, over which the
    // save was made at once.
    expect(sent(calls).map(([c]) => c)).toMatchObject([
      {
        payload: { function: { returns: "float", pure: true } },
        expected_rev: { [testProject.id]: 1 },
      },
      {
        payload: { function: { returns: "float", pure: false } },
        expected_rev: { [testProject.id]: 2 },
      },
    ]);
  });

  it("sends nothing where the user leaves the function as it was, which would take back what another member changed of it that the page has yet to hear of", async () => {
    const user = userEvent.setup();
    const calls = functionsPage(undefined, () => {
      throw changedSince([giveItem, { ...hasItem, returns: "int" }]);
    });
    await open();
    await user.click(button("Change has_item"));
    const form = within(await screen.findByRole("dialog"));
    // A field that the user changes, and puts back, is as it was.
    await user.selectOptions(form.getByLabelText("Returns"), "float");
    await user.selectOptions(form.getByLabelText("Returns"), "bool");
    await user.click(form.getByRole("button", { name: "Save the function" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Function has_item was saved.")).toBeDefined();
    expect(sent(calls)).toEqual([]);
  });

  it("saves what the user makes of a function whose first save applied though no answer came to it, what they put back of it too", async () => {
    const user = userEvent.setup();
    const saved: HostFunction = { ...hasItem, name: "holds", returns: "int" };
    const calls = functionsPage(undefined, (batch) => {
      if (batch === 0) {
        throw new NetworkError(new TypeError("Failed to fetch"));
      }
      if (batch === 1) {
        // The function as the first save left it, and as another member
        // changed another field of it since.
        throw changedSince([giveItem, { ...saved, pure: false }]);
      }
      return {
        status: "applied",
        seq: 4,
        revisions: [{ id: testProject.id, rev: 3 }],
        not_reconnected: [],
        undo: [],
      };
    });
    await open();
    await user.click(button("Change has_item"));
    const form = within(await screen.findByRole("dialog"));
    const save = () =>
      user.click(form.getByRole("button", { name: "Save the function" }));
    await user.selectOptions(form.getByLabelText("Returns"), "int");
    await user.clear(form.getByLabelText("Name"));
    await user.type(form.getByLabelText("Name"), "holds");
    await save();
    await waitFor(() =>
      expect(form.getAllByRole("alert").map((a) => a.textContent)).toContain(
        "The server could not be reached. Check your connection, and try again.",
      ),
    );
    await user.selectOptions(form.getByLabelText("Returns"), "bool");
    await save();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(calls).map(([c]) => c)).toEqual([
      {
        type: "project.change_function",
        payload: { name: "has_item", function: saved },
        expected_rev: { [testProject.id]: 1 },
      },
      {
        type: "project.change_function",
        payload: { name: "has_item", function: { ...hasItem, name: "holds" } },
        expected_rev: { [testProject.id]: 1 },
      },
      {
        type: "project.change_function",
        payload: {
          name: "holds",
          function: { ...hasItem, name: "holds", pure: false },
        },
        expected_rev: { [testProject.id]: 2 },
      },
    ]);
  });

  it("says that the device keeps what is saved and deleted offline, which the server has yet to do", async () => {
    globalThis.indexedDB = new IDBFactory();
    const user = userEvent.setup();
    const calls = functionsPage();
    const setOnline = (online: boolean) => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
      act(() => {
        window.dispatchEvent(new Event(online ? "online" : "offline"));
      });
    };
    await open({ offline: { online: () => navigator.onLine } });
    setOnline(false);
    await user.click(button("Change has_item"));
    const form = within(await screen.findByRole("dialog"));
    await user.selectOptions(form.getByLabelText("Returns"), "int");
    await user.click(form.getByRole("button", { name: "Save the function" }));
    expect(
      await screen.findByText(
        "Function has_item is kept on this device, and saved once it reaches the server.",
      ),
    ).toBeDefined();
    await user.click(button("Delete give_item"));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Delete" }));
    expect(
      await screen.findByText(
        "The deletion of function give_item is kept on this device, and made once it reaches the server.",
      ),
    ).toBeDefined();
    expect(sent(calls)).toEqual([]);
    setOnline(true);
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
  });

  it.each([
    ["Change has_item", "dialog", "Save the function"],
    ["Delete has_item", "alertdialog", "Delete"],
  ])(
    "says that another member deleted the function meanwhile: %s",
    async (opens, role, confirms) => {
      const user = userEvent.setup();
      const calls = functionsPage(undefined, (batch) => {
        throw batch === 0
          ? changedSince([giveItem])
          : refused(422, {
              code: "validation_failed",
              details: {
                errors: [
                  {
                    location: "body.commands[0].payload.name",
                    message: "is not the name of a function of the project",
                  },
                ],
              },
            });
      });
      await open();
      await user.click(button(opens));
      const dialog = within(await screen.findByRole(role));
      if (role === "dialog") {
        await user.selectOptions(dialog.getByLabelText("Returns"), "int");
      }
      await user.click(dialog.getByRole("button", { name: confirms }));
      expect(
        await dialog.findByText(
          "The project no longer has the function has_item. Someone else deleted or renamed it.",
        ),
      ).toBeDefined();
      expect(sent(calls)).toHaveLength(2);
    },
  );

  it("shows what another session declares as it commits", async () => {
    const realtime = fakeRealtime();
    functionsPage(testProject);
    const list = await open({ realtime });
    expect(within(list).getByText("No game functions yet.")).toBeDefined();
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "project.add_function", payload: { function: hasItem } }],
        [{ id: testProject.id, rev: 2 }],
      ),
    );
    expect(
      await within(list).findByRole("heading", { name: "has_item(item)" }),
    ).toBeDefined();
  });
});
