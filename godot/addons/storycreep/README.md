# Storycreep for Godot

The Godot addon of [Storycreep](https://github.com/CyberCute-Studio/storycreep): an editor plugin that pulls the releases of a Storycreep project into the game, and a runtime that runs their narrative. It is in early development.

## Godot versions

The addon supports every Godot 4 minor from 4.3 to 4.7, which it is tested in. In an older editor, it warns, and disables its actions that reach the network. In a newer one, it shows a notice that the editor is untested, and keeps working.

## Installing

Copy this directory to `addons/storycreep/` in the game's project, and enable the plugin in **Project → Project Settings → Plugins**.

## Exporting a game

A game needs only the addon's `runtime/` directory. To leave the editor plugin out of an exported game, add these patterns to the **Exclude** filter of each export preset, under **Resources**:

```text
addons/storycreep/plugin.gd, addons/storycreep/editor/*
```

## Licence

The addon is licensed under the [MIT License](LICENSE), so that games that include it carry no other obligations. The rest of Storycreep is licensed under the AGPL-3.0-only.
