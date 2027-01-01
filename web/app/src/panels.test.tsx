import {
  type Attribute,
  type Board,
  type Component,
  type ComponentType,
  type Folder,
  NetworkError,
  type ProjectBody,
  type Variable,
} from "@storycreep/shared/api";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { convertedTo, optionsOf, parseValue } from "./content/values";
import { renderApp, testSession } from "./test/app";
import "./test/editor";
import type { Command } from "./document/store";
import { fakeApi, refused, startPage, testProject } from "./test/fake";
import { type FakeRealtime, fakeRealtime } from "./test/realtime";

// The panels of a project's variables, components, and component types, as
// the router shows them, over a fake of the API's client: the lists and
// their filters, what each panel's form sends, the rename's preview, the
// guarded deletion, the usage lists, the conversion of an attribute's
// values, and the panel's sheet below 900 pixels (PRD NFR-TOUCH-06).

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const at = "2026-11-01T10:00:00Z";

function board(id: string, name: string, order = "V"): Board {
  return {
    id,
    project_id: testProject.id,
    name,
    slug: id,
    description: "",
    color: "none",
    order,
    rev: 1,
    created_at: at,
    updated_at: at,
  };
}

function folder(id: string, name: string, kind: Folder["kind"]): Folder {
  return {
    id,
    project_id: testProject.id,
    kind,
    name,
    order: "V",
    rev: 1,
    created_at: at,
    updated_at: at,
  };
}

function variable(
  id: string,
  key: string,
  more: Partial<Variable> = {},
): Variable {
  return {
    id,
    project_id: testProject.id,
    key,
    type: "bool",
    default: false,
    scope: "global",
    reset_on_enter: false,
    description: "",
    order: id,
    rev: 3,
    created_at: at,
    updated_at: at,
    ...more,
  };
}

function attribute(
  id: string,
  key: string,
  more: Partial<Attribute> = {},
): Attribute {
  return {
    id,
    component_type_id: "ct_character",
    key,
    name: key,
    type: "int",
    default: 0,
    runtime: true,
    order: id,
    rev: 2,
    created_at: at,
    updated_at: at,
    ...more,
  };
}

const character: ComponentType = {
  id: "ct_character",
  project_id: testProject.id,
  key: "character",
  name: "Character",
  icon: "person",
  attributes: [
    attribute("atr_trust", "trust", { order: "V" }),
    attribute("atr_mood", "mood", {
      type: "enum",
      options: ["calm", "angry"],
      default: "calm",
      runtime: false,
      order: "X",
    }),
  ],
  rev: 1,
  created_at: at,
  updated_at: at,
};

const item: ComponentType = {
  ...character,
  id: "ct_item",
  key: "item",
  name: "Item",
  icon: "item",
  attributes: [],
};

/** The empty description, one empty paragraph, as the editor's empty document is. */
const emptyDescription = { type: "doc", content: [{ type: "paragraph" }] };

/** A description of one paragraph of text. */
function paragraph(text: string): Component["description"] {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  } as unknown as Component["description"];
}

function component(
  id: string,
  name: string,
  key: string,
  type = character,
  more: Partial<Component> = {},
): Component {
  return {
    id,
    project_id: testProject.id,
    component_type_id: type.id,
    name,
    key,
    description: emptyDescription as unknown as Component["description"],
    attributes: Object.fromEntries(
      type.attributes.map((a) => [a.id, a.default]),
    ),
    order: id,
    rev: 4,
    created_at: at,
    updated_at: at,
    ...more,
  };
}

/** The component as the list of components answers it, without its description and values. */
function summary(entry: Component) {
  const { description: _, attributes: __, ...rest } = entry;
  return rest;
}

interface Content {
  project?: ProjectBody;
  boards?: Board[];
  folders?: Folder[];
  variables?: Variable[];
  types?: ComponentType[];
  components?: Component[];
}

/** Answers what the project's pages read of content, or undefined for another operation. */
function contentPages(
  operation: string,
  input: unknown,
  content: Content,
): unknown {
  const kind = (input as { query?: { kind?: string } } | undefined)?.query
    ?.kind;
  switch (operation) {
    case "getProject":
      return content.project ?? testProject;
    case "listFolders":
      return {
        items: (content.folders ?? []).filter((f) => f.kind === kind),
        next_cursor: null,
      };
    case "listBoards":
      return { items: content.boards ?? [], next_cursor: null };
    case "listVariables":
      return { items: content.variables ?? [], next_cursor: null };
    case "listComponentTypes":
      return { items: content.types ?? [], next_cursor: null };
    case "listComponents":
      return {
        items: (content.components ?? []).map(summary),
        next_cursor: null,
      };
    case "getComponent": {
      const id = (input as { path: { component_id: string } }).path
        .component_id;
      return content.components?.find((c) => c.id === id);
    }
  }
  return startPage(operation as Parameters<typeof startPage>[0]);
}

/** Answers with answer, or fails the test's request of an operation that it does not expect. */
function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/** Returns the answer to a batch that applied as seq, leaving revisions. */
function applied(seq: number, revisions: { id: string; rev: number }[] = []) {
  return { status: "applied", seq, revisions, not_reconnected: [], undo: [] };
}

type Sent = { type: string; payload: unknown; expected_rev?: unknown }[];

/**
 * Returns the server's refusal of a batch of one command of type for the
 * revision of state, which changed elsewhere since the page read it at
 * expected, with state as it is now.
 */
function conflict(
  type: string,
  state: { id: string; rev: number },
  expected: number,
) {
  return refused(409, {
    code: "revision_conflict",
    details: {
      conflicts: [
        {
          command: 0,
          command_id: "00000000-0000-7000-8000-000000000001",
          type,
          id: state.id,
          expected_rev: expected,
          exists: true,
          current_rev: state.rev,
        },
      ],
      states: { [state.id]: state },
    },
  });
}

/** Returns the revision of the entity of id that the first command of sent expects. */
function revOf(sent: Sent, id: string): number | undefined {
  return (sent[0].expected_rev as Record<string, number> | undefined)?.[id];
}

/** Returns the commands of the batches that calls, a fake of the client, sent. */
function batches(calls: ReturnType<typeof fakeApi>): Sent[] {
  return calls.mock.calls
    .filter(([operation]) => operation === "applyCommands")
    .map(([, input]) => (input as { body: { commands: Sent } }).body.commands);
}

/** Makes the window as wide as width, as matchMedia tells the page. */
function windowOf(width: number) {
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    // A media query list follows the window, as a browser's does.
    get matches() {
      return query === "(min-width: 900px)" && width >= 900;
    },
    media: query,
    addEventListener: (_: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      listeners.delete(listener),
  }));
  return {
    resize: (next: number) => {
      width = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

describe("typed values", () => {
  it("reads a value of each type as the server does, or none", () => {
    expect(parseValue("bool", "true")).toBe(true);
    expect(parseValue("bool", "yes")).toBeUndefined();
    expect(parseValue("int", " -12 ")).toBe(-12);
    expect(parseValue("int", "1.5")).toBeUndefined();
    expect(parseValue("int", "1e3")).toBeUndefined();
    expect(parseValue("int", "9007199254740991")).toBe(9007199254740991);
    expect(parseValue("int", "9007199254740992")).toBeUndefined();
    expect(parseValue("int", "")).toBeUndefined();
    expect(parseValue("float", "0.5")).toBe(0.5);
    expect(parseValue("float", ".5")).toBe(0.5);
    expect(parseValue("float", "1e3")).toBe(1000);
    expect(parseValue("float", "1e400")).toBeUndefined();
    expect(parseValue("float", "inf")).toBeUndefined();
    expect(parseValue("float", "0x10")).toBeUndefined();
    expect(parseValue("string", " a\tb ")).toBe(" a\tb ");
    expect(parseValue("enum", "calm", ["calm", "angry"])).toBe("calm");
    expect(parseValue("enum", "sad", ["calm", "angry"])).toBeUndefined();
  });

  it("keeps a value that the new type spells as its type changes, and gives it the zero value otherwise", () => {
    expect(convertedTo("float", 3)).toBe(3);
    expect(convertedTo("string", 3)).toBe("3");
    expect(convertedTo("int", "12")).toBe(12);
    expect(convertedTo("int", "twelve")).toBe(0);
    expect(convertedTo("bool", 1)).toBe(false);
    expect(convertedTo("enum", "angry", ["calm", "angry"])).toBe("angry");
    expect(convertedTo("enum", "sad", ["calm", "angry"])).toBe("calm");
  });

  it("reads an enum's options one to a line, without the white space around them and the blank lines", () => {
    expect(optionsOf(" calm \n\nangry\n  \n")).toEqual(["calm", "angry"]);
  });
});

describe("the variables", () => {
  const content: Content = {
    boards: [board("bd_harbour", "Harbour")],
    folders: [folder("fld_quests", "Quests", "variable")],
    variables: [
      variable("var_met", "met_elara", { description: "Elara spoke to us" }),
      variable("var_rep", "rep", { type: "int", default: 0 }),
      variable("var_tries", "tries", {
        type: "int",
        default: 3,
        scope: "board",
        board_id: "bd_harbour",
        folder_id: "fld_quests",
      }),
    ],
  };

  it("lists them in their folders, and narrows the list to those whose key or description holds the filter's text, and to a scope", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    const list = await screen.findByRole("list", { name: "All variables" });
    expect(
      within(list).getByRole("button", { name: /^met_elara/ }),
    ).toBeDefined();
    expect(
      within(list).getByRole("button", { name: "Quests", expanded: true }),
    ).toBeDefined();
    expect(within(list).getByRole("button", { name: /^tries/ })).toBeDefined();
    expect(screen.getByText("3 variables")).toBeDefined();
    await user.type(
      screen.getByLabelText("Filter by key or description"),
      "SPOKE",
    );
    await waitFor(() =>
      expect(screen.getByText("1 of 3 variables matches.")).toBeDefined(),
    );
    expect(
      within(screen.getByRole("list", { name: "All variables" })).getAllByRole(
        "button",
      ),
    ).toHaveLength(1);
    await user.clear(screen.getByLabelText("Filter by key or description"));
    await user.selectOptions(screen.getByLabelText("Scope"), "bd_harbour");
    const narrowed = screen.getByRole("list", { name: "All variables" });
    await waitFor(() =>
      expect(within(narrowed).getAllByRole("button")).toHaveLength(1),
    );
    // A variable that a filter finds says which folder it is in.
    expect(within(narrowed).getByText("In Quests")).toBeDefined();
  });

  it("lists every scope's variables once the board that the scope filter chose has gone, as the filter's choice shows", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await screen.findByRole("list", { name: "All variables" });
    await user.selectOptions(screen.getByLabelText("Scope"), "bd_harbour");
    expect(await screen.findByText("1 of 3 variables matches.")).toBeDefined();
    // Another session deletes the board, with its variable.
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.delete", payload: { id: "bd_harbour" } }],
        [{ id: "bd_harbour", rev: 2 }],
      ),
    );
    expect(await screen.findByText("2 variables")).toBeDefined();
    expect(screen.getByLabelText("Scope")).toHaveProperty("value", "");
  });

  // Verifies: FR-VAR-02/AC5
  it("says in plain words what becomes of a variable's value, next to its reset_on_enter, as the flag and the scope change", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_tries`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "tries" });
    const flag = within(panel).getByRole("checkbox", {
      name: "Reset to its default each time the story enters its board",
    });
    expect(flag).toHaveProperty("checked", false);
    const said = () =>
      document.getElementById(flag.getAttribute("aria-describedby") ?? "")
        ?.textContent;
    expect(said()).toBe(
      "Off: it keeps its value, and saved games keep it too. Each time the story comes back to Harbour, it finds the value as the story last left it.",
    );
    await user.click(flag);
    expect(said()).toBe(
      "On: it goes back to its default each time the story enters Harbour, so it holds only what happens on the current visit. Saved games keep its value until then.",
    );
    await user.click(within(panel).getByRole("radio", { name: "Global" }));
    expect(flag).toHaveProperty("disabled", true);
    expect(flag).toHaveProperty("checked", false);
    expect(said()).toBe(
      "A global variable keeps its value for the whole story, and saved games keep it too. Only a board's variable can be reset as its board is entered.",
    );
  });

  it("sends what of a variable changed in one batch, unsetting reset_on_enter before it becomes global", async () => {
    const user = userEvent.setup();
    const resetting: Content = {
      ...content,
      variables: [
        variable("var_tries", "tries", {
          type: "int",
          default: 3,
          scope: "board",
          board_id: "bd_harbour",
          reset_on_enter: true,
        }),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [{ id: "var_tries", rev: 4 }])
        : expected(contentPages(operation, input, resetting), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_tries`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "tries" });
    await user.click(within(panel).getByRole("radio", { name: "Global" }));
    await user.selectOptions(within(panel).getByLabelText("Type"), "float");
    const value = within(panel).getByLabelText("Default");
    expect(value).toHaveProperty("value", "3");
    await user.clear(value);
    await user.type(value, "2.5");
    await user.type(within(panel).getByLabelText("Description"), "Tries left");
    await user.selectOptions(
      within(panel).getByLabelText("Folder"),
      "fld_quests",
    );
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    await within(panel).findByText("Saved.");
    const expected_rev = { var_tries: 3 };
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.set_reset_on_enter",
          payload: { id: "var_tries", reset_on_enter: false },
          expected_rev,
        }),
        expect.objectContaining({
          type: "variable.set_scope",
          payload: { id: "var_tries", scope: "global" },
          expected_rev,
        }),
        expect.objectContaining({
          type: "variable.retype",
          payload: { id: "var_tries", type: "float", default: 2.5 },
          expected_rev,
        }),
        expect.objectContaining({
          type: "variable.describe",
          payload: { id: "var_tries", description: "Tries left" },
          expected_rev,
        }),
        expect.objectContaining({
          type: "variable.move",
          payload: { id: "var_tries", folder_id: "fld_quests" },
          expected_rev,
        }),
      ],
    ]);
  });

  it("keeps what the user changed once a save refused for a change made elsewhere is saved again, and what the user did not change as it was made elsewhere", async () => {
    const user = userEvent.setup();
    // The other session changed the default too, which the user did not,
    // and which saving again leaves as it made it.
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 5,
      description: "Standing with the guild",
      rev: 4,
    });
    const sent: Sent[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push((input as { body: { commands: Sent } }).body.commands);
        if (sent.length === 1) {
          throw conflict("variable.describe", theirs, 3);
        }
        return applied(testProject.seq + 1, [{ id: "var_rep", rev: 5 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.type(
      within(panel).getByLabelText("Description"),
      "Standing in town",
    );
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    expect(
      await within(panel).findByText(
        "Description: now “Standing with the guild”, yours “Standing in town”",
      ),
    ).toBeDefined();
    expect(within(panel).getByLabelText("Default")).toHaveProperty(
      "value",
      "5",
    );
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    await within(panel).findByText("Saved.");
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "variable.describe",
        payload: { id: "var_rep", description: "Standing in town" },
        expected_rev: { var_rep: 4 },
      }),
    ]);
  });

  /**
   * Opens the panel of the variable rep, int, whose batches answer gives the
   * answers of, by their index, each once the test calls next: what it
   * returns is thrown if it is an error, and else what the server answers.
   */
  async function slowPanel(
    answer: (index: number) => unknown,
    realtime?: FakeRealtime,
    read: () => Content = () => content,
  ) {
    const sent: Sent[] = [];
    let next = () => {};
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const index = sent.length;
        sent.push((input as { body: { commands: Sent } }).body.commands);
        return new Promise((resolve, reject) => {
          next = () => {
            const given = answer(index);
            if (given instanceof Error) {
              reject(given);
            } else {
              resolve(given);
            }
          };
        });
      }
      return expected(contentPages(operation, input, read()), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    const field = (name: string) =>
      within(panel).getByLabelText(name) as HTMLInputElement;
    const save = () =>
      within(panel).getByRole("button", { name: "Save the variable" });
    return {
      sent,
      panel,
      field,
      save,
      answerNext: () => act(async () => next()),
    };
  }

  const applies = (index: number) =>
    applied(testProject.seq + 1 + index, [{ id: "var_rep", rev: 4 + index }]);

  it("keeps what the user changes while a save is under way, unsaved, in the form as it is, and sends that alone with the next save", async () => {
    const user = userEvent.setup();
    const { sent, panel, field, save, answerNext } = await slowPanel(applies);
    const description = field("Description");
    await user.type(description, "Standing");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    // They type on, and change another field, before the server answers.
    await user.type(description, " in town");
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    await answerNext();
    await within(panel).findByText("Saved.");
    // The form is not shown anew, so the focus, and where the user is in the
    // text, stay.
    expect(field("Description")).toBe(description);
    expect(document.activeElement).toBe(field("Default"));
    expect(description.value).toBe("Standing in town");
    expect(field("Default").value).toBe("7");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(
      sent[1].map(({ type, payload, expected_rev }) => ({
        type,
        payload,
        expected_rev,
      })),
    ).toEqual([
      {
        type: "variable.set_default",
        payload: { id: "var_rep", default: 7 },
        expected_rev: { var_rep: 4 },
      },
      {
        type: "variable.describe",
        payload: { id: "var_rep", description: "Standing in town" },
        expected_rev: { var_rep: 4 },
      },
    ]);
    // Once nothing was changed since, the form is as the server has it, and
    // a save finds nothing to send.
    await answerNext();
    await waitFor(() => expect(save()).toHaveProperty("disabled", false));
    expect(field("Description").value).toBe("Standing in town");
    expect(field("Default").value).toBe("7");
    await user.click(save());
    expect(
      await within(panel).findByText(
        "Nothing has changed, so nothing was saved.",
      ),
    ).toBeDefined();
    expect(sent).toHaveLength(2);
  });

  it("keeps what the user changes while a save is under way that is refused for a change made elsewhere, with what the save was of", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 0,
      description: "Standing with the guild",
      rev: 4,
    });
    const { sent, panel, field, save, answerNext } = await slowPanel((index) =>
      index === 0
        ? conflict("variable.describe", theirs, 3)
        : applied(testProject.seq + 1, [{ id: "var_rep", rev: 5 }]),
    );
    await user.type(field("Description"), "Standing");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(field("Description"), " in town");
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    await answerNext();
    expect(
      await within(panel).findByText(
        "Description: now “Standing with the guild”, yours “Standing”",
      ),
    ).toBeDefined();
    expect(field("Description").value).toBe("Standing in town");
    expect(field("Default").value).toBe("7");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "variable.set_default",
        payload: { id: "var_rep", default: 7 },
        expected_rev: { var_rep: 4 },
      }),
      expect.objectContaining({
        type: "variable.describe",
        payload: { id: "var_rep", description: "Standing in town" },
        expected_rev: { var_rep: 4 },
      }),
    ]);
    await answerNext();
    await within(panel).findByText("Saved.");
  });

  it("leaves a change made elsewhere of a field that the user did not change as it was made, though a save met it while they typed on, and shows it once they are done", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 5,
      rev: 4,
    });
    const { sent, panel, field, save, answerNext } = await slowPanel((index) =>
      index === 0
        ? conflict("variable.describe", theirs, 3)
        : applied(testProject.seq + index, [{ id: "var_rep", rev: 4 + index }]),
    );
    const description = field("Description");
    await user.type(description, "Standing");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(description, " in");
    // The document sends the batch again, over the other session's default.
    await answerNext();
    await waitFor(() => expect(sent).toHaveLength(2));
    await answerNext();
    await within(panel).findByText("Saved.");
    // They type on where they are, in the form as it was.
    expect(field("Description")).toBe(description);
    await user.keyboard(" town");
    expect(description.value).toBe("Standing in town");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]).toEqual([
      expect.objectContaining({
        type: "variable.describe",
        payload: { id: "var_rep", description: "Standing in town" },
        expected_rev: { var_rep: 5 },
      }),
    ]);
    await answerNext();
    await waitFor(() => expect(field("Default").value).toBe("5"));
    expect(field("Description").value).toBe("Standing in town");
  });

  it("says that a field changed elsewhere while a save was under way, before a save of what the user changed of it since writes over it", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 5,
      rev: 4,
    });
    const { sent, panel, field, save, answerNext } = await slowPanel((index) =>
      index === 0
        ? conflict("variable.describe", theirs, 3)
        : applied(testProject.seq + index, [{ id: "var_rep", rev: 4 + index }]),
    );
    await user.type(field("Description"), "Standing");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    await answerNext();
    await waitFor(() => expect(sent).toHaveLength(2));
    await answerNext();
    await within(panel).findByText("Saved.");
    await user.click(save());
    expect(
      await within(panel).findByText("Default: now “5”, yours “7”"),
    ).toBeDefined();
    expect(within(panel).queryByText("Saved.")).toBeNull();
    expect(sent).toHaveLength(2);
    expect(field("Default").value).toBe("7");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]).toEqual([
      expect.objectContaining({
        type: "variable.set_default",
        payload: { id: "var_rep", default: 7 },
        expected_rev: { var_rep: 5 },
      }),
    ]);
    await answerNext();
    await within(panel).findByText("Saved.");
    expect(within(panel).queryByText(/^Default: now/)).toBeNull();
  });

  it("names a field that changed elsewhere after the save ended too, as it says that one changed while the save was under way, rather than pass over it", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 5,
      rev: 4,
    });
    // The variable as the server has it, whenever the page reads it again.
    let served = variable("var_rep", "rep", { type: "int", default: 0 });
    const { sent, panel, field, save, answerNext } = await slowPanel(
      (index) =>
        index === 0
          ? conflict("variable.set_reset_on_enter", theirs, 3)
          : applied(testProject.seq + index, [
              { id: "var_rep", rev: 4 + index },
            ]),
      realtime,
      () => ({ ...content, variables: [served] }),
    );
    await user.selectOptions(field("Folder"), "Quests");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    served = theirs;
    await answerNext();
    await waitFor(() => expect(sent).toHaveLength(2));
    await answerNext();
    await within(panel).findByText("Saved.");
    // Another session changes the description, which the user then does too.
    served = {
      ...theirs,
      folder_id: "fld_quests",
      description: "Theirs",
      rev: 6,
    };
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.describe",
            payload: { id: "var_rep", description: "Theirs" },
          },
        ],
        [{ id: "var_rep", rev: 6 }],
      ),
    );
    await user.type(field("Description"), "Mine");
    await user.click(save());
    await within(panel).findByText("Default: now “5”, yours “7”");
    expect(
      within(panel).getByText("Description: now “Theirs”, yours “Mine”"),
    ).toBeDefined();
    expect(sent).toHaveLength(2);
  });

  it("saves a field that the user gives the value that it had at first, once a save of it was refused as they changed another, and asks nothing of one that both gave one value", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 5,
      description: "A standing",
      rev: 4,
    });
    const { sent, panel, field, save, answerNext } = await slowPanel((index) =>
      index === 0
        ? conflict("variable.set_default", theirs, 3)
        : applied(testProject.seq + index, [{ id: "var_rep", rev: 4 + index }]),
    );
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(field("Description"), "A standing");
    await answerNext();
    await within(panel).findByText("Default: now “5”, yours “7”");
    await user.clear(field("Default"));
    await user.type(field("Default"), "0");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toContainEqual(
      expect.objectContaining({
        type: "variable.set_default",
        payload: { id: "var_rep", default: 0 },
        expected_rev: { var_rep: 4 },
      }),
    );
    expect(within(panel).queryByText(/^Description: now/)).toBeNull();
    await answerNext();
    await within(panel).findByText("Saved.");
    expect(field("Default").value).toBe("0");
  });

  it("leaves the fields that the user changed as they show them, as two saves are refused while they go on changing another", async () => {
    const user = userEvent.setup();
    const first = variable("var_rep", "rep", {
      type: "int",
      default: 0,
      description: "First",
    });
    let served = first;
    const theirs = (index: number) => ({
      ...first,
      default: 5 + index,
      rev: 4 + index,
    });
    const { sent, panel, field, save, answerNext } = await slowPanel(
      (index) => {
        if (index > 1) {
          return applied(testProject.seq + index, [{ id: "var_rep", rev: 6 }]);
        }
        served = theirs(index);
        return conflict("variable.set_default", served, 3 + index);
      },
      undefined,
      () => ({ ...content, variables: [served] }),
    );
    await user.selectOptions(field("Folder"), "Quests");
    await user.clear(field("Description"));
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await answerNext();
    await within(panel).findByText("Default: now “5”, yours “7”");
    // The form is shown anew, with what they changed as its defaults, and
    // they change the default again while the next save is under way.
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    await user.clear(field("Default"));
    await user.type(field("Default"), "8");
    await answerNext();
    await within(panel).findByText("Default: now “6”, yours “7”");
    const folder = field("Folder") as unknown as HTMLSelectElement;
    expect(folder.selectedOptions[0]?.textContent).toBe("Quests");
    expect(field("Description").value).toBe("");
    expect(field("Default").value).toBe("8");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2].map(({ payload }) => payload)).toEqual(
      expect.arrayContaining([
        { id: "var_rep", default: 8 },
        { id: "var_rep", description: "" },
        { id: "var_rep", folder_id: "fld_quests" },
      ]),
    );
    await answerNext();
    await within(panel).findByText("Saved.");
  });

  it("says that a field that the user saved changed elsewhere before the answer to the save came, as they change it again", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    let served = variable("var_rep", "rep", { type: "int", default: 0 });
    const { sent, panel, field, save, answerNext } = await slowPanel(
      () => applied(testProject.seq + 1, [{ id: "var_rep", rev: 4 }]),
      realtime,
      () => ({ ...content, variables: [served] }),
    );
    await user.type(field("Description"), "Mine");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(field("Description"), ", longer");
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    // The save's own operation, and then another session's, reach the page
    // before the answer does.
    const own = sent[0][0] as Sent[number] & { command_id: string };
    served = { ...served, description: "Theirs", default: 5, rev: 6 };
    act(() => {
      realtime.send(testProject.id, [own], [{ id: "var_rep", rev: 4 }]);
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.describe",
            payload: { id: "var_rep", description: "Theirs" },
          },
        ],
        [{ id: "var_rep", rev: 5 }],
      );
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.set_default",
            payload: { id: "var_rep", default: 5 },
          },
        ],
        [{ id: "var_rep", rev: 6 }],
      );
    });
    await answerNext();
    await within(panel).findByText("Saved.");
    await user.click(save());
    await within(panel).findByText("Default: now “5”, yours “7”");
    expect(
      within(panel).getByText(
        "Description: now “Theirs”, yours “Mine, longer”",
      ),
    ).toBeDefined();
    expect(sent).toHaveLength(1);
  });

  it("saves a field back to its first value after a refused save that gave it the value that another session did", async () => {
    const user = userEvent.setup();
    // Both made it a board's variable, of another board each.
    const boards = [board("bd_harbour", "Harbour"), board("bd_quay", "Quay")];
    const first = variable("var_rep", "rep", { type: "int", default: 0 });
    const theirs = {
      ...first,
      scope: "board" as const,
      board_id: "bd_quay",
      rev: 4,
    };
    let served: Variable = first;
    const { sent, panel, field, save, answerNext } = await slowPanel(
      (index) => {
        if (index > 0) {
          return applied(testProject.seq + index, [{ id: "var_rep", rev: 5 }]);
        }
        served = theirs;
        return conflict("variable.set_scope", theirs, 3);
      },
      undefined,
      () => ({ ...content, boards, variables: [served] }),
    );
    const scope = (name: string) => within(panel).getByRole("radio", { name });
    await user.click(scope("One board's: only that board reads it"));
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(field("Description"), "Standing");
    await answerNext();
    await within(panel).findByText("Board: now “Quay”, yours “Harbour”");
    await user.click(scope("Global"));
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].map(({ payload }) => payload)).toContainEqual({
      id: "var_rep",
      scope: "global",
    });
    await answerNext();
  });

  it("shows the default that a save saved as another type has it, as the user changes the type after they typed on during the save", async () => {
    const user = userEvent.setup();
    const { sent, panel, field, save, answerNext } = await slowPanel(applies);
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(field("Description"), "Standing");
    await answerNext();
    await within(panel).findByText("Saved.");
    await user.selectOptions(field("Type"), "float");
    expect(Number(field("Default").value)).toBe(7);
  });

  it("says, after a save refused for a change made elsewhere, that another field that the user changed meanwhile changed elsewhere too", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 5,
      description: "Standing with the guild",
      rev: 4,
    });
    const { sent, panel, field, save, answerNext } = await slowPanel((index) =>
      index === 0
        ? conflict("variable.describe", theirs, 3)
        : applied(testProject.seq + index, [{ id: "var_rep", rev: 4 + index }]),
    );
    await user.type(field("Description"), "Standing");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.clear(field("Default"));
    await user.type(field("Default"), "7");
    await answerNext();
    // The refusal names what that save changed alone.
    await within(panel).findByText(
      "Description: now “Standing with the guild”, yours “Standing”",
    );
    await user.click(save());
    await within(panel).findByText("Default: now “5”, yours “7”");
    expect(sent).toHaveLength(1);
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(
      sent[1].map(({ payload, expected_rev }) => ({ payload, expected_rev })),
    ).toEqual([
      {
        payload: { id: "var_rep", default: 7 },
        expected_rev: { var_rep: 4 },
      },
      {
        payload: { id: "var_rep", description: "Standing" },
        expected_rev: { var_rep: 4 },
      },
    ]);
    await answerNext();
    await within(panel).findByText("Saved.");
  });

  it("goes on as it is under a user who types on as a save of the folder applies, which changes the variable's place too, and says nothing of what they have not finished", async () => {
    const user = userEvent.setup();
    const { sent, panel, field, save, answerNext } = await slowPanel(applies);
    const description = field("Description");
    await user.selectOptions(field("Folder"), "Quests");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    // A default that is none yet, which no save was asked of.
    await user.clear(field("Default"));
    await user.type(description, "Standing in");
    await answerNext();
    await within(panel).findByText("Saved.");
    expect(document.activeElement).toBe(description);
    expect(field("Default").getAttribute("aria-invalid")).not.toBe("true");
    await user.keyboard(" town");
    expect(field("Description")).toBe(description);
    expect(description.value).toBe("Standing in town");
    expect(field("Default").value).toBe("");
    await user.type(field("Default"), "0");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "variable.describe",
        payload: { id: "var_rep", description: "Standing in town" },
        expected_rev: { var_rep: 4 },
      }),
    ]);
    await answerNext();
  });

  it("keeps the notice of a change made elsewhere once the form refuses a default itself, as it still saves over that change", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 5,
      description: "Standing with the guild",
      rev: 4,
    });
    const calls = fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw conflict("variable.describe", theirs, 3);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.type(
      within(panel).getByLabelText("Description"),
      "Standing in town",
    );
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    const notice =
      "Description: now “Standing with the guild”, yours “Standing in town”";
    expect(await within(panel).findByText(notice)).toBeDefined();
    const value = within(panel).getByLabelText("Default");
    await user.clear(value);
    await user.type(value, "3.5");
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    expect(
      await within(panel).findByText("Enter a whole number, such as 3 or -12."),
    ).toBeDefined();
    expect(within(panel).getByText(notice)).toBeDefined();
    expect(
      within(panel).getByRole("button", { name: "Use their version" }),
    ).toBeDefined();
    expect(batches(calls)).toHaveLength(1);
  });

  it.each([
    ["names the default that a change of the type writes", "default", 7],
    ["sends a change of the type again by itself", "description", 0],
  ])(
    "%s, though the form showed it and the user left it as it was, once another session changed the %s",
    async (_, field, theirDefault) => {
      const user = userEvent.setup();
      const theirs = variable("var_rep", "rep", {
        type: "int",
        default: theirDefault,
        description: field === "description" ? "Standing" : "",
        rev: 4,
      });
      const calls = fakeApi((operation, input) => {
        if (operation === "applyCommands") {
          const sent = (input as { body: { commands: Sent } }).body.commands;
          if (revOf(sent, "var_rep") === 4) {
            return applied(testProject.seq + 2, [{ id: "var_rep", rev: 5 }]);
          }
          throw conflict("variable.retype", theirs, 3);
        }
        return expected(contentPages(operation, input, content), operation);
      });
      renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
        session: testSession,
      });
      const panel = await screen.findByRole("region", { name: "rep" });
      await user.selectOptions(within(panel).getByLabelText("Type"), "float");
      const save = () =>
        user.click(
          within(panel).getByRole("button", { name: "Save the variable" }),
        );
      await save();
      if (field === "default") {
        expect(
          await within(panel).findByText("Default: now “7”, yours “0”"),
        ).toBeDefined();
        expect(batches(calls)).toHaveLength(1);
        await save();
      }
      await waitFor(() => expect(batches(calls)).toHaveLength(2));
      expect(batches(calls)[1]).toEqual([
        expect.objectContaining({
          type: "variable.retype",
          payload: { id: "var_rep", type: "float", default: 0 },
          expected_rev: { var_rep: 4 },
        }),
      ]);
    },
  );

  it("names a move's place in its folder, rather than its folder, once the variable was put elsewhere in its folder by another session", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 0,
      order: "zz",
      rev: 4,
    });
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw conflict("variable.move", theirs, 3);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.selectOptions(within(panel).getByLabelText("Folder"), "Quests");
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    expect(
      await within(panel).findByText(
        "Place in its folder: changed by someone else too",
      ),
    ).toBeDefined();
    expect(within(panel).queryByText(/^Folder:/)).toBeNull();
  });

  it("says a move's folder alone once another session moved the variable to another folder", async () => {
    const user = userEvent.setup();
    const filed: Content = {
      ...content,
      folders: [
        ...(content.folders ?? []),
        folder("fld_side", "Side quests", "variable"),
      ],
    };
    const theirs = variable("var_rep", "rep", {
      type: "int",
      default: 0,
      folder_id: "fld_side",
      order: "zz",
      rev: 4,
    });
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw conflict("variable.move", theirs, 3);
      }
      return expected(contentPages(operation, input, filed), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.selectOptions(within(panel).getByLabelText("Folder"), "Quests");
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    expect(
      await within(panel).findByText(
        "Folder: now “Side quests”, yours “Quests”",
      ),
    ).toBeDefined();
    expect(within(panel).getAllByText(/^Folder:/)).toHaveLength(1);
    expect(within(panel).queryByText(/^Place in its folder/)).toBeNull();
  });

  it("leaves a variable whose folder the list does not have in it, rather than move it to the top unasked", async () => {
    const user = userEvent.setup();
    const filed: Content = {
      ...content,
      variables: [
        variable("var_rep", "rep", {
          type: "int",
          default: 0,
          folder_id: "fld_unread",
        }),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [{ id: "var_rep", rev: 4 }])
        : expected(contentPages(operation, input, filed), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.type(within(panel).getByLabelText("Description"), "Standing");
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    await within(panel).findByText("Saved.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.describe",
          payload: { id: "var_rep", description: "Standing" },
        }),
      ],
    ]);
  });

  it("moves a variable whose folder the list does not have to the top once the user chooses the top", async () => {
    const user = userEvent.setup();
    const filed: Content = {
      ...content,
      variables: [
        variable("var_rep", "rep", {
          type: "int",
          default: 0,
          folder_id: "fld_unread",
        }),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [{ id: "var_rep", rev: 4 }])
        : expected(contentPages(operation, input, filed), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    const field = within(panel).getByLabelText("Folder");
    await user.selectOptions(field, "fld_quests");
    await user.selectOptions(field, "None, at the top");
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    await within(panel).findByText("Saved.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.move",
          payload: { id: "var_rep" },
        }),
      ],
    ]);
  });

  it("saves a string's default whose lines the user joined, though its field shows it on two", async () => {
    const user = userEvent.setup();
    const lined: Content = {
      ...content,
      variables: [
        variable("var_rep", "rep", { type: "string", default: "Low\ntide" }),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [{ id: "var_rep", rev: 4 }])
        : expected(contentPages(operation, input, lined), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    const value = within(panel).getByLabelText("Default");
    await user.clear(value);
    await user.type(value, "Lowtide");
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    await within(panel).findByText("Saved.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.set_default",
          payload: { id: "var_rep", default: "Lowtide" },
        }),
      ],
    ]);
  });

  it("refuses a default that is none of the variable's type before it sends anything", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    const value = within(panel).getByLabelText("Default");
    // The keyboard of text, whose digits have the minus.
    expect(value.getAttribute("inputmode")).toBeNull();
    await user.clear(value);
    await user.type(value, "3.5");
    await user.click(
      within(panel).getByRole("button", { name: "Save the variable" }),
    );
    expect(
      await within(panel).findByText("Enter a whole number, such as 3 or -12."),
    ).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(value));
    expect(value.getAttribute("aria-invalid")).toBe("true");
    expect(batches(calls)).toEqual([]);
  });

  it("previews what a rename rewrites, and renames once the preview of the key is read", async () => {
    const user = userEvent.setup();
    const site = {
      board_id: "bd_harbour",
      board_name: "Harbour",
      node_id: "nd_gate",
      node_title: "The gate",
      site: "connection_condition",
      connection_id: "cn_open",
      source: "rep >= 3",
      rewritten: "trust >= 3",
      in_trash: false,
      too_long: false,
      names: [],
    };
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "previewVariableRename": {
          const { rewrite } = (input as { query: { rewrite: string } }).query;
          return {
            items: rewrite === "renamed" ? [site] : [],
            next_cursor: null,
          };
        }
        case "applyCommands":
          return applied(testProject.seq + 1, [{ id: "var_rep", rev: 4 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    const key = within(dialog).getByLabelText("New key");
    await user.clear(key);
    await user.type(key, "trust");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    expect(await within(dialog).findByText("trust >= 3")).toBeDefined();
    expect(within(dialog).getByText("rep >= 3")).toBeDefined();
    expect(
      within(dialog).getByText(
        "The condition of a choice from The gate · Harbour",
      ),
    ).toBeDefined();
    expect(
      within(dialog).getByText("No other name needs a qualifier."),
    ).toBeDefined();
    expect(batches(calls)).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.rename",
          payload: { id: "var_rep", key: "trust" },
          expected_rev: { var_rep: 3 },
        }),
      ],
    ]);
  });

  it("reads a rename's preview again once its read failed, as the user asks for it again", async () => {
    const user = userEvent.setup();
    // No answer comes to the preview's reads, as while the browser has no
    // connection, until the test says so.
    let failing = true;
    fakeApi((operation, input) => {
      if (operation === "previewVariableRename") {
        if (failing) {
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
        return { items: [], next_cursor: null };
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    const key = within(dialog).getByLabelText("New key");
    await user.clear(key);
    await user.type(key, "trust");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    expect(
      await within(dialog).findByText(
        "The server could not be reached. Check your connection, and try again.",
      ),
    ).toBeDefined();
    failing = false;
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Rename" }),
      ).toHaveProperty("disabled", false),
    );
  });

  it("reads a rename's preview again once the server refused it for too many requests, as the user asks for it again", async () => {
    const user = userEvent.setup();
    let limited = true;
    fakeApi((operation, input) => {
      if (operation === "previewVariableRename") {
        if (limited) {
          throw refused(429, { code: "rate_limited" });
        }
        return { items: [], next_cursor: null };
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    const key = within(dialog).getByLabelText("New key");
    await user.clear(key);
    // With white space after it, which the rename leaves out.
    await user.type(key, "trust ");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    expect(
      await within(dialog).findByText(
        "Too many requests. Try again in a moment.",
      ),
    ).toBeDefined();
    limited = false;
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Rename" }),
      ).toHaveProperty("disabled", false),
    );
  });

  it("renames only once the preview has been read again, rather than as a read of the same key before had it", async () => {
    const user = userEvent.setup();
    let reads = 0;
    let answer: (() => void) | undefined;
    fakeApi((operation, input) => {
      if (operation === "previewVariableRename") {
        reads += 1;
        const page = { items: [], next_cursor: null };
        // The reads of the dialog opened again wait for the test.
        return reads <= 2
          ? page
          : new Promise((resolve) => {
              const before = answer;
              answer = () => {
                before?.();
                resolve(page);
              };
            });
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    const preview = async () => {
      await user.click(within(panel).getByRole("button", { name: "Rename…" }));
      const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
      const key = within(dialog).getByLabelText("New key");
      await user.clear(key);
      await user.type(key, "trust");
      await user.click(
        within(dialog).getByRole("button", { name: "Show what changes" }),
      );
      return dialog;
    };
    const first = await preview();
    await waitFor(() =>
      expect(
        within(first).getByRole("button", { name: "Rename" }),
      ).toHaveProperty("disabled", false),
    );
    await user.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const again = await preview();
    const rename = within(again).getByRole("button", { name: "Rename" });
    expect(rename).toHaveProperty("disabled", true);
    act(() => answer?.());
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
  });

  it("renames only once the preview has been read again, after the rename was refused for a change made elsewhere", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_rep", "reputation", { rev: 4 });
    let reads = 0;
    let sends = 0;
    let answer: (() => void) | undefined;
    const calls = fakeApi((operation, input) => {
      if (operation === "previewVariableRename") {
        reads += 1;
        const page = { items: [], next_cursor: null };
        // The reads after the refusal wait for the test.
        return reads <= 2
          ? page
          : new Promise((resolve) => {
              const earlier = answer;
              answer = () => {
                earlier?.();
                resolve(page);
              };
            });
      }
      if (operation === "applyCommands") {
        sends += 1;
        if (sends === 1) {
          throw conflict("variable.rename", theirs, 3);
        }
        return applied(testProject.seq + 1, [{ id: "var_rep", rev: 5 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    const key = within(dialog).getByLabelText("New key");
    await user.clear(key);
    await user.type(key, "trust");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.click(rename);
    await waitFor(() => expect(reads).toBe(4));
    expect(rename).toHaveProperty("disabled", true);
    act(() => answer?.());
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(batches(calls)[1]).toEqual([
      expect.objectContaining({
        type: "variable.rename",
        payload: { id: "var_rep", key: "trust" },
        expected_rev: { var_rep: 4 },
      }),
    ]);
  });

  it("renames nothing once the key was renamed elsewhere while the user left its field as it opened", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.rename",
            payload: { id: "var_rep", key: "reputation" },
          },
        ],
        [{ id: "var_rep", rev: 4 }],
      ),
    );
    await within(dialog).findByText("Rename reputation");
    expect(within(dialog).getByLabelText("New key")).toHaveProperty(
      "value",
      "rep",
    );
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      calls.mock.calls.filter(
        ([operation]) => operation === "previewVariableRename",
      ),
    ).toEqual([]);
    expect(batches(calls)).toEqual([]);
  });

  it("renames the key back to the one that the dialog opened with, once it was renamed elsewhere, as the user types it", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) => {
      if (operation === "previewVariableRename") {
        return { items: [], next_cursor: null };
      }
      if (operation === "applyCommands") {
        return applied(testProject.seq + 2, [{ id: "var_rep", rev: 5 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.rename",
            payload: { id: "var_rep", key: "reputation" },
          },
        ],
        [{ id: "var_rep", rev: 4 }],
      ),
    );
    await within(dialog).findByText("Rename reputation");
    const key = within(dialog).getByLabelText("New key");
    await user.clear(key);
    await user.type(key, "rep");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Expecting the revision that the dialog opened with, as each first
    // attempt of the dialog does (useExpected).
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.rename",
          payload: { id: "var_rep", key: "rep" },
          expected_rev: { var_rep: 3 },
        }),
      ],
    ]);
  });

  it("does not rename while a rewritten expression would be too long", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "previewVariableRename") {
        const { rewrite } = (input as { query: { rewrite: string } }).query;
        if (rewrite === "qualified") {
          return { items: [], next_cursor: null };
        }
        return {
          items: [
            {
              board_id: "bd_harbour",
              board_name: "Harbour",
              node_id: "nd_gate",
              node_title: "",
              site: "node_on_enter",
              source: "rep = 1",
              rewritten: "a_much_longer_key = 1",
              in_trash: true,
              too_long: true,
              names: [],
            },
          ],
          next_cursor: null,
        };
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const key = within(dialog).getByLabelText("New key");
    await user.clear(key);
    await user.type(key, "a_much_longer_key");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    expect(
      await within(dialog).findByText(
        "Renamed, this expression would be too long.",
      ),
    ).toBeDefined();
    expect(
      within(dialog).getByText(
        "The on-enter script of A node without a title · Harbour · in the trash",
      ),
    ).toBeDefined();
    expect(
      within(dialog).getByRole("button", { name: "Rename" }),
    ).toHaveProperty("disabled", true);
  });

  it("does not rename offline to a key whose preview the server refused before the connection went", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) => {
      if (operation === "previewVariableRename") {
        throw refused(409, { code: "key_taken" });
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    const key = within(dialog).getByLabelText("New key");
    await user.clear(key);
    await user.type(key, "trust");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    expect(
      await within(dialog).findByText(
        "Another variable of its scope has this key. Choose another, or another scope.",
      ),
    ).toBeDefined();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    try {
      const rename = within(dialog).getByRole("button", { name: "Rename" });
      expect(rename).toHaveProperty("disabled", true);
      // Which the dialog says still.
      expect(
        within(dialog).getByText(
          "Another variable of its scope has this key. Choose another, or another scope.",
        ),
      ).toBeDefined();
      await user.type(key, "{Enter}");
      expect(batches(calls)).toEqual([]);
    } finally {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
      act(() => {
        window.dispatchEvent(new Event("online"));
      });
    }
  });

  it("renames offline to a key whose preview the server refused for by whom it was asked, rather than for the key, which it may not refuse later", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "previewVariableRename") {
        throw refused(403, { code: "forbidden" });
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    const key = within(dialog).getByLabelText("New key");
    await user.clear(key);
    await user.type(key, "trust");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    expect(await within(dialog).findByText("forbidden")).toBeDefined();
    // Online, the preview is read again once the user asks.
    expect(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    ).toHaveProperty("disabled", false);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    try {
      expect(
        within(dialog).getByRole("button", { name: "Rename" }),
      ).toHaveProperty("disabled", false);
    } finally {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
      act(() => {
        window.dispatchEvent(new Event("online"));
      });
    }
  });

  it("lists what uses a variable when its deletion is refused, and deletes it anyway for a role that may publish", async () => {
    const user = userEvent.setup();
    const usage = {
      use: "read",
      site: "connection_condition",
      board_id: "bd_harbour",
      board_name: "Harbour",
      node_id: "nd_gate",
      node_title: "The gate",
      connection_id: "cn_open",
    };
    const calls = fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const [command] = (
          input as { body: { commands: { payload: { force?: boolean } }[] } }
        ).body.commands;
        if (command.payload.force !== true) {
          throw refused(409, {
            code: "variable_in_use",
            details: {
              usage_count: 101,
              counts: { read: 100, write: 1 },
              usages: [usage],
            },
          });
        }
        return applied(testProject.seq + 1);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(
      within(panel).getByRole("button", { name: "Delete the variable" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete rep?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(
      await within(dialog).findByText(
        "It is used 101 times in the project: read 100 times, and changed once. So it was not deleted.",
      ),
    ).toBeDefined();
    const listed = within(dialog).getByRole("list", { name: "What uses rep" });
    expect(listed.textContent).toBe(
      "Reads · The condition of a choice from The gate · Harbour",
    );
    expect(
      within(dialog).getByText(
        "Only the first 1 are listed. Where it is used lists them all.",
      ),
    ).toBeDefined();
    await user.click(
      within(dialog).getByRole("button", { name: "Delete it anyway" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.queryByRole("region", { name: "rep" })).toBeNull();
    expect(batches(calls).map((batch) => batch[0].payload)).toEqual([
      { id: "var_rep" },
      { id: "var_rep", force: true },
    ]);
  });

  it("closes the panel of a deleted variable in place of the address that named it, so that Back does not say it is not found", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1)
        : expected(contentPages(operation, input, content), operation),
    );
    const { router } = renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    const list = await screen.findByRole("list", { name: "All variables" });
    await user.click(within(list).getByRole("button", { name: /^rep/ }));
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(
      within(panel).getByRole("button", { name: "Delete the variable" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete rep?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(router.state.location.search).toEqual({});
    act(() => router.history.back());
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/projects/${testProject.id}/variables`,
      ),
    );
    expect(router.state.location.search).toEqual({});
    expect(
      screen.queryByText(
        "The variable that the address names is not in the project, or is in its trash.",
      ),
    ).toBeNull();
  });

  it("says that a variable deleted elsewhere is gone, once a deletion left open went with the browser's Back", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    const { router } = renderApp(
      `/projects/${testProject.id}/variables?variable=var_met`,
      { session: testSession, realtime },
    );
    await screen.findByRole("region", { name: "met_elara" });
    const list = screen.getByRole("list", { name: "All variables" });
    await user.click(within(list).getByRole("button", { name: /^rep/ }));
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(
      within(panel).getByRole("button", { name: "Delete the variable" }),
    );
    await screen.findByRole("alertdialog");
    act(() => router.history.back());
    await screen.findByRole("region", { name: "met_elara" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // Another session deletes the variable whose panel is open now.
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "variable.delete", payload: { id: "var_met" } }],
        [{ id: "var_met", rev: 4 }],
      ),
    );
    expect(
      await screen.findByText(
        "The variable that the address names is not in the project, or is in its trash.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("region", { name: "met_elara" })).toBeNull();
  });

  it("offers no deletion anyway to a role that may not publish", async () => {
    const user = userEvent.setup();
    const editor: ProjectBody = {
      ...testProject,
      role: "editor",
      publish_min_role: "admin",
    };
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw refused(409, {
          code: "variable_in_use",
          details: { usage_count: 1, counts: { write: 1 }, usages: [] },
        });
      }
      return expected(
        contentPages(operation, input, { ...content, project: editor }),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(
      within(panel).getByRole("button", { name: "Delete the variable" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(
      await within(dialog).findByText(
        "Only a role that may publish the project can delete it anyway. Change those parts first, or ask someone who may.",
      ),
    ).toBeDefined();
    expect(
      within(dialog).queryByRole("button", { name: "Delete it anyway" }),
    ).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeDefined();
  });

  it("lists where a variable is read and where it is written, once asked", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "listVariableUsages") {
        const { access } = (input as { query: { access: string } }).query;
        return {
          items:
            access === "read"
              ? [
                  {
                    site: "node_text",
                    board_id: "bd_harbour",
                    board_name: "Harbour",
                    node_id: "nd_gate",
                    node_title: "The gate",
                  },
                ]
              : [],
          next_cursor: null,
        };
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(
      within(panel).getByRole("button", { name: "Show where it is used" }),
    );
    const reads = await within(panel).findByRole("list", { name: "Read by" });
    expect(reads.textContent).toBe("The text of The gate · Harbour");
    // The site opens its node on the board's canvas (plan item 61).
    const site = within(reads).getByRole("link", {
      name: "The text of The gate",
    });
    expect(site).toHaveProperty(
      "pathname",
      `/app/projects/${testProject.id}/boards/bd_harbour`,
    );
    expect(site).toHaveProperty("search", "?node=nd_gate");
    expect(await within(panel).findByText("Nothing changes it.")).toBeDefined();
  });

  it("names the component whose description reads a variable, reading the components that the variables' page had not", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) => {
      if (operation === "listVariableUsages") {
        const { access } = (input as { query: { access: string } }).query;
        return {
          items:
            access === "read"
              ? [{ site: "component_description", component_id: "cmp_lamp" }]
              : [],
          next_cursor: null,
        };
      }
      return expected(
        contentPages(operation, input, {
          ...content,
          types: [item],
          components: [component("cmp_lamp", "Lamp", "lamp", item)],
        }),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    expect(
      calls.mock.calls.some(([operation]) => operation === "listComponents"),
    ).toBe(false);
    await user.click(
      within(panel).getByRole("button", { name: "Show where it is used" }),
    );
    const reads = await within(panel).findByRole("list", { name: "Read by" });
    await waitFor(() =>
      expect(reads.textContent).toBe(
        "The description of Lamp · Open the component",
      ),
    );
  });

  it("creates a variable in the folder that the folder's menu was opened for, and opens its panel", async () => {
    const user = userEvent.setup();
    // The variable as the server creates it, which the document reads
    // once its batch has applied, for the key of order that the server
    // picks.
    let created: Variable | undefined;
    const calls = fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const [command] = (
          input as {
            body: {
              commands: { payload: Partial<Variable> & { id: string } }[];
            };
          }
        ).body.commands;
        created = variable(command.payload.id, command.payload.key ?? "", {
          ...command.payload,
          rev: 1,
        });
        return applied(testProject.seq + 1, [{ id: created.id, rev: 1 }]);
      }
      if (operation === "getVariable") {
        return created;
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Quests" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "New variable here…" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "New variable" });
    // With white space after it, as a pasted key may have, which the
    // dialog leaves out.
    await user.type(within(dialog).getByLabelText("Key"), "door_open ");
    await user.click(within(dialog).getByRole("radio", { name: /^One board/ }));
    await user.click(
      within(dialog).getByRole("checkbox", { name: /^Reset to its default/ }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Create the variable" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "New variable" })).toBeNull(),
    );
    expect(
      await screen.findByRole("region", { name: "door_open" }),
    ).toBeDefined();
    // The focus is on the panel's heading, and stays there once the dialog
    // has gone, rather than going back to the folder's menu.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.activeElement?.textContent).toBe("door_open");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.create",
          payload: expect.objectContaining({
            key: "door_open",
            type: "bool",
            default: false,
            scope: "board",
            board_id: "bd_harbour",
            reset_on_enter: true,
            folder_id: "fld_quests",
          }),
        }),
      ],
    ]);
  });

  it("shows a variable as a viewer reads it, with what becomes of its value", async () => {
    fakeApi((operation, input) =>
      expected(
        contentPages(operation, input, {
          ...content,
          project: { ...testProject, role: "viewer" },
        }),
        operation,
      ),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_tries`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "tries" });
    expect(within(panel).queryByRole("textbox")).toBeNull();
    expect(
      within(panel).getByText(
        "Off: it keeps its value, and saved games keep it too. Each time the story comes back to Harbour, it finds the value as the story last left it.",
      ),
    ).toBeDefined();
    expect(within(panel).queryByRole("button", { name: "Rename…" })).toBeNull();
  });
});

describe("the variables' organisation", () => {
  const content: Content = {
    boards: [board("bd_harbour", "Harbour")],
    folders: [
      folder("fld_quests", "Quests", "variable"),
      { ...folder("fld_coins", "Coins", "variable"), order: "W" },
    ],
    variables: [
      variable("var_met", "met_elara", { description: "Elara spoke to us" }),
      variable("var_rep", "rep", { type: "int", default: 0 }),
      variable("var_tries", "tries", {
        type: "int",
        default: 3,
        scope: "board",
        board_id: "bd_harbour",
        folder_id: "fld_quests",
      }),
    ],
  };

  /** The answer of the usage counts: tries the most used, rep not at all. */
  const counted = {
    items: [
      { variable_id: "var_met", reads: 2, writes: 1 },
      { variable_id: "var_rep", reads: 0, writes: 0 },
      { variable_id: "var_tries", reads: 5, writes: 2 },
    ],
    next_cursor: null,
  };

  /** Answers the project's pages, and the usage counts with counts. */
  function pages(counts: () => unknown = () => counted) {
    return (operation: string, input: unknown) =>
      operation === "listVariableUsageCounts"
        ? counts()
        : expected(contentPages(operation, input, content), operation);
  }

  /** Returns the keys of the variables that the list shows, in its order, without its folders. */
  function listedKeys() {
    return within(screen.getByRole("list", { name: "All variables" }))
      .getAllByRole("button")
      .flatMap(
        (button) => button.querySelector(".font-mono")?.textContent ?? [],
      );
  }

  it("sorts the variables by how many sites use them, the most or the least first, flat, each with its counts and its folder, and reads the counts only then", async () => {
    const user = userEvent.setup();
    const calls = fakeApi(pages());
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await screen.findByRole("list", { name: "All variables" });
    expect(listedKeys()).toEqual(["tries", "met_elara", "rep"]);
    expect(
      calls.mock.calls.some(([op]) => op === "listVariableUsageCounts"),
    ).toBe(false);
    await user.selectOptions(screen.getByLabelText("Sort"), "most");
    await waitFor(() =>
      expect(listedKeys()).toEqual(["tries", "met_elara", "rep"]),
    );
    const list = screen.getByRole("list", { name: "All variables" });
    expect(
      within(list).getByText("Read 5 times, changed 2 times"),
    ).toBeDefined();
    expect(
      within(list).getByText("Read nowhere, changed nowhere"),
    ).toBeDefined();
    expect(within(list).getByText("In Quests")).toBeDefined();
    await user.selectOptions(screen.getByLabelText("Sort"), "least");
    await waitFor(() =>
      expect(listedKeys()).toEqual(["rep", "met_elara", "tries"]),
    );
    // The filter narrows the sorted list.
    await user.type(screen.getByLabelText("Filter by key or description"), "e");
    await waitFor(() =>
      expect(listedKeys()).toEqual(["rep", "met_elara", "tries"]),
    );
    await user.type(screen.getByLabelText("Filter by key or description"), "l");
    await waitFor(() => expect(listedKeys()).toEqual(["met_elara"]));
    await user.clear(screen.getByLabelText("Filter by key or description"));
    await user.selectOptions(screen.getByLabelText("Sort"), "tree");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "All variables" })).queryByText(
          "Read nowhere, changed nowhere",
        ),
      ).toBeNull(),
    );
  });

  it("follows the counts as an operation changes them, another session's or the page's own", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    let counts = counted;
    fakeApi(pages(() => counts));
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await screen.findByRole("list", { name: "All variables" });
    await user.selectOptions(screen.getByLabelText("Sort"), "most");
    await waitFor(() =>
      expect(listedKeys()).toEqual(["tries", "met_elara", "rep"]),
    );
    // Another session writes rep in nine places.
    counts = {
      ...counted,
      items: counted.items.map((c) =>
        c.variable_id === "var_rep" ? { ...c, reads: 4, writes: 5 } : c,
      ),
    };
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "node.update", payload: { id: "nd_somewhere" } }],
        [{ id: "nd_somewhere", rev: 2 }],
      ),
    );
    await waitFor(() =>
      expect(listedKeys()).toEqual(["rep", "tries", "met_elara"]),
    );
  });

  it("says that it counts, and shows the folders' order meanwhile", async () => {
    const user = userEvent.setup();
    fakeApi(pages(() => new Promise(() => {})));
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await screen.findByRole("list", { name: "All variables" });
    await user.selectOptions(screen.getByLabelText("Sort"), "most");
    expect(
      await screen.findByText("Counting where each variable is used…"),
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Quests", expanded: true }),
    ).toBeDefined();
    expect(listedKeys()).toEqual(["tries", "met_elara", "rep"]);
  });

  it("saves the descriptions that the user edited of the variables listed in one batch, each expecting the revision that its row showed, and gives the focus back to Organise once closed", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [
            { id: "var_met", rev: 4 },
            { id: "var_rep", rev: 4 },
          ])
        : pages()(operation, input),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    await screen.findByRole("region", { name: "rep" });
    await user.click(screen.getByRole("button", { name: "Organise" }));
    // Organising closes the panel.
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "rep" })).toBeNull(),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Organise variables" }),
      ),
    );
    const met = screen.getByLabelText("Description of met_elara");
    expect(met).toHaveProperty("value", "Elara spoke to us");
    await user.clear(met);
    await user.type(met, "  Whether Elara spoke to us  ");
    await user.type(
      screen.getByLabelText("Description of rep"),
      "Standing in town",
    );
    // A description typed back as it was is no change.
    const tries = screen.getByLabelText("Description of tries");
    await user.type(tries, "x");
    await user.clear(tries);
    expect(
      screen.getByRole("button", { name: "Discard the changes and close" }),
    ).toBeDefined();
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 2 variables" }),
    );
    expect(
      await screen.findByText("Saved the changes to 2 variables."),
    ).toBeDefined();
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.describe",
          payload: { id: "var_met", description: "Whether Elara spoke to us" },
          expected_rev: { var_met: 3 },
        }),
        expect.objectContaining({
          type: "variable.describe",
          payload: { id: "var_rep", description: "Standing in town" },
          expected_rev: { var_rep: 3 },
        }),
      ],
    ]);
    // Save, with nothing left to save, keeps the focus that the press gave it.
    const save = screen.getByRole("button", { name: "Save the changes" });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(save);
    expect(screen.getByLabelText("Description of rep")).toHaveProperty(
      "value",
      "Standing in town",
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Organise" }),
      ),
    );
    expect(screen.getByRole("list", { name: "All variables" })).toBeDefined();
  });

  it("moves the variables that the user ticked to a folder in one batch, which changes nothing but their folders, in the order of the tree", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [
            { id: "var_tries", rev: 4 },
            { id: "var_met", rev: 4 },
          ])
        : pages()(operation, input),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.click(screen.getByLabelText("met_elara"));
    await user.click(screen.getByLabelText("tries"));
    expect(screen.getByText("2 ticked")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Move 2 variables",
    });
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "fld_coins",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(screen.getByText("Moves to Coins, from the top")).toBeDefined();
    expect(screen.getByText("Moves to Coins, from Quests")).toBeDefined();
    // A row that the user reverts moves nowhere.
    await user.click(screen.getByLabelText("rep"));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const again = await screen.findByRole("dialog", {
      name: "Move 3 variables",
    });
    await user.selectOptions(
      within(again).getByLabelText("To the folder"),
      "fld_coins",
    );
    await user.click(within(again).getByRole("button", { name: "Move" }));
    await user.click(screen.getByRole("button", { name: "Revert rep" }));
    expect(screen.getByText("At the top")).toBeDefined();
    // Revert goes with the change, and the focus goes to the row's description.
    expect(screen.queryByRole("button", { name: "Revert rep" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByLabelText("Description of rep"),
    );
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 2 variables" }),
    );
    await screen.findByText("Saved the changes to 2 variables.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.move",
          payload: { id: "var_tries", folder_id: "fld_coins" },
          expected_rev: { var_tries: 3 },
        }),
        expect.objectContaining({
          type: "variable.move",
          payload: { id: "var_met", folder_id: "fld_coins" },
          expected_rev: { var_met: 3 },
        }),
      ],
    ]);
    // Clearing the ticks leaves the button with nothing to do, and the
    // focus on it.
    const clear = screen.getByRole("button", { name: "Clear the ticks" });
    await user.click(clear);
    expect(screen.getByText("None ticked")).toBeDefined();
    expect(clear.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(clear);
  });

  it("keeps the user's description once a save refused for a change made elsewhere is saved again, or drops it for theirs", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_met", "met_elara", {
      description: "Elara left",
      rev: 4,
    });
    const sent: Sent[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push((input as { body: { commands: Sent } }).body.commands);
        if (sent.length !== 2) {
          throw conflict("variable.describe", theirs, 3 + sent.length - 1);
        }
        return applied(testProject.seq + 1, [{ id: "var_met", rev: 5 }]);
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    const met = screen.getByLabelText("Description of met_elara");
    await user.clear(met);
    await user.type(met, "Elara stayed");
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    expect(
      await screen.findByText(
        "met_elara, Description: now “Elara left”, yours “Elara stayed”",
      ),
    ).toBeDefined();
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await screen.findByText("Saved the changes to 1 variable.");
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "variable.describe",
        payload: { id: "var_met", description: "Elara stayed" },
        expected_rev: { var_met: 4 },
      }),
    ]);
  });

  it("drops the user's description for theirs once a save was refused for a change made elsewhere", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_met", "met_elara", {
      description: "Elara left",
      rev: 4,
    });
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw conflict("variable.describe", theirs, 3);
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    const met = screen.getByLabelText("Description of met_elara");
    await user.clear(met);
    await user.type(met, "Elara stayed");
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Use their version" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Description of met_elara")).toHaveProperty(
        "value",
        "Elara left",
      ),
    );
    const save = screen.getByRole("button", { name: "Save the changes" });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    // The row, with nothing of the user's left, is a row unchanged, and the
    // focus goes from the button that went with the notice to Save.
    expect(
      screen.queryByRole("button", { name: "Revert met_elara" }),
    ).toBeNull();
    expect(document.activeElement).toBe(save);
  });

  it("says a move's place in its folder changed elsewhere, rather than show the keys of the order, once another session put the variable elsewhere in its folder", async () => {
    const user = userEvent.setup();
    const theirs = variable("var_met", "met_elara", {
      description: "Elara spoke to us",
      order: "zz",
      rev: 4,
    });
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw conflict("variable.move", theirs, 3);
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.click(screen.getByLabelText("met_elara"));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Move 1 variable",
    });
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "fld_coins",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    expect(
      await screen.findByText(
        "met_elara, Place in its folder: changed by someone else too",
      ),
    ).toBeDefined();
    expect(screen.queryByText(/zz/)).toBeNull();
  });

  it("shows the server's refusal of a move at its row's folder, rather than at its description", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw refused(422, {
          code: "validation_failed",
          details: {
            errors: [
              {
                location: "body.commands[0].payload.folder_id",
                message: "is a deleted folder",
              },
            ],
          },
        });
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.click(screen.getByLabelText("rep"));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Move 1 variable",
    });
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "fld_quests",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    expect(
      await screen.findByText(
        "The change to 1 listed variable was refused, as its row says.",
      ),
    ).toBeDefined();
    const box = screen.getByLabelText("rep");
    const described = box.getAttribute("aria-describedby");
    expect(
      described === null ? null : document.getElementById(described),
    ).toHaveProperty("textContent", "Is a deleted folder.");
    expect(
      screen.getByLabelText("Description of rep").getAttribute("aria-invalid"),
    ).toBeNull();
  });

  it("says that a variable that the user changed has been deleted elsewhere, and saves the changes to the others without it", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2, [{ id: "var_met", rev: 4 }])
        : pages()(operation, input),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of tries"), "Tries");
    await user.type(screen.getByLabelText("Description of met_elara"), "!");
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "variable.delete", payload: { id: "var_tries" } }],
        [{ id: "var_tries", rev: 4 }],
      ),
    );
    expect(
      await screen.findByText(
        "tries has been deleted, so its changes will not be saved.",
      ),
    ).toBeDefined();
    expect(screen.queryByLabelText("Description of tries")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await screen.findByText("Saved the changes to 1 variable.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.describe",
          payload: { id: "var_met", description: "Elara spoke to us!" },
        }),
      ],
    ]);
  });

  it("shows the server's refusal of a description at its row, until the user reverts the row", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw refused(422, {
          code: "validation_failed",
          details: {
            errors: [
              {
                location: "body.commands[1].payload.description",
                message: "is longer than 2000 characters",
              },
            ],
          },
        });
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of met_elara"), "!");
    await user.type(screen.getByLabelText("Description of rep"), "Too long");
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 2 variables" }),
    );
    const rep = screen.getByLabelText("Description of rep");
    await waitFor(() => expect(rep.getAttribute("aria-invalid")).toBe("true"));
    expect(
      screen
        .getByLabelText("Description of met_elara")
        .getAttribute("aria-invalid"),
    ).toBeNull();
    // The form says so beside its Save, as a row may be far down the list.
    expect(
      screen.getByText(
        "The change to 1 listed variable was refused, as its row says.",
      ),
    ).toBeDefined();
    // Reverted, the row holds no change that was refused, and says none.
    await user.click(screen.getByRole("button", { name: "Revert rep" }));
    expect(rep).toHaveProperty("value", "");
    expect(rep.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText(/listed variables? was refused/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    ).toBeDefined();
  });

  it("says which variable's change the server refused where the list does not show its row, as once the filter hides it", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw refused(422, {
          code: "validation_failed",
          details: {
            errors: [
              {
                location: "body.commands[0].payload.description",
                message: "is longer than 2000 characters",
              },
            ],
          },
        });
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of met_elara"), "!");
    await user.type(
      screen.getByLabelText("Filter by key or description"),
      "rep",
    );
    await waitFor(() =>
      expect(screen.queryByLabelText("Description of met_elara")).toBeNull(),
    );
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    expect(
      await screen.findByText(
        "The change to met_elara, which is not listed, was refused: Is longer than 2000 characters.",
      ),
    ).toBeDefined();
    expect(screen.queryByText(/listed variables? was refused/)).toBeNull();
  });

  it("keeps the filter's text in its field as Organise opens and closes, as the list stays filtered by it", async () => {
    const user = userEvent.setup();
    fakeApi(pages());
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await screen.findByRole("list", { name: "All variables" });
    await user.type(
      screen.getByLabelText("Filter by key or description"),
      "rep",
    );
    await waitFor(() => expect(listedKeys()).toEqual(["rep"]));
    await user.click(screen.getByRole("button", { name: "Organise" }));
    expect(
      screen.getByLabelText("Filter by key or description"),
    ).toHaveProperty("value", "rep");
    expect(screen.getByLabelText("Description of rep")).toBeDefined();
    expect(screen.queryByLabelText("Description of met_elara")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.getByLabelText("Filter by key or description"),
    ).toHaveProperty("value", "rep");
    expect(listedKeys()).toEqual(["rep"]);
  });

  it("keeps the folders that the user closed closed once Organise closes", async () => {
    const user = userEvent.setup();
    fakeApi(pages());
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", { name: "Quests", expanded: true }),
    );
    expect(listedKeys()).toEqual(["met_elara", "rep"]);
    await user.click(screen.getByRole("button", { name: "Organise" }));
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.getByRole("button", { name: "Quests", expanded: false }),
    ).toBeDefined();
    expect(listedKeys()).toEqual(["met_elara", "rep"]);
  });

  it("says that the server did not count the variables' usages, lists them in their folders, and keeps what the user was organising", async () => {
    const user = userEvent.setup();
    fakeApi(
      pages(() => {
        throw refused(429, { code: "rate_limited" });
      }),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of met_elara"), "!");
    await user.selectOptions(screen.getByLabelText("Sort"), "most");
    expect(
      await screen.findByText(
        "The server did not count where each variable is used, so they are listed in their folders for now.",
      ),
    ).toBeDefined();
    expect(screen.getByLabelText("Description of met_elara")).toHaveProperty(
      "value",
      "Elara spoke to us!",
    );
    expect(
      screen
        .getAllByRole("textbox", { name: /^Description of / })
        .map((field) => field.getAttribute("aria-label")),
    ).toEqual([
      "Description of tries",
      "Description of met_elara",
      "Description of rep",
    ]);
  });

  it("makes a row against the variable as a refusal for a change made elsewhere gives it, so that saving again moves it to the folder that the user chose, which another session took it out of", async () => {
    const user = userEvent.setup();
    // Another session moved tries to the top, and described it.
    const theirs = variable("var_tries", "tries", {
      type: "int",
      default: 3,
      scope: "board",
      board_id: "bd_harbour",
      description: "Tries left",
      rev: 4,
    });
    const sent: Sent[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push((input as { body: { commands: Sent } }).body.commands);
        if (sent.length === 1) {
          throw conflict("variable.describe", theirs, 3);
        }
        return applied(testProject.seq + 1, [{ id: "var_tries", rev: 5 }]);
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of tries"), "Tries");
    // tries is in Quests already, so the move is no change of it yet.
    await user.click(screen.getByLabelText("tries"));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Move 1 variable",
    });
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "fld_quests",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    expect(
      await screen.findByText(
        "tries, Description: now “Tries left”, yours “Tries”",
      ),
    ).toBeDefined();
    expect(sent[0]).toEqual([
      expect.objectContaining({ type: "variable.describe" }),
    ]);
    expect(screen.getByText("Moves to Quests, from the top")).toBeDefined();
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await screen.findByText("Saved the changes to 1 variable.");
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "variable.describe",
        payload: { id: "var_tries", description: "Tries" },
        expected_rev: { var_tries: 4 },
      }),
      expect.objectContaining({
        type: "variable.move",
        payload: { id: "var_tries", folder_id: "fld_quests" },
        expected_rev: { var_tries: 4 },
      }),
    ]);
  });

  it("shows the server's refusal of a save for changes made elsewhere of other fields than it changes, once the page's own tries of it ran out", async () => {
    const user = userEvent.setup();
    let refusals = 0;
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        refusals += 1;
        // Another session changes met_elara's default, which the save
        // does not change, each time the page sends it.
        const theirs = variable("var_met", "met_elara", {
          description: "Elara spoke to us",
          default: refusals % 2 === 1,
          rev: 3 + refusals,
        });
        throw refused(409, {
          code: "revision_conflict",
          message: "These variables changed meanwhile.",
          details: {
            conflicts: [
              {
                command: 0,
                command_id: "00000000-0000-7000-8000-000000000001",
                type: "variable.describe",
                id: "var_met",
                expected_rev: 2 + refusals,
                exists: true,
                current_rev: 3 + refusals,
              },
            ],
            states: { var_met: theirs },
          },
        });
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of met_elara"), "!");
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    expect(
      await screen.findByText("These variables changed meanwhile."),
    ).toBeDefined();
    expect(refusals).toBeGreaterThan(1);
    expect(
      screen.queryByRole("button", { name: "Use their version" }),
    ).toBeNull();
  });

  it("keeps the rows where they are while the user is in them, as the counts that they are sorted by change, and while they are in another window, and sorts them again once the user leaves them", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    let counts = counted;
    fakeApi(pages(() => counts));
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await screen.findByRole("list", { name: "All variables" });
    await user.selectOptions(screen.getByLabelText("Sort"), "most");
    await waitFor(() =>
      expect(listedKeys()).toEqual(["tries", "met_elara", "rep"]),
    );
    await user.click(screen.getByRole("button", { name: "Organise" }));
    const rowKeys = () =>
      screen
        .getAllByRole("textbox", { name: /^Description of / })
        .map((field) => field.getAttribute("aria-label"));
    const inOrder = [
      "Description of tries",
      "Description of met_elara",
      "Description of rep",
    ];
    expect(rowKeys()).toEqual(inOrder);
    const met = screen.getByLabelText("Description of met_elara");
    await user.type(met, "!");
    // Another session writes rep in nine places, which would put it first.
    counts = {
      ...counted,
      items: counted.items.map((c) =>
        c.variable_id === "var_rep" ? { ...c, reads: 4, writes: 5 } : c,
      ),
    };
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "node.update", payload: { id: "nd_somewhere" } }],
        [{ id: "nd_somewhere", rev: 2 }],
      ),
    );
    expect(
      await screen.findByText("Read 4 times, changed 5 times"),
    ).toBeDefined();
    expect(rowKeys()).toEqual(inOrder);
    expect(document.activeElement).toBe(met);
    // The user goes to another window, which blurs the field with no
    // related target, and leaves it the document's active element.
    fireEvent.blur(met);
    expect(document.activeElement).toBe(met);
    expect(rowKeys()).toEqual(inOrder);
    await user.type(met, "?");
    expect(met).toHaveProperty("value", "Elara spoke to us!?");
    // Once the user presses something else of the page, the rows take the
    // list's order.
    await user.click(screen.getByLabelText("Sort"));
    await waitFor(() =>
      expect(rowKeys()).toEqual([
        "Description of rep",
        "Description of tries",
        "Description of met_elara",
      ]),
    );
  });

  it("keeps the rows where they are once the user ticks one with a press that gives the box no focus, as Safari's, as the counts that they are sorted by change", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    let counts = counted;
    fakeApi(pages(() => counts));
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await screen.findByRole("list", { name: "All variables" });
    await user.selectOptions(screen.getByLabelText("Sort"), "most");
    await waitFor(() =>
      expect(listedKeys()).toEqual(["tries", "met_elara", "rep"]),
    );
    await user.click(screen.getByRole("button", { name: "Organise" }));
    const rowKeys = () =>
      screen
        .getAllByRole("textbox", { name: /^Description of / })
        .map((field) => field.getAttribute("aria-label"));
    const inOrder = [
      "Description of tries",
      "Description of met_elara",
      "Description of rep",
    ];
    // Safari ticks a box that is clicked, and gives it no focus.
    const box = screen.getByLabelText("met_elara");
    fireEvent.pointerDown(box);
    fireEvent.click(box);
    expect(box).toHaveProperty("checked", true);
    expect(document.activeElement).not.toBe(box);
    // Another session writes rep in nine places, which would put it first,
    // where the user is about to press the next box.
    counts = {
      ...counted,
      items: counted.items.map((c) =>
        c.variable_id === "var_rep" ? { ...c, reads: 4, writes: 5 } : c,
      ),
    };
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "node.update", payload: { id: "nd_somewhere" } }],
        [{ id: "nd_somewhere", rev: 2 }],
      ),
    );
    expect(
      await screen.findByText("Read 4 times, changed 5 times"),
    ).toBeDefined();
    expect(rowKeys()).toEqual(inOrder);
    await user.click(screen.getByRole("button", { name: "Tick all listed" }));
    await waitFor(() =>
      expect(rowKeys()).toEqual([
        "Description of rep",
        "Description of tries",
        "Description of met_elara",
      ]),
    );
  });

  it("reads the counts again at once as the first of a run of operations applies, and not again a second after, as a read of them reads every page of them", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi(pages());
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await screen.findByRole("list", { name: "All variables" });
    await user.selectOptions(screen.getByLabelText("Sort"), "most");
    await waitFor(() =>
      expect(listedKeys()).toEqual(["tries", "met_elara", "rep"]),
    );
    const reads = () =>
      calls.mock.calls.filter(([op]) => op === "listVariableUsageCounts")
        .length;
    const before = reads();
    act(() => {
      for (let rev = 2; rev <= 6; rev++) {
        realtime.send(
          testProject.id,
          [{ type: "node.update", payload: { id: "nd_somewhere" } }],
          [{ id: "nd_somewhere", rev }],
        );
      }
    });
    await waitFor(() => expect(reads()).toBe(before + 1));
    // The dependencies would be read again by now (derivedPause); the
    // counts wait five seconds (countsPause).
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(reads()).toBe(before + 1);
  });

  it("keeps what the user typed in a description that another session changed meanwhile, where they take it back to what the row showed first, rather than give them theirs under the caret", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const theirs = variable("var_met", "met_elara", {
      description: "Elara left",
      rev: 4,
    });
    const calls = fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw conflict("variable.describe", theirs, 3);
      }
      return pages()(operation, input);
    });
    const { router } = renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    const met = screen.getByLabelText("Description of met_elara");
    await user.type(met, "!");
    // Another session describes it, which the row, holding the user's
    // description, does not show.
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.describe",
            payload: { id: "var_met", description: "Elara left" },
          },
        ],
        [{ id: "var_met", rev: 4 }],
      ),
    );
    const doc = router.options.context.documents.get(testProject.id);
    await waitFor(() =>
      expect(doc.store.getState().view.variables.get("var_met")?.rev).toBe(4),
    );
    // The user takes their key back, on their way to another: the field
    // keeps what they typed, which is no change of what the row showed.
    await user.type(met, "{Backspace}");
    expect(met).toHaveProperty("value", "Elara spoke to us");
    expect(
      screen
        .getByRole("button", { name: "Save the changes" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    // What they type on is a change of what the row showed, which the save
    // is refused for, as another session changed it too.
    await user.type(met, "?");
    expect(met).toHaveProperty("value", "Elara spoke to us?");
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    expect(
      await screen.findByText(
        "met_elara, Description: now “Elara left”, yours “Elara spoke to us?”",
      ),
    ).toBeDefined();
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.describe",
          payload: { id: "var_met", description: "Elara spoke to us?" },
          expected_rev: { var_met: 3 },
        }),
      ],
    ]);
  });

  it("leaves another session's description as it made it once a save of a move is refused for a change made elsewhere, where the user typed theirs back as it was", async () => {
    const user = userEvent.setup();
    // Another session moved met_elara to Quests, and described it.
    const theirs = variable("var_met", "met_elara", {
      description: "Elara left",
      folder_id: "fld_quests",
      rev: 4,
    });
    const sent: Sent[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push((input as { body: { commands: Sent } }).body.commands);
        if (sent.length === 1) {
          throw conflict("variable.move", theirs, 3);
        }
        return applied(testProject.seq + 1, [{ id: "var_met", rev: 5 }]);
      }
      return pages()(operation, input);
    });
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    // A description typed back as it was, but for a space after it, which
    // the server keeps none of, and so no change.
    const met = screen.getByLabelText("Description of met_elara");
    await user.type(met, " ");
    await user.click(screen.getByLabelText("met_elara"));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Move 1 variable",
    });
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "fld_coins",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    expect(
      await screen.findByText("met_elara, Folder: now “Quests”, yours “Coins”"),
    ).toBeDefined();
    expect(sent[0]).toEqual([
      expect.objectContaining({ type: "variable.move" }),
    ]);
    // The row shows their description, which saving again leaves as it is.
    await waitFor(() =>
      expect(screen.getByLabelText("Description of met_elara")).toHaveProperty(
        "value",
        "Elara left",
      ),
    );
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await screen.findByText("Saved the changes to 1 variable.");
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "variable.move",
        payload: { id: "var_met", folder_id: "fld_coins" },
        expected_rev: { var_met: 4 },
      }),
    ]);
  });

  it("makes a row that the user typed back as it was a row unchanged, which shows the variable as the project has it", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi(pages());
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    const met = screen.getByLabelText("Description of met_elara");
    await user.type(met, "!");
    expect(
      screen.getByRole("button", { name: "Revert met_elara" }),
    ).toBeDefined();
    await user.type(met, "{Backspace}");
    expect(
      screen.queryByRole("button", { name: "Revert met_elara" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeDefined();
    // Another session describes it: the row shows theirs.
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.describe",
            payload: { id: "var_met", description: "Elara left" },
          },
        ],
        [{ id: "var_met", rev: 4 }],
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Description of met_elara")).toHaveProperty(
        "value",
        "Elara left",
      ),
    );
  });

  it("moves a variable back to the folder that another session moved it out of while its row held a description, as of the folder that the row shows", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2, [{ id: "var_met", rev: 5 }])
        : pages()(operation, input),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of met_elara"), "!");
    // Another session moves met_elara from the top to Quests.
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.move",
            payload: { id: "var_met", folder_id: "fld_quests", order: "zz" },
          },
        ],
        [{ id: "var_met", rev: 4 }],
      ),
    );
    const row = screen.getByLabelText("Description of met_elara").closest("li");
    await waitFor(() => expect(row?.textContent).toContain("In Quests"));
    await user.click(screen.getByLabelText("met_elara"));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Move 1 variable",
    });
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(screen.getByText("Moves to the top, from Quests")).toBeDefined();
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await screen.findByText("Saved the changes to 1 variable.");
    // Their move changed nothing that the description changes, so the row
    // is made against what it shows now.
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.describe",
          payload: { id: "var_met", description: "Elara spoke to us!" },
          expected_rev: { var_met: 4 },
        }),
        expect.objectContaining({
          type: "variable.move",
          payload: { id: "var_met" },
          expected_rev: { var_met: 4 },
        }),
      ],
    ]);
  });

  it("changes a description that another session changed while its row held a move against theirs, as its field shows it, so that the user may type the old one back", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2, [{ id: "var_met", rev: 5 }])
        : pages()(operation, input),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.click(screen.getByLabelText("met_elara"));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Move 1 variable",
    });
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "fld_coins",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    // Another session describes it.
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "variable.describe",
            payload: { id: "var_met", description: "Elara left" },
          },
        ],
        [{ id: "var_met", rev: 4 }],
      ),
    );
    const met = screen.getByLabelText("Description of met_elara");
    await waitFor(() => expect(met).toHaveProperty("value", "Elara left"));
    // The description as the row showed it before theirs is a change of
    // theirs, which the field keeps.
    await user.clear(met);
    await user.type(met, "Elara spoke to us");
    expect(met).toHaveProperty("value", "Elara spoke to us");
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await screen.findByText("Saved the changes to 1 variable.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "variable.describe",
          payload: { id: "var_met", description: "Elara spoke to us" },
          expected_rev: { var_met: 4 },
        }),
        expect.objectContaining({
          type: "variable.move",
          payload: { id: "var_met", folder_id: "fld_coins" },
          expected_rev: { var_met: 4 },
        }),
      ],
    ]);
  });

  it("keeps what the user organised once another session archives the project, saying that it cannot be saved, and gives the focus to the list's heading once closed", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi(pages());
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of met_elara"), "!");
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "project.archive", payload: {} }],
        [{ id: testProject.id, rev: 2 }],
      ),
    );
    expect(
      await screen.findByText(/^The project can no longer be changed/),
    ).toBeDefined();
    const met = screen.getByLabelText("Description of met_elara");
    expect(met).toHaveProperty("value", "Elara spoke to us!");
    expect(met).toHaveProperty("readOnly", true);
    expect(
      screen
        .getByRole("button", { name: "Save the changes to 1 variable" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    await user.click(
      screen.getByRole("button", { name: "Discard the changes and close" }),
    );
    // The button that opened the form went as the project became
    // read-only, so the focus goes to the list's heading.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "All variables" }),
      ),
    );
    expect(screen.queryByRole("button", { name: "Organise" })).toBeNull();
    expect(batches(calls)).toEqual([]);
  });

  it("stages no move once another session archives the project while the folder is chosen, and gives the focus to the page's content, as the Move button can no longer take it", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi(pages());
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.click(screen.getByLabelText("met_elara"));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Move 1 variable",
    });
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "project.archive", payload: {} }],
        [{ id: testProject.id, rev: 2 }],
      ),
    );
    expect(
      await screen.findByText(/^The project can no longer be changed/),
    ).toBeDefined();
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "fld_coins",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("Moves to Coins, from the top")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Revert met_elara" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeDefined();
    expect(document.activeElement).not.toBe(document.body);
    expect(batches(calls)).toEqual([]);
  });

  it("makes a description that the project holds with carriage returns, typed back as it was, no change of its row", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) =>
      expected(
        contentPages(operation, input, {
          variables: [
            variable("var_met", "met_elara", {
              description: "Elara spoke to us\r\nat the harbour",
            }),
          ],
        }),
        operation,
      ),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    const met = screen.getByLabelText("Description of met_elara");
    await user.type(met, "!");
    expect(
      screen.getByRole("button", { name: "Revert met_elara" }),
    ).toBeDefined();
    await user.type(met, "{Backspace}");
    expect(
      screen.queryByRole("button", { name: "Revert met_elara" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeDefined();
  });

  it("shows another project's variables anew as the page goes to them from one's, rather than what the user organised of the first", async () => {
    const user = userEvent.setup();
    const lighthouse = {
      ...testProject,
      id: "prj_lighthouse",
      name: "Lighthouse",
      slug: "lighthouse",
    };
    const lamp = { variables: [variable("var_lamp", "lamp")] };
    fakeApi((operation, input) => {
      const project = (input as { path?: { project_id?: string } } | undefined)
        ?.path?.project_id;
      if (project !== lighthouse.id) {
        return pages()(operation, input);
      }
      return operation === "getProject"
        ? lighthouse
        : expected(contentPages(operation, input, lamp), operation);
    });
    const { router } = renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await user.type(screen.getByLabelText("Description of met_elara"), "!");
    await user.selectOptions(screen.getByLabelText("Sort"), "least");
    await act(() =>
      router.navigate({
        to: "/projects/$projectId/variables",
        params: { projectId: lighthouse.id },
      }),
    );
    await screen.findByText("lamp");
    expect(screen.getByRole("list", { name: "All variables" })).toBeDefined();
    expect(
      screen.queryByRole("heading", { name: "Organise variables" }),
    ).toBeNull();
    expect(screen.queryByText(/has been deleted/)).toBeNull();
    expect(screen.getByLabelText("Sort")).toHaveProperty("value", "tree");
  });
});

describe("the panel", () => {
  const content: Content = {
    variables: [variable("var_met", "met_elara"), variable("var_rep", "rep")],
  };

  it("is docked beside the list from 900 pixels, and a modal sheet over the page below, the same element either way", async () => {
    const user = userEvent.setup();
    const window = windowOf(640);
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const sheet = await screen.findByRole("dialog", { name: "rep" });
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe("rep"),
    );
    // The rest of the page is inert while the sheet is open.
    const list = screen.getByRole("list", {
      hidden: true,
      name: "All variables",
    });
    expect(list.closest("[inert]")).not.toBeNull();
    const description = within(sheet).getByLabelText("Description");
    await user.type(description, "kept");
    // The tablet turns: the sheet is docked now, with what was typed.
    act(() => window.resize(1024));
    const region = screen.getByRole("region", { name: "rep" });
    expect(region).toBe(sheet);
    expect(within(region).getByLabelText("Description")).toHaveProperty(
      "value",
      "kept",
    );
    expect(list.closest("[inert]")).toBeNull();
    act(() => window.resize(640));
    // An Escape that ends what an input method was composing is its own,
    // which leaves the sheet open, with what was typed, as typing goes on:
    // as the event says, or as Safari tells of one, once the composition
    // has ended, by its keyCode alone, 229.
    fireEvent.keyDown(within(sheet).getByLabelText("Description"), {
      key: "Escape",
      isComposing: true,
    });
    fireEvent.keyDown(within(sheet).getByLabelText("Description"), {
      key: "Escape",
      code: "Escape",
      keyCode: 229,
    });
    await user.type(within(sheet).getByLabelText("Description"), "!");
    expect(screen.getByRole("dialog", { name: "rep" })).toBe(sheet);
    expect(within(sheet).getByLabelText("Description")).toHaveProperty(
      "value",
      "kept!",
    );
    // Escape closes the sheet, and the focus goes back to the variable's item.
    fireEvent.keyDown(within(sheet).getByLabelText("Description"), {
      key: "Escape",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "rep" })).toBeNull(),
    );
    expect(document.activeElement?.getAttribute("data-item-id")).toBe(
      "var_rep",
    );
    expect(list.closest("[inert]")).toBeNull();
  });

  it("leaves a dialog that the docked panel opened usable once the panel becomes a sheet", async () => {
    const user = userEvent.setup();
    const window = windowOf(1024);
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "rep" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename rep" });
    const key = within(dialog).getByLabelText<HTMLInputElement>("New key");
    await user.type(key, "_score");
    // The tablet turns with the dialog open: the focus stays in its field,
    // with what was typed not selected, so that the next key adds to it.
    act(() => window.resize(640));
    expect(dialog.closest("[inert]")).toBeNull();
    expect(document.activeElement).toBe(key);
    expect(key.value).toBe("rep_score");
    expect(key.selectionStart).toBe(key.value.length);
    const list = screen.getByRole("list", {
      hidden: true,
      name: "All variables",
    });
    expect(list.closest("[inert]")).not.toBeNull();
  });

  it("leaves what was typed in a dialog of the list as it was once the docked panel beside it closes as another session deletes its variable", async () => {
    const user = userEvent.setup();
    windowOf(1024);
    const realtime = fakeRealtime();
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/variables?variable=var_rep`, {
      session: testSession,
      realtime,
    });
    await screen.findByRole("region", { name: "rep" });
    await user.click(screen.getByRole("button", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    const name =
      within(dialog).getByLabelText<HTMLInputElement>("Name of the folder");
    await user.type(name, "Side");
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "variable.delete", payload: { id: "var_rep" } }],
        [{ id: "var_rep", rev: 4 }],
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { hidden: true, name: "rep" }),
      ).toBeNull(),
    );
    // The focus stays in the dialog's field, with what was typed not
    // selected, so that the next key adds to it.
    expect(document.activeElement).toBe(name);
    expect(name.selectionStart).toBe(name.value.length);
  });
});

describe("a new variable or attribute", () => {
  it("is of the board made elsewhere once the user chooses a board's scope, of a project that had no boards as its dialog opened", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2)
        : expected(contentPages(operation, input, {}), operation),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "New variable" }),
    );
    const create = await screen.findByRole("dialog", { name: "New variable" });
    await user.type(within(create).getByLabelText("Key"), "docked");
    const board = within(create).getByRole("radio", { name: /^One board/ });
    expect(board).toHaveProperty("disabled", true);
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "board.create",
            payload: {
              id: "bd_docks",
              name: "Docks",
              slug: "docks",
              order: "V",
            },
          },
        ],
        [{ id: "bd_docks", rev: 1 }],
      ),
    );
    await waitFor(() => expect(board).toHaveProperty("disabled", false));
    await user.click(board);
    expect(within(create).getByLabelText("Board")).toHaveProperty(
      "value",
      "bd_docks",
    );
    await user.click(
      within(create).getByRole("button", { name: "Create the variable" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0][0].payload).toEqual(
      expect.objectContaining({ scope: "board", board_id: "bd_docks" }),
    );
  });

  it("is of the board that is first now once the user chooses a board's scope, though the one that was first as its dialog opened went to the trash elsewhere", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const boards: Content = {
      boards: [board("bd_harbour", "Harbour", "M"), board("bd_docks", "Docks")],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2)
        : expected(contentPages(operation, input, boards), operation),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "New variable" }),
    );
    const create = await screen.findByRole("dialog", { name: "New variable" });
    await user.type(within(create).getByLabelText("Key"), "docked");
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.delete", payload: { id: "bd_harbour" } }],
        [{ id: "bd_harbour", rev: 2 }],
      ),
    );
    await user.click(within(create).getByRole("radio", { name: /^One board/ }));
    await waitFor(() =>
      expect(within(create).getByLabelText("Board")).toHaveProperty(
        "value",
        "bd_docks",
      ),
    );
    await user.click(
      within(create).getByRole("button", { name: "Create the variable" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0][0].payload).toEqual(
      expect.objectContaining({ scope: "board", board_id: "bd_docks" }),
    );
  });

  it("stays of the board that its dialog shows since the user chose a board's scope, though another session made one that comes first", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const boards: Content = { boards: [board("bd_docks", "Docks", "V")] };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2)
        : expected(contentPages(operation, input, boards), operation),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "New variable" }),
    );
    const create = await screen.findByRole("dialog", { name: "New variable" });
    await user.type(within(create).getByLabelText("Key"), "docked");
    await user.click(within(create).getByRole("radio", { name: /^One board/ }));
    const choice = within(create).getByLabelText("Board") as HTMLSelectElement;
    expect(choice.value).toBe("bd_docks");
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "board.create",
            payload: {
              id: "bd_first",
              name: "First",
              slug: "first",
              order: "B",
            },
          },
        ],
        [{ id: "bd_first", rev: 1 }],
      ),
    );
    await waitFor(() =>
      expect(
        within(choice).getByRole("option", { name: "First" }),
      ).toBeDefined(),
    );
    expect(choice.value).toBe("bd_docks");
    await user.click(
      within(create).getByRole("button", { name: "Create the variable" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0][0].payload).toEqual(
      expect.objectContaining({ scope: "board", board_id: "bd_docks" }),
    );
  });

  it("is of the board that is first now, once the user chooses a board's scope again after the one that its dialog showed went to the trash elsewhere", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const boards: Content = {
      boards: [
        board("bd_docks", "Docks", "V"),
        board("bd_harbour", "Harbour", "X"),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2)
        : expected(contentPages(operation, input, boards), operation),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "New variable" }),
    );
    const create = await screen.findByRole("dialog", { name: "New variable" });
    await user.type(within(create).getByLabelText("Key"), "docked");
    const [everywhere, ofOne] = within(create).getAllByRole("radio");
    await user.click(ofOne);
    expect(within(create).getByLabelText("Board")).toHaveProperty(
      "value",
      "bd_docks",
    );
    await user.click(everywhere);
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.delete", payload: { id: "bd_docks" } }],
        [{ id: "bd_docks", rev: 2 }],
      ),
    );
    // The dialog of a global variable shows nothing of the deletion, so the
    // scope is chosen again until the list is without the board.
    const choice = await waitFor(async () => {
      await user.click(everywhere);
      await user.click(ofOne);
      const list = within(create).getByLabelText("Board") as HTMLSelectElement;
      expect([...list.options].map((o) => o.textContent)).toEqual(["Harbour"]);
      return list;
    });
    expect(choice.value).toBe("bd_harbour");
    await user.click(
      within(create).getByRole("button", { name: "Create the variable" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0][0].payload).toEqual(
      expect.objectContaining({ scope: "board", board_id: "bd_harbour" }),
    );
  });

  it("stays of a board's scope that the user chose, once every board went to the trash elsewhere, rather than made global", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2)
        : expected(
            contentPages(operation, input, {
              boards: [board("bd_harbour", "Harbour")],
            }),
            operation,
          ),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "New variable" }),
    );
    const create = await screen.findByRole("dialog", { name: "New variable" });
    await user.type(within(create).getByLabelText("Key"), "docked");
    const scope = within(create).getByRole("radio", { name: /^One board/ });
    await user.click(scope);
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.delete", payload: { id: "bd_harbour" } }],
        [{ id: "bd_harbour", rev: 2 }],
      ),
    );
    const choice = within(create).getByLabelText("Board") as HTMLSelectElement;
    await waitFor(() =>
      expect(choice.selectedOptions[0]?.textContent).toBe("another board"),
    );
    expect(scope).toHaveProperty("checked", true);
    expect(scope).toHaveProperty("disabled", false);
    await user.click(
      within(create).getByRole("button", { name: "Create the variable" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0][0].payload).toEqual(
      expect.objectContaining({ scope: "board", board_id: "bd_harbour" }),
    );
  });

  it("starts a default of another type at that type's zero value", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) =>
      expected(
        contentPages(operation, input, { types: [character] }),
        operation,
      ),
    );
    renderApp(`/projects/${testProject.id}/variables`, {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", { name: "New variable" }),
    );
    const create = await screen.findByRole("dialog", { name: "New variable" });
    await user.selectOptions(within(create).getByLabelText("Type"), "string");
    expect(within(create).getByLabelText("Default")).toHaveProperty(
      "value",
      "",
    );
    await user.click(within(create).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("link", { name: "Component types" }));
    await user.click(await screen.findByRole("button", { name: /^Character/ }));
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Add an attribute…" }),
    );
    const add = await screen.findByRole("dialog", {
      name: "New attribute of Character",
    });
    await user.selectOptions(within(add).getByLabelText("Type"), "string");
    expect(within(add).getByLabelText("Default")).toHaveProperty("value", "");
  });
});

describe("the components", () => {
  const elara = component("cmp_elara", "Elara", "elara");
  const content: Content = {
    types: [character, item],
    folders: [folder("fld_cast", "Cast", "component")],
    components: [
      elara,
      component("cmp_lamp", "Lamp", "lamp", item, { folder_id: "fld_cast" }),
    ],
  };

  it("lists them, and narrows the list by name or key, without regard to case, and by type", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/components`, {
      session: testSession,
    });
    const list = await screen.findByRole("list", { name: "All components" });
    expect(within(list).getByRole("button", { name: /^Elara/ })).toBeDefined();
    await user.type(screen.getByLabelText("Filter by name or key"), "LAM");
    await waitFor(() =>
      expect(screen.getByText("1 of 2 components matches.")).toBeDefined(),
    );
    await user.clear(screen.getByLabelText("Filter by name or key"));
    await user.selectOptions(screen.getByLabelText("Type"), "ct_character");
    await waitFor(() =>
      expect(
        within(
          screen.getByRole("list", { name: "All components" }),
        ).getAllByRole("button"),
      ).toHaveLength(1),
    );
  });

  it("reads a component whole as its panel opens, and sends the values that changed", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [{ id: "cmp_elara", rev: 5 }])
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const trust = await within(panel).findByLabelText("trust");
    expect(
      calls.mock.calls.filter(([operation]) => operation === "getComponent"),
    ).toHaveLength(1);
    await user.clear(trust);
    await user.type(trust, "5");
    await user.selectOptions(within(panel).getByLabelText("mood"), "angry");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await within(panel).findByText("Saved.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "component.set_attribute",
          payload: { id: "cmp_elara", attribute_id: "atr_trust", value: 5 },
          expected_rev: { cmp_elara: 4 },
        }),
        expect.objectContaining({
          type: "component.set_attribute",
          payload: {
            id: "cmp_elara",
            attribute_id: "atr_mood",
            value: "angry",
          },
          expected_rev: { cmp_elara: 4 },
        }),
      ],
    ]);
  });

  it("keeps a description that the user changed once a save refused for a change made elsewhere is saved again", async () => {
    const user = userEvent.setup();
    const theirs = { ...elara, description: paragraph("A guard"), rev: 5 };
    const sent: Sent[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push((input as { body: { commands: Sent } }).body.commands);
        if (sent.length === 1) {
          throw conflict("component.describe", theirs, 4);
        }
        return applied(testProject.seq + 1, [{ id: "cmp_elara", rev: 6 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    await user.click(
      await within(panel).findByRole("textbox", { name: "Description" }),
    );
    await user.keyboard("A keeper of lamps");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await within(panel).findByText("Description: changed by someone else too");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await within(panel).findByText("Saved.");
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "component.describe",
        payload: {
          id: "cmp_elara",
          description: paragraph("A keeper of lamps"),
        },
        expected_rev: { cmp_elara: 5 },
      }),
    ]);
  });

  it("keeps what the user types in a description, a rich text, while the save of the component is under way, and sends it with the next save", async () => {
    const user = userEvent.setup();
    const sent: Sent[] = [];
    let answer = () => {};
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push((input as { body: { commands: Sent } }).body.commands);
        const rev = 4 + sent.length;
        // After operations of other sessions that have not reached the page,
        // which shows the component as it was until they have.
        return new Promise((resolve) => {
          answer = () =>
            resolve(applied(testProject.seq + rev, [{ id: "cmp_elara", rev }]));
        });
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const save = () =>
      within(panel).getByRole("button", { name: "Save the component" });
    const description = await within(panel).findByRole("textbox", {
      name: "Description",
    });
    await user.click(description);
    await user.keyboard("A keeper");
    // A click that leaves the focus where it is, as a browser's on a Mac
    // does, so that they type on where they were.
    fireEvent.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.keyboard(" of lamps");
    await act(async () => answer());
    await within(panel).findByText("Saved.");
    expect(within(panel).getByRole("textbox", { name: "Description" })).toBe(
      description,
    );
    expect(description.textContent).toBe("A keeper of lamps");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "component.describe",
        payload: {
          id: "cmp_elara",
          description: paragraph("A keeper of lamps"),
        },
        expected_rev: { cmp_elara: 5 },
      }),
    ]);
    await act(async () => answer());
  });

  it("saves a value again, without asking, once a save was refused for another value of the component changed elsewhere", async () => {
    const user = userEvent.setup();
    const theirs = {
      ...elara,
      attributes: { ...elara.attributes, atr_mood: "angry" },
      rev: 5,
    };
    const sent: Sent[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push((input as { body: { commands: Sent } }).body.commands);
        if (sent.length === 1) {
          throw conflict("component.set_attribute", theirs, 4);
        }
        return applied(testProject.seq + 1, [{ id: "cmp_elara", rev: 6 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const trust = await within(panel).findByLabelText("trust");
    await user.clear(trust);
    await user.type(trust, "5");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await within(panel).findByText("Saved.");
    expect(within(panel).queryByText(/changed by someone else too/)).toBeNull();
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "component.set_attribute",
        payload: { id: "cmp_elara", attribute_id: "atr_trust", value: 5 },
        expected_rev: { cmp_elara: 5 },
      }),
    ]);
  });

  it("saves a change of a component whose value is none of its attribute's options now, as once they changed elsewhere, leaving that value as it is", async () => {
    const user = userEvent.setup();
    const sleepy: Content = {
      ...content,
      components: [
        component("cmp_elara", "Elara", "elara", character, {
          attributes: { atr_trust: 0, atr_mood: "sleepy" },
        }),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [{ id: "cmp_elara", rev: 5 }])
        : expected(contentPages(operation, input, sleepy), operation),
    );
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    expect(await within(panel).findByLabelText("mood")).toHaveProperty(
      "value",
      "sleepy",
    );
    const name = within(panel).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Elara Vane");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await within(panel).findByText("Saved.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "component.rename",
          payload: { id: "cmp_elara", name: "Elara Vane" },
        }),
      ],
    ]);
  });

  it("keeps the option that the user chose of an attribute, and the folder, once another session removed them, and sends them as chosen, rather than what the lists then start with", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 3, [{ id: "cmp_elara", rev: 6 }])
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const mood = (await within(panel).findByLabelText(
      "mood",
    )) as HTMLSelectElement;
    const folder = () =>
      within(panel).getByLabelText("Folder") as HTMLSelectElement;
    await user.selectOptions(mood, "angry");
    await user.selectOptions(folder(), "fld_cast");
    act(() => {
      realtime.send(
        testProject.id,
        [
          {
            type: "attribute.set_options",
            payload: { id: "atr_mood", options: ["calm", "merry"] },
          },
        ],
        [{ id: "atr_mood", rev: 3 }],
      );
      realtime.send(
        testProject.id,
        [{ type: "folder.delete", payload: { id: "fld_cast" } }],
        [{ id: "fld_cast", rev: 2 }],
      );
    });
    await waitFor(() =>
      expect(within(mood).getByRole("option", { name: "merry" })).toBeDefined(),
    );
    expect(mood.value).toBe("angry");
    expect(folder().value).toBe("fld_cast");
    expect(folder().selectedOptions[0]?.textContent).toBe(
      "A folder that was deleted",
    );
    // The form refuses the option itself, rather than save another.
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    expect(batches(calls)).toEqual([]);
    expect(mood.getAttribute("aria-invalid")).toBe("true");
    await user.selectOptions(mood, "merry");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      expect.objectContaining({
        type: "component.set_attribute",
        payload: { id: "cmp_elara", attribute_id: "atr_mood", value: "merry" },
      }),
      expect.objectContaining({
        type: "component.move",
        payload: { id: "cmp_elara", folder_id: "fld_cast" },
      }),
    ]);
  });

  it("gives the focus back to the field that had it once a save ends, though an attribute before it was deleted elsewhere meanwhile", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2, [{ id: "cmp_elara", rev: 5 }])
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const mood = await within(panel).findByLabelText("mood");
    await user.selectOptions(mood, "angry");
    expect(document.activeElement).toBe(mood);
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "attribute.delete", payload: { id: "atr_trust" } }],
        [{ id: "atr_trust", rev: 3 }],
      ),
    );
    await waitFor(() =>
      expect(within(panel).queryByLabelText("trust")).toBeNull(),
    );
    fireEvent.submit(mood.closest("form") as HTMLFormElement);
    await within(panel).findByText("Saved.");
    await waitFor(() =>
      expect(document.activeElement).toBe(within(panel).getByLabelText("mood")),
    );
  });

  it("shows what changes elsewhere once the field that the user was in went with its attribute, deleted elsewhere", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    await user.click(await within(panel).findByLabelText("trust"));
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "attribute.delete", payload: { id: "atr_trust" } }],
        [{ id: "atr_trust", rev: 3 }],
      ),
    );
    await waitFor(() =>
      expect(within(panel).queryByLabelText("trust")).toBeNull(),
    );
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "component.rename",
            payload: { id: "cmp_elara", name: "Elara Vane" },
          },
        ],
        [{ id: "cmp_elara", rev: 5 }],
      ),
    );
    await waitFor(() =>
      expect(within(panel).getByLabelText("Name")).toHaveProperty(
        "value",
        "Elara Vane",
      ),
    );
  });

  it("says that the folder that the user chose was deleted, in the field and in the notice, once a save was refused for another session's move of the component, rather than show the top, and saves the top once the user chooses it", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const filed: Content = {
      ...content,
      folders: [
        ...(content.folders ?? []),
        folder("fld_extras", "Extras", "component"),
      ],
    };
    const theirs = { ...elara, folder_id: "fld_extras", order: "zz", rev: 5 };
    const sent: Sent[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push((input as { body: { commands: Sent } }).body.commands);
        if (sent.length === 1) {
          throw conflict("component.move", theirs, 4);
        }
        return applied(testProject.seq + 2, [{ id: "cmp_elara", rev: 6 }]);
      }
      return expected(contentPages(operation, input, filed), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const folderField = () =>
      within(panel).getByLabelText("Folder") as HTMLSelectElement;
    await within(panel).findByLabelText("Folder");
    await user.selectOptions(folderField(), "fld_cast");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await within(panel).findByText("Folder: now “Extras”, yours “Cast”");
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "folder.delete", payload: { id: "fld_cast" } }],
        [{ id: "fld_cast", rev: 2 }],
      ),
    );
    await within(panel).findByText(
      "Folder: now “Extras”, yours “A folder that was deleted”",
    );
    expect(folderField().selectedOptions[0]?.textContent).toBe(
      "A folder that was deleted",
    );
    await user.selectOptions(folderField(), "None, at the top");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual([
      expect.objectContaining({
        type: "component.move",
        payload: { id: "cmp_elara" },
        expected_rev: { cmp_elara: 5 },
      }),
    ]);
  });

  it("saves a string whose lines the user joined, and leaves one that an import kept with other line breaks than its field shows as it is", async () => {
    const user = userEvent.setup();
    const noted: ComponentType = {
      ...character,
      attributes: [
        attribute("atr_motto", "motto", { type: "string", default: "" }),
        attribute("atr_oath", "oath", { type: "string", default: "" }),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [{ id: "cmp_elara", rev: 5 }])
        : expected(
            contentPages(operation, input, {
              types: [noted],
              components: [
                {
                  ...elara,
                  attributes: {
                    atr_motto: "Keep\nwatch",
                    atr_oath: "By\r\nlamp",
                  },
                },
              ],
            }),
            operation,
          ),
    );
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const motto = await within(panel).findByLabelText("motto");
    await user.clear(motto);
    await user.type(motto, "Keepwatch");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await within(panel).findByText("Saved.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "component.set_attribute",
          payload: {
            id: "cmp_elara",
            attribute_id: "atr_motto",
            value: "Keepwatch",
          },
        }),
      ],
    ]);
  });

  it("sends nothing of an attribute that another session added, and gave other options and another default, while the user was in the form, as they save the name alone", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 3, [{ id: "cmp_elara", rev: 6 }])
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const name = await within(panel).findByLabelText("Name");
    await user.type(name, " Vane");
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "attribute.create",
            payload: {
              id: "atr_gait",
              component_type_id: "ct_character",
              name: "gait",
              key: "gait",
              type: "enum",
              options: ["slow", "fast"],
              default: "slow",
              order: "Z",
            },
          },
        ],
        [
          { id: "atr_gait", rev: 1 },
          { id: "cmp_elara", rev: 5 },
        ],
      ),
    );
    const gait = (await within(panel).findByLabelText(
      "gait",
    )) as HTMLSelectElement;
    expect(gait.value).toBe("slow");
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "attribute.set_options",
            payload: {
              id: "atr_gait",
              options: ["steady", "fast"],
              default: "fast",
            },
          },
        ],
        [{ id: "atr_gait", rev: 2 }],
      ),
    );
    await waitFor(() =>
      expect(within(gait).queryByRole("option", { name: "slow" })).toBeNull(),
    );
    expect(gait.value).toBe("fast");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      expect.objectContaining({
        type: "component.rename",
        payload: { id: "cmp_elara", name: "Elara Vane" },
      }),
    ]);
  });

  it("saves a change of a component whose value is no bool, as once its attribute became one elsewhere, leaving that value as it is", async () => {
    const user = userEvent.setup();
    const flagged: ComponentType = {
      ...character,
      attributes: [
        attribute("atr_trust", "trust", { type: "bool", default: false }),
      ],
    };
    const held: Content = {
      ...content,
      types: [flagged, item],
      components: [
        component("cmp_elara", "Elara", "elara", flagged, {
          attributes: { atr_trust: 3 },
        }),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1, [{ id: "cmp_elara", rev: 5 }])
        : expected(contentPages(operation, input, held), operation),
    );
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    expect(await within(panel).findByLabelText("trust")).toHaveProperty(
      "value",
      "3",
    );
    const name = within(panel).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Elara Vane");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    await within(panel).findByText("Saved.");
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "component.rename",
          payload: { id: "cmp_elara", name: "Elara Vane" },
        }),
      ],
    ]);
  });

  it("offers to read a component again once it kept changing while it was read", async () => {
    const user = userEvent.setup();
    // The component's own read answers it at a revision older than the
    // list's, as though another session changed it meanwhile, until the
    // user tries again.
    let reads = 0;
    fakeApi((operation, input) => {
      if (operation === "getComponent") {
        reads++;
        return reads <= 3 ? { ...elara, rev: 3 } : elara;
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    await within(panel).findByText(
      "The component kept changing while it was read.",
    );
    await user.click(within(panel).getByRole("button", { name: "Try again" }));
    expect(await within(panel).findByLabelText("trust")).toBeDefined();
  });

  it("creates a component of the type that the user chose, though another session deleted the type meanwhile, which the server then refuses, as the choice says, rather than of the first that is left", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw refused(422, {
          code: "validation_failed",
          details: {
            errors: [
              {
                location: "body.commands[0].payload.component_type_id",
                message:
                  "is a component type in the project's trash, which only restoring it changes",
              },
            ],
          },
        });
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/components`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "New component" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Lantern");
    const type = within(dialog).getByLabelText("Type") as HTMLSelectElement;
    await user.selectOptions(type, "ct_item");
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "component_type.delete", payload: { id: "ct_item" } }],
        [{ id: "ct_item", rev: 2 }],
      ),
    );
    await waitFor(() =>
      expect(within(type).queryByRole("option", { name: "Item" })).toBeNull(),
    );
    expect(type.selectedOptions[0]?.textContent).toBe(
      "A type that was deleted",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Create the component" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toMatchObject([
      {
        type: "component.create",
        payload: { name: "Lantern", component_type_id: "ct_item" },
      },
    ]);
    await waitFor(() => expect(type.getAttribute("aria-invalid")).toBe("true"));
    expect(
      within(dialog).getByText(
        "Is a component type in the project's trash, which only restoring it changes.",
      ),
    ).toBeDefined();
    expect(document.activeElement).toBe(type);
  });

  it.each([
    {
      how: "made one that comes first",
      filtered: false,
      command: {
        type: "component_type.create",
        payload: { id: "ct_airship", name: "Airship", key: "airship" },
      },
      rev: 1,
      shown: ["Airship", "Character", "Item"],
      chosen: { id: "ct_character", name: "Character" },
    },
    {
      how: "deleted it, the filter's",
      filtered: true,
      command: { type: "component_type.delete", payload: { id: "ct_item" } },
      rev: 2,
      shown: ["A type that was deleted", "Character"],
      chosen: { id: "ct_item", name: "A type that was deleted" },
    },
  ])(
    "creates a component of the type that the dialog opened with, which the user left as it was, though another session $how",
    async ({ filtered, command, rev, shown, chosen }) => {
      const user = userEvent.setup();
      const realtime = fakeRealtime();
      const calls = fakeApi((operation, input) => {
        if (operation === "applyCommands") {
          throw refused(422, { code: "validation_failed" });
        }
        return expected(contentPages(operation, input, content), operation);
      });
      renderApp(`/projects/${testProject.id}/components`, {
        session: testSession,
        realtime,
      });
      await screen.findByRole("list", { name: "All components" });
      if (filtered) {
        await user.selectOptions(screen.getByLabelText("Type"), "ct_item");
      }
      await user.click(screen.getByRole("button", { name: "New component" }));
      const dialog = await screen.findByRole("dialog");
      const type = within(dialog).getByLabelText("Type") as HTMLSelectElement;
      expect(type.value).toBe(chosen.id);
      await user.type(within(dialog).getByLabelText("Name"), "Lantern");
      act(() =>
        realtime.send(
          testProject.id,
          [command],
          [{ id: command.payload.id, rev }],
        ),
      );
      await waitFor(() =>
        expect([...type.options].map((o) => o.textContent)).toEqual(shown),
      );
      expect(type.selectedOptions[0]?.textContent).toBe(chosen.name);
      await user.click(
        within(dialog).getByRole("button", { name: "Create the component" }),
      );
      await waitFor(() => expect(batches(calls)).toHaveLength(1));
      expect(batches(calls)[0]).toMatchObject([
        {
          type: "component.create",
          payload: { name: "Lantern", component_type_id: chosen.id },
        },
      ]);
    },
  );

  it("offers no component's creation in a folder while the project has no types", async () => {
    const user = userEvent.setup();
    const untyped: Content = {
      folders: [folder("fld_cast", "Cast", "component")],
    };
    fakeApi((operation, input) =>
      expected(contentPages(operation, input, untyped), operation),
    );
    renderApp(`/projects/${testProject.id}/components`, {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Cast" }),
    );
    expect(
      (
        await screen.findByRole("menuitem", { name: "New component here…" })
      ).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("shows the server's refusal of a value at the field of its attribute", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw refused(422, {
          code: "validation_failed",
          details: {
            errors: [
              {
                location: "body.commands[0].payload.value",
                message: "is too large",
              },
            ],
          },
        });
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    const trust = await within(panel).findByLabelText("trust");
    await user.clear(trust);
    await user.type(trust, "7");
    await user.click(
      within(panel).getByRole("button", { name: "Save the component" }),
    );
    expect(await within(panel).findByText("Is too large.")).toBeDefined();
    expect(
      within(panel).getByLabelText("trust").getAttribute("aria-invalid"),
    ).toBe("true");
  });

  it("sets the image that it uploaded once the panel has gone meanwhile", async () => {
    const user = userEvent.setup();
    let uploaded: ((asset: { id: string }) => void) | undefined;
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "uploadAsset":
          return new Promise((resolve) => {
            uploaded = resolve;
          });
        case "applyCommands":
          return applied(testProject.seq + 1, [{ id: "cmp_elara", rev: 5 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    await user.upload(
      within(panel).getByLabelText("Upload an image"),
      new File(["png"], "elara.png", { type: "image/png" }),
    );
    await waitFor(() => expect(uploaded).toBeDefined());
    await user.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Elara" })).toBeNull(),
    );
    act(() => uploaded?.({ id: "ast_elara" }));
    await waitFor(() =>
      expect(batches(calls)).toEqual([
        [
          expect.objectContaining({
            type: "component.set_image",
            payload: { id: "cmp_elara", image_asset_id: "ast_elara" },
            expected_rev: { cmp_elara: 4 },
          }),
        ],
      ]),
    );
  });

  it("says what became of the image's last change alone", async () => {
    const user = userEvent.setup();
    const framed: Content = {
      ...content,
      components: [{ ...elara, image_asset_id: "ast_old" }],
    };
    fakeApi((operation, input) => {
      switch (operation) {
        case "uploadAsset":
          throw new NetworkError(new TypeError("Failed to fetch"));
        case "applyCommands":
          return applied(testProject.seq + 1, [{ id: "cmp_elara", rev: 5 }]);
      }
      return expected(contentPages(operation, input, framed), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    await user.upload(
      within(panel).getByLabelText("Replace the image"),
      new File(["png"], "elara.png", { type: "image/png" }),
    );
    const failure =
      "The server could not be reached. Check your connection, and try again.";
    expect(await within(panel).findByText(failure)).toBeDefined();
    await user.click(
      within(panel).getByRole("button", { name: "Remove the image" }),
    );
    await waitFor(() => expect(within(panel).queryByRole("img")).toBeNull());
    await waitFor(() => expect(within(panel).queryByText(failure)).toBeNull());
  });

  it("lists what uses a component when its deletion is refused, by use", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        throw refused(409, {
          code: "component_in_use",
          details: {
            usage_count: 3,
            counts: { speaker: 1, mention: 1, read: 1 },
            usages: [
              {
                use: "speaker",
                site: "node_speaker",
                board_id: "bd_harbour",
                board_name: "Harbour",
                node_id: "nd_hello",
                node_title: "Hello",
              },
              {
                use: "read",
                site: "component_description",
                component_id: "cmp_lamp",
                attribute_id: "atr_trust",
              },
              {
                use: "mention",
                site: "quest_description",
                quest_id: "qst_debt",
              },
            ],
          },
        });
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/components?component=cmp_elara`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Elara" });
    await user.click(
      within(panel).getByRole("button", { name: "Delete the component" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(
      await within(dialog).findByText(
        "It is used 3 times in the project: as a speaker once, in mentions once, reading its attributes once, and changing them nowhere. So it was not deleted.",
      ),
    ).toBeDefined();
    const listed = within(dialog).getByRole("list", {
      name: "What uses Elara",
    });
    expect(
      within(listed)
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual([
      "Speaker · The speaker of Hello · Harbour",
      "Reads · The description of Lamp · Open the component",
      "Mentions · The description of a quest",
    ]);
  });
});

describe("the component types", () => {
  const content: Content = { types: [character] };

  it("lists the components whose values would not convert before an attribute's type changes", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "listUnconvertibleValues":
          return {
            items: [
              {
                component_id: "cmp_elara",
                key: "elara",
                name: "Elara",
                deleted_at: at,
              },
            ],
            next_cursor: null,
          };
        case "applyCommands":
          return applied(testProject.seq + 1);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of mood" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Change the type…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Change the type of mood",
    });
    await user.selectOptions(within(dialog).getByLabelText("New type"), "bool");
    expect(
      await within(dialog).findByText("Elara (elara), in the trash"),
    ).toBeDefined();
    const asked = calls.mock.calls.find(
      ([operation]) => operation === "listUnconvertibleValues",
    )?.[1] as { query: { type: string } };
    expect(asked.query.type).toBe("bool");
    await user.click(
      within(dialog).getByRole("radio", {
        name: "Give every value the new default",
      }),
    );
    expect(
      within(dialog).queryByText("Elara (elara), in the trash"),
    ).toBeNull();
    await user.click(
      within(dialog).getByRole("button", { name: "Change the type" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "attribute.retype",
          payload: {
            id: "atr_mood",
            type: "bool",
            conversion: "reset",
            default: false,
          },
          expected_rev: { atr_mood: 2 },
        }),
      ],
    ]);
  });

  it("lists what would not convert to an enum's options once the user has typed them, rather than at every key", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) =>
      operation === "listUnconvertibleValues"
        ? { items: [], next_cursor: null }
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of trust" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Change the type…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Change the type of trust",
    });
    await user.selectOptions(within(dialog).getByLabelText("New type"), "enum");
    await user.type(
      within(dialog).getByLabelText("Options"),
      "Alpha{Enter}Beta",
    );
    expect(
      await within(dialog).findByText("Every value converts to the new type."),
    ).toBeDefined();
    const asked = calls.mock.calls
      .filter(([operation]) => operation === "listUnconvertibleValues")
      .map(
        ([, input]) =>
          (input as { query: { type: string; options?: string } }).query,
      )
      .filter((query) => query.type === "enum");
    expect(asked).toEqual([
      expect.objectContaining({ options: "Alpha\nBeta" }),
    ]);
  });

  it("changes the type only once it has listed what would not convert to the options that it sends", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "listUnconvertibleValues":
          return { items: [], next_cursor: null };
        case "applyCommands":
          return applied(testProject.seq + 1);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of trust" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Change the type…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Change the type of trust",
    });
    await user.selectOptions(within(dialog).getByLabelText("New type"), "enum");
    await user.type(
      within(dialog).getByLabelText("Options"),
      "Alpha{Enter}Beta",
    );
    // At once, before the typing has paused: the dialog lists what would
    // not convert to these options first.
    await user.click(
      within(dialog).getByRole("button", { name: "Change the type" }),
    );
    expect(batches(calls)).toEqual([]);
    expect(
      await within(dialog).findByText("Every value converts to the new type."),
    ).toBeDefined();
    await user.click(
      within(dialog).getByRole("button", { name: "Change the type" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0][0].payload).toEqual(
      expect.objectContaining({
        type: "enum",
        conversion: "convert",
        options: ["Alpha", "Beta"],
      }),
    );
    const listed = calls.mock.calls
      .filter(([operation]) => operation === "listUnconvertibleValues")
      .map(([, input]) => (input as { query: { options?: string } }).query);
    expect(listed).toContainEqual(
      expect.objectContaining({ options: "Alpha\nBeta" }),
    );
  });

  it("saves an attribute of the type that its dialog opened with, though the type changed elsewhere meanwhile", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2)
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of trust" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit trust" });
    // Another session makes the int a string, with a default of its own.
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "attribute.retype",
            payload: {
              id: "atr_trust",
              type: "string",
              conversion: "reset",
              default: "none",
            },
          },
        ],
        [{ id: "atr_trust", rev: 3 }],
      ),
    );
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Faith");
    await user.click(
      within(dialog).getByRole("button", { name: "Save the attribute" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    // The rename alone, rather than the old default, as a string, over the
    // other session's.
    expect(batches(calls)[0]).toEqual([
      expect.objectContaining({
        type: "attribute.rename",
        payload: { id: "atr_trust", name: "Faith" },
      }),
    ]);
  });

  it("is refused once for the default that another session gave the attribute meanwhile, though it writes the one that it had, and then shows theirs, which it sends", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "listUnconvertibleValues":
          return { items: [], next_cursor: null };
        case "applyCommands": {
          const sent = (input as { body: { commands: Sent } }).body.commands;
          if (revOf(sent, "atr_trust") === 3) {
            return applied(testProject.seq + 2, [{ id: "atr_trust", rev: 4 }]);
          }
          throw conflict(
            "attribute.retype",
            attribute("atr_trust", "trust", {
              order: "V",
              default: 7,
              rev: 3,
            }),
            2,
          );
        }
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of trust" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Change the type…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Change the type of trust",
    });
    await user.selectOptions(
      within(dialog).getByLabelText("New type"),
      "float",
    );
    const retype = within(dialog).getByRole("button", {
      name: "Change the type",
    });
    await user.click(retype);
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    expect(batches(calls)).toHaveLength(1);
    expect(batches(calls)[0]?.[0]?.payload).toMatchObject({ default: 0 });
    expect(within(dialog).getByLabelText("Default")).toHaveProperty(
      "value",
      "7",
    );
    await waitFor(() => expect(retype).toHaveProperty("disabled", false));
    await user.click(retype);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(batches(calls).at(-1)?.[0]).toMatchObject({
      payload: { id: "atr_trust", type: "float", default: 7 },
      expected_rev: { atr_trust: 3 },
    });
  });

  it("sends the type that its choice shows once the attribute became the one that the user chose, elsewhere", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "listUnconvertibleValues":
          return { items: [], next_cursor: null };
        case "applyCommands":
          return applied(testProject.seq + 2);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
      realtime,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of trust" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Change the type…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Change the type of trust",
    });
    const choice = within(dialog).getByLabelText("New type");
    expect(choice).toHaveProperty("value", "bool");
    // Another session makes the int a bool, which is no choice now.
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "attribute.retype",
            payload: {
              id: "atr_trust",
              type: "bool",
              conversion: "reset",
              default: false,
            },
          },
        ],
        [{ id: "atr_trust", rev: 3 }],
      ),
    );
    await waitFor(() => expect(choice).toHaveProperty("value", "int"));
    const value = within(dialog).getByLabelText("Default");
    await user.clear(value);
    await user.type(value, "4");
    await user.click(
      within(dialog).getByRole("button", { name: "Change the type" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0][0].payload).toEqual(
      expect.objectContaining({ id: "atr_trust", type: "int", default: 4 }),
    );
  });

  it("sends an attribute's key without the white space around it, as its creation does", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1)
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of trust" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit trust" });
    const key = within(dialog).getByLabelText("Key");
    await user.clear(key);
    await user.type(key, "faith ");
    await user.click(
      within(dialog).getByRole("button", { name: "Save the attribute" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      expect.objectContaining({
        type: "attribute.set_key",
        payload: { id: "atr_trust", key: "faith" },
      }),
    ]);
  });

  it("saves the default of a string's attribute whose lines the user joined", async () => {
    const user = userEvent.setup();
    const noted: ComponentType = {
      ...character,
      attributes: [
        attribute("atr_motto", "motto", {
          type: "string",
          default: "Keep\nwatch",
        }),
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1)
        : expected(
            contentPages(operation, input, { types: [noted] }),
            operation,
          ),
    );
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of motto" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit motto" });
    const value = within(dialog).getByLabelText("Default");
    await user.clear(value);
    await user.type(value, "Keepwatch");
    await user.click(
      within(dialog).getByRole("button", { name: "Save the attribute" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      expect.objectContaining({
        type: "attribute.set_default",
        payload: { id: "atr_motto", default: "Keepwatch" },
      }),
    ]);
  });

  it("moves an attribute up, between the keys of those that it goes between", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1)
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of mood" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    const [[move]] = batches(calls);
    expect(move.type).toBe("attribute.move");
    const { order } = move.payload as { order: string };
    // Before trust, whose key is V.
    expect(order < "V").toBe(true);
  });

  it("moves an attribute up past two before it that share a key", async () => {
    const user = userEvent.setup();
    const shared: Content = {
      ...content,
      types: [
        {
          ...character,
          attributes: [
            attribute("atr_a", "a", { order: "V" }),
            attribute("atr_b", "b", { order: "X" }),
            attribute("atr_c", "c", { order: "X" }),
            attribute("atr_d", "d", { order: "Z" }),
          ],
        },
      ],
    };
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1)
        : expected(contentPages(operation, input, shared), operation),
    );
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Actions of d" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    const [[move]] = batches(calls);
    const { order } = move.payload as { order: string };
    // After a, and before c, whose key b shares.
    expect(order > "V" && order < "X").toBe(true);
  });

  it("deletes a type expecting the revision that it has as its confirmation opens", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 2)
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
      realtime,
    });
    await screen.findByRole("region", { name: "Character" });
    // Another session renames the type while its panel is open.
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "component_type.rename",
            payload: { id: "ct_character", name: "Person" },
          },
        ],
        [{ id: "ct_character", rev: 2 }],
      ),
    );
    const panel = await screen.findByRole("region", { name: "Person" });
    await user.click(
      within(panel).getByRole("button", { name: "Delete the type" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Delete the type" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      expect.objectContaining({
        type: "component_type.delete",
        payload: { id: "ct_character" },
        expected_rev: { ct_character: 2 },
      }),
    ]);
  });

  it("adds an attribute of an enum, whose default is one of its options, which it keeps as the options change", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation, input) =>
      operation === "applyCommands"
        ? applied(testProject.seq + 1)
        : expected(contentPages(operation, input, content), operation),
    );
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
    });
    const panel = await screen.findByRole("region", { name: "Character" });
    await user.click(
      within(panel).getByRole("button", { name: "Add an attribute…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "New attribute of Character",
    });
    await user.type(within(dialog).getByLabelText("Name"), "Rank");
    await user.selectOptions(within(dialog).getByLabelText("Type"), "enum");
    await user.type(within(dialog).getByLabelText("Options"), "low\nhigh");
    await user.selectOptions(within(dialog).getByLabelText("Default"), "high");
    await user.type(within(dialog).getByLabelText("Options"), "{Enter}mid");
    expect(within(dialog).getByLabelText("Default")).toHaveProperty(
      "value",
      "high",
    );
    expect(
      within(dialog).getByRole("checkbox", {
        name: "Part of the game's state",
      }),
    ).toHaveProperty("disabled", false);
    await user.click(
      within(dialog).getByRole("button", { name: "Add the attribute" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(batches(calls)).toEqual([
      [
        expect.objectContaining({
          type: "attribute.create",
          payload: expect.objectContaining({
            component_type_id: "ct_character",
            name: "Rank",
            type: "enum",
            options: ["low", "high", "mid"],
            default: "high",
          }),
        }),
      ],
    ]);
  });
});

describe("a dialog or a list that opened while a change of the page's own was under way", () => {
  const content: Content = {
    variables: [variable("var_rep", "rep", { type: "int", default: 0 })],
    types: [character],
    folders: [folder("fld_towns", "Towns", "variable")],
  };
  type Change = { type: string; payload: unknown };

  /**
   * Opens path, and has the page's own change, under way, show in place of
   * another session's of the same, theirs, which brings the entity to its
   * revision; returns the page's batches, and a way to have the server
   * refuse the own change for theirs, as it does the next, and the dialog's
   * user, who opens it meanwhile.
   */
  async function under(
    path: string,
    own: Change | Change[],
    other: Change | Change[],
    theirs: { id: string; rev: number },
    /** How many of the batches after the first the server refuses for theirs, before it applies the next. */
    refusals = Infinity,
  ) {
    const was = theirs.rev - 1;
    const [mine, its] = [[own].flat(), [other].flat()] as const;
    const realtime = fakeRealtime();
    let refuse = () => {};
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "previewVariableRename":
          return { items: [], next_cursor: null };
        case "applyCommands":
          if (batches(calls).length > 1 + refusals) {
            return applied(testProject.seq + 2, [
              { id: theirs.id, rev: theirs.rev + 1 },
            ]);
          }
          if (batches(calls).length > 1) {
            throw conflict(mine[0].type, theirs, was);
          }
          return new Promise((_, reject) => {
            refuse = () => reject(conflict(mine[0].type, theirs, was));
          });
      }
      return expected(contentPages(operation, input, content), operation);
    });
    const app = renderApp(path, { session: testSession, realtime });
    await screen.findByRole("heading", { level: 1 });
    const doc = app.documents.get(testProject.id);
    await waitFor(() => expect(realtime.subscribed(testProject.id)).toBe(true));
    let sent: Promise<unknown> | undefined;
    const start = async () => {
      act(() => {
        sent = doc
          .send(
            mine.map(
              (c) => ({ ...c, expected_rev: { [theirs.id]: was } }) as Command,
            ),
          )
          .catch((error: unknown) => error);
      });
      await waitFor(() => expect(batches(calls)).toHaveLength(1));
      act(() =>
        realtime.send(testProject.id, its, [
          { id: theirs.id, rev: theirs.rev },
        ]),
      );
    };
    return {
      calls,
      start,
      refuse: () =>
        act(async () => {
          refuse();
          await sent;
        }),
      /** Expects the second batch to expect the revision from before theirs, and to be the last. */
      asked: async () => {
        await waitFor(() => expect(batches(calls)).toHaveLength(2));
        expect(batches(calls)[1]?.[0]?.expected_rev).toEqual({
          [theirs.id]: was,
        });
      },
    };
  }

  it("expects of a key to rename what it was before another session's rename, which the dialog did not show", async () => {
    const user = userEvent.setup();
    const { start, refuse, asked } = await under(
      `/projects/${testProject.id}/variables?variable=var_rep`,
      { type: "variable.rename", payload: { id: "var_rep", key: "standing" } },
      { type: "variable.rename", payload: { id: "var_rep", key: "esteem" } },
      variable("var_rep", "esteem", { type: "int", default: 0, rev: 4 }),
    );
    await screen.findByRole("region", { name: "rep" });
    await start();
    const panel = await screen.findByRole("region", { name: "standing" });
    await user.click(within(panel).getByRole("button", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    await refuse();
    const key = within(dialog).getByLabelText("New key");
    expect(key).toHaveProperty("value", "standing");
    await user.clear(key);
    await user.type(key, "trust");
    await user.click(
      within(dialog).getByRole("button", { name: "Show what changes" }),
    );
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.click(rename);
    await asked();
    expect(await within(dialog).findByRole("alert")).toBeDefined();
  });

  it("expects of an attribute to change what it was before another session's change, which the dialog did not show", async () => {
    const user = userEvent.setup();
    const { start, refuse, asked } = await under(
      `/projects/${testProject.id}/component-types?type=ct_character`,
      { type: "attribute.rename", payload: { id: "atr_trust", name: "Faith" } },
      { type: "attribute.rename", payload: { id: "atr_trust", name: "Hope" } },
      attribute("atr_trust", "trust", { name: "Hope", order: "V", rev: 3 }),
    );
    await screen.findByRole("region", { name: "Character" });
    await start();
    await user.click(
      await screen.findByRole("button", { name: "Actions of Faith" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog");
    await refuse();
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveProperty("value", "Faith");
    await user.clear(name);
    await user.type(name, "Charity");
    await user.click(
      within(dialog).getByRole("button", { name: "Save the attribute" }),
    );
    await asked();
    expect(await within(dialog).findByRole("alert")).toBeDefined();
  });

  it("says of an attribute that a field which the last refusal did not name changed elsewhere too, as the dialog shows it still as the page's own change had it", async () => {
    const user = userEvent.setup();
    const { calls, start, refuse } = await under(
      `/projects/${testProject.id}/component-types?type=ct_character`,
      [
        {
          type: "attribute.rename",
          payload: { id: "atr_trust", name: "Faith" },
        },
        {
          type: "attribute.set_default",
          payload: { id: "atr_trust", default: 5 },
        },
      ],
      [
        {
          type: "attribute.rename",
          payload: { id: "atr_trust", name: "Hope" },
        },
        {
          type: "attribute.set_default",
          payload: { id: "atr_trust", default: 7 },
        },
      ],
      attribute("atr_trust", "trust", {
        name: "Hope",
        default: 7,
        order: "V",
        rev: 3,
      }),
      2,
    );
    await screen.findByRole("region", { name: "Character" });
    await start();
    await user.click(
      await screen.findByRole("button", { name: "Actions of Faith" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog");
    await refuse();
    const retype = async (label: string, text: string) => {
      const field = within(dialog).getByLabelText(label);
      await user.clear(field);
      await user.type(field, text);
    };
    const save = async (sent: number) => {
      const button = within(dialog).getByRole("button", {
        name: "Save the attribute",
      });
      await waitFor(() => expect(button).toHaveProperty("disabled", false));
      await user.click(button);
      await waitFor(() => expect(batches(calls)).toHaveLength(sent));
    };
    await retype("Name", "Charity");
    await save(2);
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    expect(within(dialog).getByLabelText("Default")).toHaveProperty(
      "value",
      "5",
    );
    await retype("Default", "6");
    await save(3);
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    // The name, which the first refusal named, and the default, which the
    // second did, are the user's to save over.
    await save(4);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      batches(calls)
        .slice(1)
        .map((batch) => batch.map((c) => c.expected_rev)),
    ).toEqual([
      [{ atr_trust: 2 }],
      [{ atr_trust: 2 }, { atr_trust: 2 }],
      [{ atr_trust: 3 }, { atr_trust: 3 }],
    ]);
  });

  it("says of an attribute that a field which the last refusal did not name changed elsewhere, and then saves over both", async () => {
    const user = userEvent.setup();
    const theirs = attribute("atr_trust", "trust", {
      name: "Hope",
      default: 7,
      order: "V",
      rev: 3,
    });
    const calls = fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const [expected_rev] = Object.values(
          batches(calls).at(-1)?.[0]?.expected_rev ?? {},
        );
        if (expected_rev === 2) {
          throw conflict("attribute.set_default", theirs, 2);
        }
        return applied(testProject.seq + 2, [{ id: theirs.id, rev: 4 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
      realtime: fakeRealtime(),
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of trust" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog");
    const retype = async (label: string, text: string) => {
      const field = within(dialog).getByLabelText(label);
      await user.clear(field);
      await user.type(field, text);
    };
    const save = async (sent: number) => {
      const button = within(dialog).getByRole("button", {
        name: "Save the attribute",
      });
      await waitFor(() => expect(button).toHaveProperty("disabled", false));
      await user.click(button);
      await waitFor(() => expect(batches(calls)).toHaveLength(sent));
    };
    await retype("Default", "6");
    await save(1);
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    // The dialog shows the name that it opened with, though it is another
    // now, which the refusal of the default did not name.
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveProperty("value", "trust");
    await retype("Name", "Charity");
    await save(2);
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    await save(3);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      batches(calls).map((batch) => batch.map((c) => [c.type, c.expected_rev])),
    ).toEqual([
      [["attribute.set_default", { atr_trust: 2 }]],
      [
        ["attribute.rename", { atr_trust: 2 }],
        ["attribute.set_default", { atr_trust: 2 }],
      ],
      [
        ["attribute.rename", { atr_trust: 3 }],
        ["attribute.set_default", { atr_trust: 3 }],
      ],
    ]);
  });

  it("saves an attribute over what its refusal named, though another session gave another field the very value that the user did, which no refusal names", async () => {
    const user = userEvent.setup();
    const theirs = attribute("atr_trust", "trust", {
      name: "Hope",
      default: 7,
      order: "V",
      rev: 3,
    });
    const calls = fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const [expected_rev] = Object.values(
          batches(calls).at(-1)?.[0]?.expected_rev ?? {},
        );
        if (expected_rev === 2) {
          throw conflict("attribute.rename", theirs, 2);
        }
        return applied(testProject.seq + 2, [{ id: theirs.id, rev: 4 }]);
      }
      return expected(contentPages(operation, input, content), operation);
    });
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
      realtime: fakeRealtime(),
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of trust" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog");
    for (const [label, text] of [
      ["Name", "Charity"],
      ["Default", "7"],
    ]) {
      const field = within(dialog).getByLabelText(label as string);
      await user.clear(field);
      await user.type(field, text as string);
    }
    const button = within(dialog).getByRole("button", {
      name: "Save the attribute",
    });
    await user.click(button);
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    await user.click(button);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(batches(calls).at(-1)).toMatchObject([
      { payload: { name: "Charity" }, expected_rev: { atr_trust: 3 } },
      { payload: { default: 7 }, expected_rev: { atr_trust: 3 } },
    ]);
  });

  it.each([
    ["with it", true],
    ["once the refusal has said so", false],
  ])(
    "saves an attribute over what its refusal named, without asking again, though the user changes another field too, %s, which the dialog shows as a change of the page's own had it that the server refused, and which no refusal names",
    async (_, atOnce) => {
      const user = userEvent.setup();
      const theirs = attribute("atr_trust", "trust", {
        name: "Hope",
        order: "V",
        rev: 3,
      });
      let refuse = () => {};
      const calls = fakeApi((operation, input) => {
        if (operation !== "applyCommands") {
          return expected(contentPages(operation, input, content), operation);
        }
        if (batches(calls).length === 1) {
          return new Promise((_, reject) => {
            refuse = () => reject(refused(422, { code: "validation_failed" }));
          });
        }
        const [rev] = Object.values(
          batches(calls).at(-1)?.[0]?.expected_rev ?? {},
        );
        if (rev === 2) {
          throw conflict("attribute.rename", theirs, 2);
        }
        return applied(testProject.seq + 2, [{ id: theirs.id, rev: 4 }]);
      });
      const app = renderApp(
        `/projects/${testProject.id}/component-types?type=ct_character`,
        { session: testSession, realtime: fakeRealtime() },
      );
      const actions = await screen.findByRole("button", {
        name: "Actions of trust",
      });
      let sent: Promise<unknown> | undefined;
      act(() => {
        sent = app.documents
          .get(testProject.id)
          .send([
            {
              type: "attribute.set_default",
              payload: { id: "atr_trust", default: 5 },
              expected_rev: { atr_trust: 2 },
            },
          ])
          .catch((error: unknown) => error);
      });
      await waitFor(() => expect(batches(calls)).toHaveLength(1));
      await user.click(actions);
      await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
      const dialog = await screen.findByRole("dialog");
      await act(async () => {
        refuse();
        await sent;
      });
      const [name, value] = ["Name", "Default"].map((label) =>
        within(dialog).getByLabelText(label),
      ) as [HTMLElement, HTMLElement];
      expect(value).toHaveProperty("value", "5");
      await user.clear(name);
      await user.type(name, "Charity");
      const revalue = async () => {
        await user.clear(value);
        await user.type(value, "6");
      };
      if (atOnce) {
        await revalue();
      }
      const button = within(dialog).getByRole("button", {
        name: "Save the attribute",
      });
      await user.click(button);
      // The refusal names the name alone, as nobody else changed the default.
      expect(await within(dialog).findByRole("alert")).toBeDefined();
      if (!atOnce) {
        await revalue();
      }
      await waitFor(() => expect(button).toHaveProperty("disabled", false));
      await user.click(button);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(batches(calls).at(-1)).toMatchObject([
        {
          type: "attribute.rename",
          payload: { id: "atr_trust", name: "Charity" },
          expected_rev: { atr_trust: 3 },
        },
        {
          type: "attribute.set_default",
          payload: { id: "atr_trust", default: 6 },
          expected_rev: { atr_trust: 3 },
        },
      ]);
    },
  );

  it("saves an attribute though the user gave a field the name that the refusal said it has now, which another session then changed again, and which no refusal names", async () => {
    const user = userEvent.setup();
    const of = (rev: number, name: string, value: number) =>
      attribute("atr_trust", "trust", {
        name,
        default: value,
        order: "V",
        rev,
      });
    const revisions: unknown[] = [];
    const calls = fakeApi((operation, input) => {
      if (operation !== "applyCommands") {
        return expected(contentPages(operation, input, content), operation);
      }
      const [rev] = Object.values(
        batches(calls).at(-1)?.[0]?.expected_rev ?? {},
      );
      revisions.push(rev);
      if (revisions.length === 1) {
        throw conflict("attribute.rename", of(3, "Hope", 0), 2);
      }
      if (rev === 3) {
        throw conflict("attribute.rename", of(4, "Grace", 7), 3);
      }
      return applied(testProject.seq + 3, [{ id: "atr_trust", rev: 5 }]);
    });
    renderApp(`/projects/${testProject.id}/component-types?type=ct_character`, {
      session: testSession,
      realtime: fakeRealtime(),
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of trust" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog");
    const button = within(dialog).getByRole("button", {
      name: "Save the attribute",
    });
    const type = async (label: string, text: string) => {
      const field = within(dialog).getByLabelText(label);
      await user.clear(field);
      await user.type(field, text);
    };
    const save = async () => {
      await waitFor(() => expect(button).toHaveProperty("disabled", false));
      await user.click(button);
    };
    await type("Name", "Charity");
    await save();
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    await type("Name", "Hope");
    await type("Default", "6");
    await save();
    await waitFor(() => expect(revisions).toEqual([2, 3]));
    await save();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(revisions.at(-1)).toBe(4);
  });

  it("keeps the default that a change of a variable's type sends, though the user left it as the form showed it, once a refusal named it, as its notice says", async () => {
    const user = userEvent.setup();
    const { calls, start, refuse, asked } = await under(
      `/projects/${testProject.id}/variables?variable=var_rep`,
      {
        type: "variable.set_default",
        payload: { id: "var_rep", default: 5 },
      },
      {
        type: "variable.set_default",
        payload: { id: "var_rep", default: 7 },
      },
      variable("var_rep", "rep", { type: "int", default: 7, rev: 4 }),
      1,
    );
    const panel = await screen.findByRole("region", { name: "rep" });
    await start();
    await waitFor(() =>
      expect(within(panel).getByLabelText("Default")).toHaveProperty(
        "value",
        "5",
      ),
    );
    await user.selectOptions(within(panel).getByLabelText("Type"), "float");
    await refuse();
    const save = () =>
      user.click(
        within(panel).getByRole("button", { name: "Save the variable" }),
      );
    await save();
    await asked();
    expect(
      await within(panel).findByText("Default: now “7”, yours “5”"),
    ).toBeDefined();
    expect(within(panel).getByLabelText("Default")).toHaveProperty(
      "value",
      "5",
    );
    await save();
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2]).toMatchObject([
      {
        type: "variable.retype",
        payload: { id: "var_rep", type: "float", default: 5 },
        expected_rev: { var_rep: 4 },
      },
    ]);
  });

  it("sends a description that the user wrote over another session's, which the row showed once the server refused the page's own, though they had moved the variable before", async () => {
    const user = userEvent.setup();
    const { calls, start, refuse } = await under(
      `/projects/${testProject.id}/variables`,
      {
        type: "variable.describe",
        payload: { id: "var_rep", description: "Standing" },
      },
      {
        type: "variable.describe",
        payload: { id: "var_rep", description: "Esteem" },
      },
      variable("var_rep", "rep", {
        type: "int",
        default: 0,
        description: "Esteem",
        rev: 4,
      }),
      0,
    );
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await start();
    await user.click(screen.getByRole("checkbox", { name: "rep" }));
    await user.click(screen.getByRole("button", { name: "Move to a folder…" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(
      within(dialog).getByLabelText("To the folder"),
      "Towns",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    const description = screen.getByLabelText("Description of rep");
    expect(description).toHaveProperty("value", "Standing");
    await refuse();
    await waitFor(() => expect(description).toHaveProperty("value", "Esteem"));
    await user.type(description, " in town");
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]?.map((c) => [c.type, c.expected_rev])).toEqual([
      ["variable.describe", { var_rep: 4 }],
      ["variable.move", { var_rep: 4 }],
    ]);
  });

  it("says what another session changed of a description that the user organises, which its row did not show", async () => {
    const user = userEvent.setup();
    const { start, refuse, asked } = await under(
      `/projects/${testProject.id}/variables`,
      {
        type: "variable.describe",
        payload: { id: "var_rep", description: "Standing" },
      },
      {
        type: "variable.describe",
        payload: { id: "var_rep", description: "Esteem" },
      },
      variable("var_rep", "rep", {
        type: "int",
        default: 0,
        description: "Esteem",
        rev: 4,
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Organise" }));
    await start();
    const description = screen.getByLabelText("Description of rep");
    expect(description).toHaveProperty("value", "Standing");
    await user.type(description, " in town");
    await refuse();
    await user.click(
      screen.getByRole("button", { name: "Save the changes to 1 variable" }),
    );
    await asked();
    expect(
      await screen.findByText(
        "rep, Description: now “Esteem”, yours “Standing in town”",
      ),
    ).toBeDefined();
  });
});
