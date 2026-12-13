import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { describe, expect, test } from "vitest";
import { type Held, useHeld } from "./held";

/** A held form of an entity, whose control opens a menu of its own in a portal, as Radix's does, outside the form's elements. */
function HeldForm({ entity }: { entity: { rev: number; name: string } }) {
  const held = useHeld(entity);
  const [open, setOpen] = useState(false);
  return (
    <>
      <form key={held.key} {...held.props}>
        <input aria-label="Name" defaultValue={held.shown.name} />
        <button type="button" onClick={() => setOpen(true)}>
          Options
        </button>
        {open &&
          createPortal(
            <div>
              <button type="button" onBlur={() => setOpen(false)}>
                Option
              </button>
            </div>,
            document.body,
          )}
      </form>
      <button type="button">Elsewhere</button>
    </>
  );
}

describe("a held form", () => {
  test("holds what it shows while the focus is in what one of its controls opened in a portal, as a menu, and lets go of it once the focus leaves", async () => {
    const { rerender } = render(<HeldForm entity={{ rev: 1, name: "Tide" }} />);
    const options = screen.getByRole("button", { name: "Options" });
    options.focus();
    // Another session changes the entity while the user is in the form.
    rerender(<HeldForm entity={{ rev: 2, name: "Shore" }} />);
    options.click();
    const option = await screen.findByRole("button", { name: "Option" });
    option.focus();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(options.isConnected).toBe(true);
    expect(
      (screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value,
    ).toBe("Tide");
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await waitFor(() =>
      expect(
        (screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement)
          .value,
      ).toBe("Shore"),
    );
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Elsewhere" }),
    );
  });

  test("is shown anew of a change of what it shows that left the revision as it was, once the user is not in it, and not of another change", async () => {
    type Entity = { rev: number; name: string; seen: number };
    function AlikeForm({ entity }: { entity: Entity }) {
      const held = useHeld(entity, (a, b) => a.name === b.name);
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Name" defaultValue={held.shown.name} />
        </form>
      );
    }
    const name = () =>
      screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const { rerender } = render(
      <AlikeForm entity={{ rev: 1, name: "Tide", seen: 0 }} />,
    );
    const first = name();
    rerender(<AlikeForm entity={{ rev: 1, name: "Tide", seen: 1 }} />);
    expect(name()).toBe(first);
    rerender(<AlikeForm entity={{ rev: 1, name: "Shore", seen: 1 }} />);
    expect(name().value).toBe("Shore");
    // And back, as by an undo of a change that had no answer yet.
    rerender(<AlikeForm entity={{ rev: 1, name: "Tide", seen: 1 }} />);
    expect(name().value).toBe("Tide");
    // The user in the form keeps it, until they leave it.
    act(() => name().focus());
    const held = name();
    rerender(<AlikeForm entity={{ rev: 1, name: "Quay", seen: 1 }} />);
    expect(name()).toBe(held);
    expect(held.value).toBe("Tide");
    act(() => held.blur());
    await waitFor(() => expect(name().value).toBe("Quay"));
  });

  test("stays as it is once a save that left the revision as it was ends, as one that the device keeps while it is offline, rather than be shown anew under the user", () => {
    let release = (_: { rev: number; name: string }) => {};
    function SavedForm({ entity }: { entity: { rev: number; name: string } }) {
      const held = useHeld(entity, (a, b) => a.name === b.name);
      release = held.release;
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Name" defaultValue={held.shown.name} />
        </form>
      );
    }
    const { rerender } = render(
      <SavedForm entity={{ rev: 1, name: "Tide" }} />,
    );
    const name = screen.getByRole("textbox", {
      name: "Name",
    }) as HTMLInputElement;
    act(() => name.focus());
    fireEvent.change(name, { target: { value: "Shore" } });
    // The page shows what was saved at once, as the document does.
    rerender(<SavedForm entity={{ rev: 1, name: "Shore" }} />);
    act(() => release({ rev: 1, name: "Shore" }));
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(name);
    expect(name.value).toBe("Shore");
    expect(document.activeElement).toBe(name);
  });

  test("holds what it shows once a save that left the revision as it was ends under the user, so that neither what the page shows otherwise at that revision, as a drag that waits, nor another session's change shows it anew, until they leave it", async () => {
    type Entity = { rev: number; name: string; place: number };
    let held: Held<Entity> | undefined;
    function SavedForm({ entity }: { entity: Entity }) {
      held = useHeld(
        entity,
        (a, b) => a.name === b.name && a.place === b.place,
      );
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Name" defaultValue={held.shown.name} />
          <output>{held.shown.place}</output>
        </form>
      );
    }
    const name = () =>
      screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const { rerender } = render(
      <SavedForm entity={{ rev: 1, name: "Tide", place: 0 }} />,
    );
    const first = name();
    for (const now of [
      { rev: 1, name: "Shore", place: 0 },
      // The page moved what the form is of before the save, which the form,
      // which the user was in, does not show.
      { rev: 1, name: "Quay", place: 4 },
    ]) {
      act(() => first.focus());
      fireEvent.change(first, { target: { value: now.name } });
      rerender(<SavedForm entity={now} />);
      act(() => held?.release({ ...now, place: 0 }, now));
      expect(name()).toBe(first);
    }
    rerender(<SavedForm entity={{ rev: 2, name: "Dock", place: 8 }} />);
    expect(name()).toBe(first);
    expect(first.value).toBe("Quay");
    expect(document.activeElement).toBe(first);
    act(() => first.blur());
    await waitFor(() => expect(name().value).toBe("Dock"));
    expect(screen.getByRole("status").textContent).toBe("8");
  });

  test("holds what it shows once such a save ends while the focus is in what one of its controls opened in a portal, as a rich text's link dialog, until the focus leaves", async () => {
    type Entity = { rev: number; name: string };
    let held: Held<Entity> | undefined;
    function PortalForm({ entity }: { entity: Entity }) {
      held = useHeld(entity, (a, b) => a.name === b.name);
      const [open, setOpen] = useState(false);
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Name" defaultValue={held.shown.name} />
          <button type="button" onClick={() => setOpen(true)}>
            Link
          </button>
          {open && createPortal(<input aria-label="URL" />, document.body)}
        </form>
      );
    }
    const name = () =>
      screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const { rerender } = render(
      <PortalForm entity={{ rev: 1, name: "Tide" }} />,
    );
    fireEvent.change(name(), { target: { value: "Shore" } });
    const link = screen.getByRole("button", { name: "Link" });
    act(() => link.focus());
    act(() => link.click());
    const url = screen.getByRole("textbox", { name: "URL" });
    act(() => url.focus());
    const saved = { rev: 1, name: "Shore" };
    rerender(<PortalForm entity={saved} />);
    act(() => held?.release(saved, saved));
    // The device's queue is sent.
    rerender(<PortalForm entity={{ rev: 2, name: "Shore" }} />);
    expect(screen.getByRole("textbox", { name: "URL" })).toBe(url);
    expect(document.activeElement).toBe(url);
    rerender(<PortalForm entity={{ rev: 3, name: "Dock" }} />);
    act(() => url.blur());
    await waitFor(() => expect(name().value).toBe("Dock"));
  });

  test("shown anew once a save ends, without the control that had the focus, or with it disabled, as a rich text's button, shows what changes after it, as the user is in it no more", () => {
    type Entity = { rev: number; name: string; busy: boolean };
    let held: Held<Entity> | undefined;
    function ToolbarForm({ entity }: { entity: Entity }) {
      held = useHeld(entity);
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Name" defaultValue={held.shown.name} />
          <button type="button" disabled={held.shown.busy}>
            Bold
          </button>
        </form>
      );
    }
    const name = () =>
      screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const { rerender } = render(
      <ToolbarForm entity={{ rev: 1, name: "Tide", busy: false }} />,
    );
    fireEvent.change(name(), { target: { value: "Shore" } });
    act(() => screen.getByRole("button", { name: "Bold" }).focus());
    const saved = { rev: 2, name: "Shore", busy: true };
    rerender(<ToolbarForm entity={saved} />);
    act(() => held?.release({ ...saved, rev: 1 }, saved));
    expect(name().value).toBe("Shore");
    expect(document.activeElement).toBe(document.body);
    rerender(<ToolbarForm entity={{ rev: 3, name: "Dock", busy: false }} />);
    expect(name().value).toBe("Dock");
    // Nor does the control take the focus back, from where the user is.
    expect(document.activeElement).toBe(document.body);
  });

  test("stays as it is under the user once a save found nothing changed of what a refusal had it hold, at the revision that it shows", () => {
    type Entity = { rev: number; name: string };
    let held: Held<Entity> | undefined;
    function RefusedForm({ entity }: { entity: Entity }) {
      held = useHeld(entity, (a, b) => a.name === b.name);
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Name" defaultValue={held.shown.name} />
        </form>
      );
    }
    render(<RefusedForm entity={{ rev: 2, name: "Tide" }} />);
    act(() => held?.hold({ rev: 2, name: "Shore" }));
    const name = screen.getByRole("textbox", {
      name: "Name",
    }) as HTMLInputElement;
    expect(name.value).toBe("Shore");
    // The user gives the name the value that the page has.
    act(() => name.focus());
    fireEvent.change(name, { target: { value: "Tide" } });
    act(() => held?.holdNow({ rev: 2, name: "Tide" }));
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(name);
    expect(document.activeElement).toBe(name);
  });

  test("stays as it is once what a control opened in a portal closes, as a rich text's link dialog, though the control has the focus back only after the page showed something else", async () => {
    /** A control that opens a dialog in a portal, which shows and closes without the form being rendered. */
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Link
          </button>
          {open &&
            createPortal(
              <button type="button" onClick={() => setOpen(false)}>
                Cancel
              </button>,
              document.body,
            )}
        </>
      );
    }
    function PortalForm({ entity }: { entity: { rev: number; name: string } }) {
      const held = useHeld(entity);
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Name" defaultValue={held.shown.name} />
          <Opener />
        </form>
      );
    }
    const { rerender } = render(
      <PortalForm entity={{ rev: 1, name: "Tide" }} />,
    );
    const link = screen.getByRole("button", { name: "Link" });
    act(() => link.focus());
    act(() => link.click());
    const cancel = screen.getByRole("button", { name: "Cancel" });
    act(() => cancel.focus());
    rerender(<PortalForm entity={{ rev: 2, name: "Shore" }} />);
    act(() => cancel.click());
    rerender(<PortalForm entity={{ rev: 3, name: "Dock" }} />);
    // The text has the focus with the next frame.
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    act(() => link.focus());
    expect(link.isConnected).toBe(true);
    expect(document.activeElement).toBe(link);
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty(
      "value",
      "Tide",
    );
  });

  test("shown anew, gives the focus back to the control that had it, though a toolbar before it, as a rich text's, is there no more", () => {
    let release = () => {};
    function ToolbarForm({
      entity,
    }: {
      entity: { rev: number; toolbar: boolean };
    }) {
      const held = useHeld(entity);
      release = held.release;
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Title" />
          {held.shown.toolbar && (
            <div role="toolbar">
              <button type="button">Bold</button>
              <button type="button">Italic</button>
            </div>
          )}
          {/* An editable text, as a rich text's, which may not be changed
              where it has no toolbar. */}
          <div contentEditable={held.shown.toolbar} />
          <input aria-label="Name" />
        </form>
      );
    }
    const { rerender } = render(
      <ToolbarForm entity={{ rev: 1, toolbar: true }} />,
    );
    screen.getByRole("textbox", { name: "Name" }).focus();
    rerender(<ToolbarForm entity={{ rev: 2, toolbar: false }} />);
    act(() => release());
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Name" }),
    );
  });

  test("shown anew, gives the focus back to the control that had it, though a hidden field before it, as one that a choice of a folder adds, is there no more", () => {
    let release = () => {};
    /** A choice that adds a hidden field once the user has chosen, as that of a folder does. */
    function Choice() {
      const [chosen, setChosen] = useState(false);
      return (
        <>
          <input aria-label="Folder" onChange={() => setChosen(true)} />
          {chosen && <input type="hidden" name="chosen" value="" />}
        </>
      );
    }
    function ChoiceForm({ entity }: { entity: { rev: number } }) {
      const held = useHeld(entity);
      release = held.release;
      return (
        <form key={held.key} {...held.props}>
          <Choice />
          <button type="button">Save</button>
        </form>
      );
    }
    const { rerender } = render(<ChoiceForm entity={{ rev: 1 }} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Folder" }), {
      target: { value: "Docks" },
    });
    act(() => screen.getByRole("button", { name: "Save" }).focus());
    rerender(<ChoiceForm entity={{ rev: 2 }} />);
    act(() => release());
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Save" }),
    );
  });

  test("shown anew, gives the focus back to a control without a name, as a button, though one before it went from the form, or came to it, while it had the focus", () => {
    let release = () => {};
    function PartsForm({ entity }: { entity: { rev: number; parts: number } }) {
      const held = useHeld(entity);
      release = held.release;
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Title" />
          {/* Of what the page has now, rather than of what the form holds. */}
          {entity.parts > 0 && <fieldset aria-label="Parts" />}
          {Array.from({ length: entity.parts }, (_, i) => `Part ${i}`).map(
            (part) => (
              <button key={part} type="button">
                {part}
              </button>
            ),
          )}
          <button type="button">Save</button>
        </form>
      );
    }
    const { rerender } = render(<PartsForm entity={{ rev: 1, parts: 1 }} />);
    let rev = 1;
    for (const parts of [0, 2]) {
      act(() => screen.getByRole("button", { name: "Save" }).focus());
      rerender(<PartsForm entity={{ rev, parts }} />);
      const save = screen.getByRole("button", { name: "Save" });
      rev++;
      rerender(<PartsForm entity={{ rev, parts }} />);
      act(() => release());
      expect(save.isConnected).toBe(false);
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Save" }),
      );
    }
  });

  test("shown anew while the window has no focus, as once the user went to another, keeps the focus in it as it is shown anew again, though the browser tells of no focus until they are back", async () => {
    let release = () => {};
    function NameForm({ entity }: { entity: { rev: number; name: string } }) {
      const held = useHeld(entity);
      release = held.release;
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Name" defaultValue={held.shown.name} />
        </form>
      );
    }
    const name = () =>
      screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const { rerender } = render(<NameForm entity={{ rev: 1, name: "Tide" }} />);
    act(() => name().focus());
    const mute = (event: Event) => event.stopImmediatePropagation();
    window.addEventListener("focusin", mute, true);
    try {
      // The save that the user sent before they went ends.
      rerender(<NameForm entity={{ rev: 2, name: "Shore" }} />);
      act(() => release());
      expect(name().value).toBe("Shore");
      expect(document.activeElement).toBe(name());
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      rerender(<NameForm entity={{ rev: 3, name: "Dock" }} />);
      expect(name().value).toBe("Dock");
      expect(document.activeElement).toBe(name());
    } finally {
      window.removeEventListener("focusin", mute, true);
    }
  });

  test("shown anew, leaves the focus where the user took it once the control that had it had gone from the form", () => {
    let release = () => {};
    function PartsForm({ entity }: { entity: { rev: number; part: boolean } }) {
      const held = useHeld(entity);
      release = held.release;
      return (
        <>
          <form key={held.key} {...held.props}>
            <input aria-label="Name" />
            {/* Of what the page has now, rather than of what the form holds,
                as a component's values are of its type's attributes. */}
            {entity.part && <input aria-label="Part" />}
            <button type="button">Save</button>
          </form>
          <button type="button">Elsewhere</button>
        </>
      );
    }
    const { rerender } = render(<PartsForm entity={{ rev: 1, part: true }} />);
    act(() => screen.getByRole("textbox", { name: "Part" }).focus());
    rerender(<PartsForm entity={{ rev: 1, part: false }} />);
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    act(() => elsewhere.focus());
    const name = screen.getByRole("textbox", { name: "Name" });
    rerender(<PartsForm entity={{ rev: 2, part: false }} />);
    act(() => release());
    expect(screen.getByRole("textbox", { name: "Name" })).not.toBe(name);
    expect(document.activeElement).toBe(elsewhere);
  });

  test("shown anew while the focus is in what one of its controls opened in a portal, which goes with it, gives the focus back to that control", () => {
    let release = () => {};
    /** A control that opens a field of its own in a portal, as a rich text's link dialog, which the form shown anew is without. */
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Link
          </button>
          {open && createPortal(<input aria-label="URL" />, document.body)}
        </>
      );
    }
    function PortalForm({ entity }: { entity: { rev: number } }) {
      const held = useHeld(entity);
      release = held.release;
      return (
        <form key={held.key} {...held.props}>
          <input aria-label="Title" />
          <Opener />
        </form>
      );
    }
    const { rerender } = render(<PortalForm entity={{ rev: 1 }} />);
    const link = screen.getByRole("button", { name: "Link" });
    link.focus();
    act(() => link.click());
    act(() => screen.getByRole("textbox", { name: "URL" }).focus());
    // A save ends, of the entity as it is now.
    rerender(<PortalForm entity={{ rev: 2 }} />);
    act(() => release());
    expect(screen.queryByRole("textbox", { name: "URL" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Link" }),
    );
  });
});
