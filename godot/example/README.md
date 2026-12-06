# The example game

A dialogue UI that runs a Storycreep narrative with the addon's runtime (PRD FR-GODOT-09, plan item 106): the sample project, *The Lighthouse Keeper*, as a game holds it once the addon has pulled a release of it. It shows who speaks and what they say, a button for each choice, and saves and loads the narrative's state.

## Running it

Open [`godot/`](..) in the Godot editor, any version that the addon supports (its [README](../addons/storycreep/README.md#godot-versions) names them), and press **Run Project** (F5): the example is the project's main scene. Or, from the repository's root, import the project once, as the editor does when it first opens it, and run it:

```sh
godot --headless --path godot --import
godot --path godot
```

The import writes the cache of the scripts' classes, in `godot/.godot/`, which a clone lacks: without it, Godot finds none of the classes that the runtime's scripts and the example's name, as `StorycreepRuntime`, and the example does not start.

It needs no configuration: no connection to Storycreep, no token, and no setting. The runtime reads the release that the repository holds, and never the network. GUT, which only the tests need, need not be installed; but without it, an editor that loads every script of the project as it imports it, as Godot 4.3 does, reports each script of the tests, which extend GUT's `GutTest`, as an error, which does not stop the example. "Running the tests" in [`CONTRIBUTING.md`](../../CONTRIBUTING.md#the-godot-addon) says how to install GUT.

## What it does

[`main.tscn`](main.tscn) holds the UI and a `StorycreepRuntime` node, *Story*, and [`main.gd`](main.gd) wires them together, as a game's own scene would:

- **Loading.** `load_project()` reads `res://storycreep/`, the directory where the addon applies a release, and `start()` begins the narrative at the project's entry. A load that fails is reported with the runtime's `runtime_error` signal, which the status line shows, and disables the buttons.
- **Text and speaker.** On `node_ready`, the scene shows the node's speaker, the component that speaks it, by `speaker.name`, and hides the speaker's line for narration, which no one speaks; its text, `bbcode()` in a `RichTextLabel`, which shows the values of variables, as the coins in the player's purse, and the names of the components that it mentions.
- **Choices.** A button for each of `get_choices()`, which leaves out a choice whose condition is false, labelled with its text, or **Continue** for a connection without a label, which `choose()` takes. The first is focused, so the keyboard picks a choice too. Where the story offers none, as at its ending, which `flow_ended` reports, **Play again** starts it again with `reset()`, as **Restart** does; so too where a choice leads nowhere, as to a jumper without a target, or into a board whose file does not load, which ends the story at the node that it leaves, without a `node_ready`.
- **Saving and loading.** **Save** writes `save_state()` to `user://the-lighthouse-keeper.save` with `FileAccess.store_var()`, which keeps every value as it is, by way of a file beside it, `.part`, which it moves over the save once it is whole, so that a save cut short, as when the game is closed while it writes, leaves the one before it; a move that fails keeps that file, which **Load** reads where the save is gone, since Godot's move on Windows removes the save before it moves the file over it. It handles no more than that, as a demonstration rather than a game's save system: where the save is gone, that file is the only copy, which a next save that fails or is cut short loses, and a first save cut short leaves only part of one, which **Load** refuses as not whole, with an error that Godot prints; where the move fails with the save still in place, as while another program holds it open, **Load** reads that save, the older, and the next **Save** writes over the file beside it. **Load** reads the save back with `get_var()`, which reads no object, and gives it to `load_state()`. A save of an earlier release of the narrative, as a player's from before the game's update, loads too, and the status line says what the runtime could not keep of it: values dropped or set to their new starting values, and a place that the release no longer has, and a save that does not load, why. The runtime itself writes no file: where and how a game saves is the game's.
- **Signals.** The status line names each signal that a script of the narrative sends, as the sample's `lighthouse_lit` when the lamp is lit, which is where a game would play a sound or change its scene, and each runtime error, of the last step that the player took, in the order that they came. The example runs in strict mode in a debug build, as the runtime does by default, so an error also halts the narrative until **Restart** or **Load**, as a save of a newer game does, whose state the runtime does not read, which the status line says.

## Its narrative

[`godot/storycreep/`](../storycreep) holds release 1.0.0 of the sample project as the addon applies it: the files of the server's export of that release at version 1 of the published format, byte for byte, which the repository's `.gitattributes` keeps as they are, since `storycreep.json` records the hash of each. The sample itself is [`server/internal/sample`](../../server/internal/sample/README.md).

`TestExampleSnapshot` (`server/internal/httpserver`) opens the sample on a test instance, publishes release 1.0.0, and fails unless its export at version 1 is these files, `storycreep.json` and those that it lists, beside which the directory may hold others, as the `connection.json` that the dock saves, which the test leaves alone, but for what a release published again gives anew: the IDs that the sample's import gives, the digests of what holds them, when it was published, and the server's version. After a change of the sample, or of what an export holds, write them again, where they differ, by running this in `server/`, which needs Docker:

```sh
go test ./internal/httpserver -run TestExampleSnapshot -update
```

The release then has new IDs, a project's among them, so a save of the release before is another project's, which `load_state()` refuses.

## Its tests

[`godot/test/example/test_example.gd`](../test/example/test_example.gd) starts the scene as Play does and presses its buttons as a player does: it plays the sample from its start through its three boards to its ending, in strict mode, without a runtime error, and a copy without one board's file to where a choice leads nowhere, checks that a choice takes the buttons of before away at once, so that a second click in the frame takes none of them, saves and loads, of an earlier release too, of one whose place is gone where the story has nowhere to start, and a save that could not move over the one before, refuses a save of a newer game, which halts the story, and checks that the status line names each event of a step, and that `Validate` passes the release and that the project's export preset keeps it. CI runs the example for a few frames in every Godot minor that the addon supports, without GUT, and exports the project's game, which is the example, and runs it from its pack (`.github/workflows/ci.yml`).
