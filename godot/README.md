# Godot

The Godot project of the addon, which its tests run in.

- `addons/storycreep/` — the Godot addon, in pure GDScript: the editor plugin, `plugin.gd` and `editor/`, and the runtime, `runtime/`, which a game carries alone. Licensed under MIT (see [`addons/storycreep/LICENSE`](addons/storycreep/LICENSE)) so that games can include it without taking on AGPL obligations (MIT only asks that its licence notice stays with the addon); the rest of the repository is AGPL-3.0-only. Its [`README.md`](addons/storycreep/README.md) is for the people who install it.
- `test/` — the addon's GUT tests, and in `test/support/` what they run with: a test instance of Storycreep, which answers with the API's contract fixtures, and a stand-in of the editor's settings; and, in `test/journeys/`, no test of GUT's but the scripts that work the dock and the example game in the end-to-end journeys J5 and J6, against a real instance, which `web/app/e2e/journey-godot.spec.ts` runs in a game of its own, and that work the dock, build a scene in the editor, and play it, as the documentation's tutorial says, which `web/app/walkthrough/tutorial.spec.ts` runs in an empty project, and, in `test/device/`, the scene that runs the runtime's benchmarks on a phone (see [Releasing Storycreep](../docs/release-checklist.md#1-check-the-reference-devices)).
- `project.godot` and `export_presets.cfg` — the project, which enables the addon and runs the example game, and its export preset, which leaves the editor plugin out of an exported game.
- `example/` — the example game, the project's main scene, which wires the runtime to a dialogue UI (plan item 106). Open the project in Godot and press Run Project, with no configuration; its [`README.md`](example/README.md) says what it does.
- `storycreep/` — the example's narrative, the game's `res://storycreep/`: a release of the sample project as the addon applies it.
- `release/` — the addon's entry in the Godot Asset Library, `asset-library.json`, which each release of the addon enters there, hidden from the project by a `.gdignore` (see "Releasing the addon" in [`CONTRIBUTING.md`](../CONTRIBUTING.md#releasing-the-addon)).

See PRD §8 for the addon's design, and "The Godot addon" in [`CONTRIBUTING.md`](../CONTRIBUTING.md#the-godot-addon) for how to run its tests and which Godot versions it supports.
