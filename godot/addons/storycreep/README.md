# Storycreep for Godot

The Godot addon of [Storycreep](https://github.com/CyberCute-Studio/storycreep): an editor plugin that pulls the releases of a Storycreep project into the game, and a runtime that runs their narrative. It is in early development.

## Godot versions

The addon supports every Godot 4 minor from 4.3 to 4.7, which it is tested in. In an older editor, it warns, and disables its actions that reach the network. In a newer one, it shows a notice that the editor is untested, and keeps working.

## Installing

Download `storycreep-godot-<version>.zip` from the addon's newest release on [GitHub](https://github.com/CyberCute-Studio/storycreep/releases), a release named "Storycreep for Godot", and copy the `addons/storycreep/` directory that it holds to `addons/storycreep/` in the game's project. Then enable the plugin in **Project → Project Settings → Plugins**.

The editor can install it too:

- In Godot 4.3 to 4.6, search for Storycreep in the **AssetLib** tab, download it, and install it with **Ignore asset root** ticked, as it is at first, so that it goes to `res://addons/storycreep/`. Godot 4.7 has the **Asset Store** tab in its place, which reads another catalogue, without the addon.
- In every version, the **Import…** of that tab installs the zip, once you tick **Ignore asset root**, which Godot 4.7 writes **Ignore Asset Root**, and which **Import…** leaves unticked.

Keep it at `res://addons/storycreep/`: the game's narrative goes to `res://storycreep/`, which the addon must not be.

To update the addon, disable the plugin, delete `res://addons/storycreep/`, install the new version as above, and enable the plugin again. Godot's installer leaves out every file that the project already has, which it lists as a conflict, so installing over the old version keeps the old version's files, and copying the new directory over the old one keeps those that the new version no longer has. The addon keeps nothing of yours in its directory: the connection and the narrative are in `res://storycreep/`, and your tokens in your editor settings.

## Connecting to Storycreep

Open the **Storycreep** panel at the bottom of the editor, and its **Connection** tab.

1. Enter the **Instance URL**, the address that Storycreep is served at, as `https://storycreep.example.com`, and the **Project ID**, `prj_` and 26 letters and digits. Pasting the address of one of the project's pages in Storycreep as the **Instance URL**, with the **Project ID** left empty, names both. **Save to connection.json** writes them to `res://storycreep/connection.json`, which the game's repository commits, so that everyone who works on the game connects to the same project. It never holds a token.
2. Make an API token in Storycreep, under **Account → API tokens** (**Make a token** opens the page), with the scope `snapshot:read`, which reads the releases, or `project:read`, which reads the draft too. Paste it, and save it **for this project**, or **for every project of this instance**. The token is kept in your editor settings, on your machine alone, under the instance and the project, so that two games on one machine never send each other's tokens. Godot writes the editor settings as one editor holds them, when it quits or when its **Editor Settings** change, so with two editors open, a token saved in one is lost when the other writes them after it: save a token with no other editor open.
3. **Test connection** shows whose the token is, the project, and its workspace, or what is wrong and what to do about it.

The addon validates the instance's HTTPS certificate. Plain HTTP, which does not encrypt the token, works only with an instance on your machine or your local network (a loopback, private, or link-local address), and shows a warning. To use plain HTTP with an instance elsewhere, tick **Allow plain HTTP to this instance**, which only you, in your own editor settings, can allow. The addon reaches the network only when you ask it to, or when it checks for updates, once you turn that on, and follows no redirect.

## Releases

The **Releases** tab lists the project's releases, newest first, with their versions, when and by whom they were published, their notes, and what they hold, and marks the release that the game's files pin, as `res://storycreep/storycreep.json` records it.

- **Refresh** reads the workspaces that the token can read, the projects of the connection's workspace, and the releases of the connection's project. Pick another workspace or project to read its own, or pick it again to read it again. A project that has a token of its own is read with that token; for another project than the connection's that has none, or whose token is refused, the tab says where to save one. An instance admin's token, of a workspace that you are not a member of, lists no workspace, so the tab reads the projects of the workspace that the connection names, which **Test connection** finds. **Use this project** makes the project shown the connection's, and writes it to `res://storycreep/connection.json`; if the file cannot be written, the connection stays as it was. **Show older releases** reads the next ones, below those shown.
- **Check for updates** reads the newest release alone, and says whether the game holds it, as "Release 1.4.0 available — currently pinned to 1.3.0." Nothing is downloaded, and nothing in the game changes.
- **Check for updates automatically** has the addon check when the editor opens the project and when it regains focus, at most every 15 minutes, and print a release that the game does not hold to the Output panel, once. It is off until you turn it on, in your own editor settings, so a game's repository turns it on for no one. A check that fails is not tried again until you check yourself, or refresh the releases of the connection's project, or change the connection.
- **Review changes** downloads the selected release of the connection's project into a cache outside the game, at `user://storycreep/cache/`, unless the cache holds it already, at the newest version of the game data format that both the instance and the addon read, which the addon reads at the instance's `/version` first; where they read none in common, the tab says whether to update the addon or the server, with the versions that each reads, and nothing is downloaded. The game's files move to that version on the pull. A release whose expressions need a newer addon is refused, saying to update the addon, before the cache keeps any of it. The review lists each file in `res://storycreep/` that an apply of it would overwrite that was changed by hand, as "1 file in res://storycreep/ was modified locally and will be overwritten". A release is checked before the cache keeps any of it: every path in its archive, every file's hash, and that it is the release asked for. The dock then shows the **Changes** tab, with what applying the release would change. Nothing in the game changes. For another project than the connection's, press **Use this project** first.
- **Roll back to…** lists the releases of the connection's project that this computer applied before, those applied last first, but the one that the game holds, from `user://storycreep/index.jsonl`, and reviews the one that you pick: from the cache, without the network, where it holds the release, and else downloaded, after reading the instance's versions, as **Review changes** does. Its changes are the reverse of the pull's, and applying it moves the game back to that release. With neither the cache nor the network, the tab says so, and nothing changes.
- **Pull working draft**, apart from the rest, in the editor's warning colour, downloads the project's working draft as it is now into the cache, and reviews it as a release: for testing only, as the draft may hold unfinished work, and no release pins it. It needs a token of `project:read`. Its apply has a dialog of its own, which names the project and when the draft was exported, and while the game holds the draft, the dock says so above its tabs, until you apply a release.
- **Cancel** stops a read, a check, or a download that is running. The editor never waits for the network.

## Changes

The **Changes** tab shows what applying the release that you review would change, entity by entity: the nodes, branch outputs, and connections of each board, the board itself, and the project's variables, component types and their attributes, and components, each added, removed, modified, or moved to another board, as the web app's diff of two releases shows them. The addon compares the game's files in `res://storycreep/` with the release in the cache itself, so it needs no network, and it compares them again whenever the game's files change. A large project's comparison takes a second or two, and the editor keeps working meanwhile; **Cancel** stops it until you click **Review changes** again.

- The tree lists the files in `res://storycreep/` that were changed by hand and that applying the release overwrites first, then the project's changes, then each board's. Expand a group to list its changes, which it lists 200 at a time.
- Select a change to see what changed of it: each field's value before and after, a text's change word by word, what went struck through and what came underlined, and whether what an expression refers to changed. With nothing selected, the tab counts the changes of each kind.
- **Hide changes of position only**, on at first, hides the nodes that only moved on their board. **Only breaking changes** shows the entities removed and the variables whose type changed, which the game's code may need to follow. **Only text changes** shows the changes of a node's text or a connection's label, and the nodes and connections added or removed with one.
- If the game's files cannot be compared, as a file that is not JSON, the tab names the file and why. Restore it, as from your version control, and the tab compares them again.
- If the game's files are at another version of the game data format than the review, the addon fetches their own release at that version too, from the cache or the instance, and compares the two. Where it cannot, as for the working draft, a release that the instance no longer has, without the network, or for a rollback from the cache, which never reaches the instance, the tab compares the files one by one instead, labelled **Schema upgrade — entity diff unavailable**, and says why; its apply then needs you to tick, in its dialog, that you apply it without an entity diff.

Applying a release is possible only once its changes have been shown in this tab.

## Applying a release

**Apply…**, in the **Changes** tab, opens a dialog that names the release, or the release that a rollback goes back to, or the working draft, counts its changes, and lists the files in `res://storycreep/` that were changed by hand and that applying it overwrites, with **Back up the files that the apply overwrites first**, on at first, which copies them to `user://storycreep/backup/<time>/`, whose path the tab then shows. The addon never removes a backup. Nothing is written until you click the dialog's button: **Apply release …**, **Roll back to release …**, or **Apply the working draft**.

The apply writes every file of the release, or none: it moves nothing until it has written its plan into `res://storycreep/.apply/`, which Godot neither imports nor exports and Git never commits, moves each file that it replaces or removes aside there and back first, to find a file that another program holds open before it changes anything, writes `storycreep.json` last, and removes `.apply/` once it is done. It removes only the files that `storycreep.json` lists and the release does not: `connection.json` and every file that the addon did not write stay. The editor then scans the project's files, and the game's files hold the release, which the addon records in `user://storycreep/index.jsonl`.

If the editor stops during an apply, the addon finishes it, or undoes it, as it starts again, before anything else, from what `.apply/` and the files hold. If it cannot, as when a file was changed during the apply, it changes nothing more, and the dock says so above its tabs, with **Retry recovery**, and **Repair** where `storycreep.json` pins a release; **Apply** stays disabled until the recovery ends. **Repair** copies what `.apply/` holds to a new backup in `user://storycreep/backup/<time>/.apply/`, removes it, and writes the release that `storycreep.json` pins again, as the **Status** tab's Repair does. Do what it says, and retry it. A file that it names that was changed during the apply holds that change, so copy it elsewhere first if you want it, then put back the file that was there before the apply, as from your version control or from the backup, or remove it where the apply added it; version control alone does not put back a file that was changed by hand and not committed before the apply, nor remove one that the apply added. A file that it names in `.apply/`, which version control ignores, must be moved out of it. Where the files do not match `storycreep.json`, restore `res://storycreep/` from your version control. Each checkout of a game recovers its own apply alone.

## Status

The **Status** tab shows what the game's files in `res://storycreep/` are, as `storycreep.json` records them, as "res://storycreep/ holds release 1.4.0 of Harbour", and the cache: how many releases it holds, of how many projects, their size, and where it is.

- **Validate** checks the game's files, in the background, with **Cancel**, and changes nothing. It names each file that is missing, or is not the one that `storycreep.json` records, as one changed by hand or cut short, or that the format's schemas refuse, or that names what the other files do not have, or a version of the format, a construct, or a function that the addon does not know. It also lists the files in `res://storycreep/` that `storycreep.json` does not list, which no pull touches, and each export preset that would leave the game's JSON out of the game that it exports (see [Exporting a game](#exporting-a-game)). While an apply waits for its recovery, Validate fails until the recovery ends, or a repair sets that apply's `.apply/` aside.
- **Repair** writes the release that `storycreep.json` pins again, over every file of it that is missing or changed: from the cache, or else downloaded from the instance, for which the connection must be of the files' project; once the download ends, the tab says so, and you click **Repair** again. A dialog names the release and lists the files that it overwrites that were changed by hand, with **Back up the files that the apply overwrites first**, on at first; the repair runs only once you click its **Repair release …**, and Validate then runs again. Repair needs a release to re-pull: before the first pull, or where `storycreep.json` cannot be read, review and apply a release in the **Releases** tab instead, or restore `storycreep.json` from your version control; for the working draft, which no instance gives again as it was, pull the working draft again, or apply a release.
- **Pin** writes the release that the game holds into `res://storycreep/connection.json` as its policy pin, `"pinnedVersion": "1.4.0"`, so that Validate fails once the game holds any other release, or the working draft; **Unpin** removes it. Pin is disabled while the game holds the working draft, which has no version to pin. A `connection.json` that names `pinnedVersion` but is not JSON, as one that a merge left conflict markers in, fails Validate until it is restored. The **Apply** dialog says when what it applies is not the release that the pin names.

- **Releases kept of each project** sets how many releases of each project the cache keeps, 10 unless you change it, in your own editor settings. The cache removes the others, those downloaded longest ago first, but never the release that the game's files pin, nor the one whose changes you review.
- **Clear cache** removes every release that the cache holds. The game never needs the cache, so nothing in the game changes: a review downloads a release again.

## The game's repository

A review compares the files in `res://storycreep/` with the hashes that `storycreep.json` records of them, byte for byte, so the game's repository must keep them as they were pulled. On Windows, Git's `core.autocrlf` changes the line endings of text files as it checks them out, and a review would then list each of them as changed by hand. To keep them as they are, add this line to a `.gitattributes` file beside `project.godot`, and check the files out again:

```text
storycreep/** -text
```

## Pulling in a CI build

A CI job pulls a release without the editor, with this command, in the directory of `project.godot`:

```sh
godot --headless --script addons/storycreep/cli/pull.gd -- --version=1.4.0 --token-env=STORYCREEP_TOKEN
```

- `--version` is the version of the release to pull, of the project that `res://storycreep/connection.json` names (see [Connecting to Storycreep](#connecting-to-storycreep)). Where that file has a policy pin, `"pinnedVersion": "1.4.0"`, the pull refuses any other version.
- `--token-env` is the name of the environment variable that holds the API token, a token with the scope `snapshot:read`. The pull reads the token from there alone, and refuses a command that holds a token itself, since every user of a machine can list the commands that run on it. It neither prints nor keeps the token.

Write each as `--name=value`, after the `--`: Godot takes what comes before it as arguments of its own, and answers a `--version 1.4.0` there with its own version and the exit code 0, without a pull.

The pull never asks anything, and its exit code says how it ended:

| Exit code | Meaning |
| --- | --- |
| 0 | The files in `res://storycreep/` are the release's, and pass Validate. |
| 1 | The pull failed, or was refused. It says why, and the job can run it again once that is fixed. The files are as they were, but where it says that an earlier apply was recovered, or that this one could not be undone, or, with the new release already in `res://storycreep/`, that Validate found problems, or that the apply's working folder, `.apply/`, could not be removed. |
| 2 | The command is wrong: an argument is missing or unknown, or the environment variable holds no API token. Nothing was downloaded or written. |

On Windows, run the `_console.exe` executable of Godot's download, as `Godot_v4.7.2-stable_win64_console.exe`, with the other one beside it, which it starts. PowerShell, which GitHub Actions runs a step with there, neither waits for the other one nor gets its exit code, so the step would succeed before the pull has ended, and whatever it ends with.

On macOS, Godot 4.7, among other versions, exits with 0 where it finds no script at the path that it is given, as in a checkout without the addon. Start the step there with `test -f addons/storycreep/cli/pull.gd &&`, so that it fails.

It checks every file that it downloads against the hash that the release records, and applies them all or none, as the dock does. The same version gives the same files each time, byte for byte, until the instance or the addon is updated to a newer version of the game data format. Files that are the release's already are left as they are, so the pull works both where the game's repository holds the pulled files and where it holds `connection.json` alone. It writes over no file that was changed by hand, or that no pull wrote: it names each, and exits with 1. In a repository without the `.gitattributes` line of [The game's repository](#the-games-repository), those may be every file, on Windows. `storycreep.json`, which every pull writes, need only be a manifest that the addon reads. Plain HTTP works only with an instance on the machine or its local network.

Over HTTPS, the pull trusts the authorities that the machine's operating system trusts, and does not read the editor's setting `network/tls/editor_tls_certificates`. For an instance whose certificate is of an authority of your own, as Caddy's local one, add that authority's root certificate to those of the machine that runs the job, or name a file of the roots to trust instead in the project setting `network/tls/certificate_bundle_override`, which the game that you export then trusts instead too.

Run it before the job imports or exports the project; it needs neither. In a GitHub Actions workflow, with the token in the repository's secrets:

```yaml
- name: Pull the narrative
  env:
    STORYCREEP_TOKEN: ${{ secrets.STORYCREEP_TOKEN }}
  run: godot --headless --script addons/storycreep/cli/pull.gd -- --version=1.4.0 --token-env=STORYCREEP_TOKEN
```

Godot starts the game's autoloads with every script that it runs so, and prints their errors, as of a class that it knows only once the project is imported. They do not stop the pull, but an autoload that quits the game ends it with the exit code 1, and one that never returns, as one that waits in a loop for a window, holds it. A pull that takes longer than 15 minutes ends with the exit code 1, but not one that an autoload holds so, so give the job a time limit of its own, as `timeout-minutes` in GitHub Actions.

## Running the narrative

A game runs its narrative with the addon's runtime, in `runtime/`. `StorycreepProject.load()` loads the files in `res://storycreep/`: the manifest and the project's files at once, and a board's file the first time that the game asks for the board with `get_board()`, so that a large project costs what the boards that the game enters cost. Each file is checked as it is read, and `load()` returns `null`, and `get_board()` `{}`, with why, rather than a narrative that the runtime cannot run: one of a version of the game data format, or of the expression language, that the addon does not read, as after a pull with a newer addon, or a file that is not one of the format, which Validate names too. A file changed by hand that is still one of the format loads, and Validate lists it as changed.

```gdscript
var error := {}
var project := StorycreepProject.load("res://storycreep/", error)
if project == null:
	push_error(error.message)
```

`StorycreepRuntime.load_project()` loads the same files, and reports a load that fails with its `runtime_error` signal. While the game holds the working draft, each load prints a warning, and `is_draft` says so, as for a debug badge. The runtime never writes a file, and reads the narrative alike in the editor and in an exported game.

`StorycreepRuntime` is a node that runs the narrative: add it to a scene, load the project, and start the flow, which comes to rest at a node that awaits a choice, or at one where it ends. A game shows the node's text and speaker, offers its choices, and takes the one that the player picks; the runtime runs the scripts and evaluates the conditions as the flow passes, and signals each step.

```gdscript
@onready var story: StorycreepRuntime = $StorycreepRuntime

func _ready() -> void:
	story.node_ready.connect(_show)
	story.flow_ended.connect(func(reason): print("The end: ", reason))
	if story.load_project() == OK:
		story.start()

func _show(node: StorycreepNode) -> void:
	$Speaker.text = node.speaker.get("name", "")
	$Text.text = node.bbcode()                 # a RichTextLabel with BBCode enabled
	for button in $Choices.get_children():     # the choices of the node before
		$Choices.remove_child(button)          # at once, as queue_free() waits for the frame's end
		button.queue_free()
	for choice in story.get_choices():
		var button := Button.new()
		button.text = choice.text()
		if button.text == "":                  # a connection without a label
			button.text = "Continue"
		button.pressed.connect(story.choose.bind(choice.id))
		$Choices.add_child(button)
```

Storycreep's repository holds an example game that does this, and saves and loads the narrative's state, in `godot/example`: a dialogue UI that plays the sample project, *The Lighthouse Keeper*, with no configuration.

`advance()` takes the one connection that leaves a node without a condition, where `can_advance()` says so. `get_variable()` and `set_variable()` read and set a variable by its key, a board-scoped one with its board's slug, or by its ID, which survives a rename in Storycreep; `get_attribute()` and `set_attribute()` a component's attribute alike. `save_state()` returns the narrative's state as a `Dictionary` that the game saves as it likes, and `load_state()` takes it back; `var_to_bytes()` and `FileAccess.store_var()` keep each of its floats, which Godot's JSON may not: `JSON.stringify` writes 14 significant digits unless its `full_precision` is set, and `JSON.parse_string` reads some decimals of 17 digits as a double next to theirs. A handler of a signal may call `advance()`, `choose()`, `start()`, or another call that moves the flow or loads a project or a state: it runs once the call that emitted the signal has ended, each such call once the one before it has ended, however many follow one another. `save_state()` saves the flow at rest: in a handler that runs before the flow comes to rest, as `node_entered`'s, it returns the state before the call, without what the call has changed so far.

`load_state()` takes a state saved against the release that the game runs, or against an earlier release or draft of the project, as a player's save from before the game's update (PRD §8.5). What the project has changed since is read by IDs, never by keys, so that a rename keeps every value, and its result, which `state_loaded` carries too, lists what it could not keep: `dropped`, the values of variables and runtime attributes deleted since, or of attributes no longer runtime, and the visit counts of nodes deleted since, or of jumpers, which the flow never enters; `defaulted`, those added since, which take their values in the release; and `retyped`, those whose saved values their types no longer read, which take them too; each by its variable's ID, by `cmp_…/atr_…` of an attribute, or by its node's ID. Where the flow can no longer be at the state's node, it starts at the entry of its board, or of the project, as `start()` would, or nowhere, where the project has no entry, and `cursor_fallback` says which. A state's node where the flow can still await a choice keeps the flow there even where none of its choices' conditions holds any longer, with no choices, so that a game that finds none after a load may `goto()` or `reset()`. A state of another project is refused unless `allow_cross_project` is set, which reads it by its entities' IDs, so that a project duplicated in Storycreep, whose entities have new IDs, keeps none of the values of a state of the original. To find the nodes of the visit counts of a state of another release, or of a draft, `load_state()` reads the files of the boards that the flow has not read yet, in the order of the boards index, until it has found them, and keeps none of them; it keeps a count that only a board whose file does not load may hold, and refuses a state whose node is on such a board; and it takes those of a state of the release that it runs to be the release's. A problem, as a division by zero or a key that names no variable, is reported with `runtime_error`, and the flow goes on, or halts in `strict_mode`, as [Runtime errors](#runtime-errors) says. `get_choices_debug()` lists every choice of the node, those that a failing condition hides among them, with the condition, as a debug overlay shows them.

### Host functions

A project may declare functions of the game's own, which its conditions and scripts call as they call a built-in: `has_item("rope")`, say. The game registers each with `register_function()`, before the flow starts:

```gdscript
func _ready() -> void:
	story.register_function("has_item", _has_item)
	story.register_function("play_sound", $Sounds.play_named)
	if story.load_project() == OK:
		story.start()


func _has_item(item: String) -> bool:
	return item in inventory
```

`StorycreepProject.list_functions()` lists what the project declares: each function's `name`, its `parameters`, each a `name` and a `type`, the type that it `returns`, whether it is `pure`, and its `description`, if it has one. A call passes a `bool`, an `int`, a `float`, or a `String` for each parameter, as its type says, and takes back a value of the function's type, an `int` for a `float` and a whole `float` for an `int` too. A script may call a function that is not pure as a statement of its own, whose value is dropped, so that a function that is only called so may return nothing. The function must take as many arguments as the project declares, of their types: one that does not is not called, and is reported, as below.

The function runs within the call that moves the flow, and as often as an expression is evaluated, so it should be quick, and it cannot `await`: it would return no value. Conditions call only pure functions, those whose calls change nothing, and give the same value for the same arguments until the game changes: a function that rolls dice is not pure. What the game registered stays registered as the flow is reset, or another project or a state is loaded, and is no part of a saved state; `register_function(name, Callable())` removes it. A call of a function that is not registered never aborts the game: it is reported, as below, and gives the zero value of the function's type.

### Runtime errors

A problem as the narrative runs never aborts the game. The runtime reports it with the `runtime_error` signal, of its code, a message, and its context, each time that it happens, and goes on with the fallback that the table gives. In `strict_mode`, which a debug build has by default, the call that reported it still runs to its end with that fallback, so that the state after it is the same in either mode, and then the flow halts, so that the problem is noticed: until `start()`, `reset()`, or a `load_state()` that loads its state, each `choose()`, `advance()`, and `goto()` reports `flow_halted` and does nothing, and `is_halted()` is true, though `strict_mode` is turned off meanwhile. Reading and setting a variable or an attribute, and `save_state()`, still work. A `load_project()` drops the flow, and its halt with it; one that fails, and a call made before a project is loaded, leave no flow to halt.

Each error is printed too, with `push_error`, in either mode, but once: the first time that its code is reported at its place, which is what its context names, as the board, node, entity, and field of an expression, the jumper or the branch that the flow was at, the file that a load refused, or what a call was given, but not the value that `type_mismatch` refuses, or that `function_result_invalid` got. A game that calls `get_variable()` of a key that the narrative no longer has each frame prints its error once, though `runtime_error` reports it each time. A runtime keeps the places that it printed for its whole life, whatever it loads, and the message is no part of one: an error of a code and a context that it printed, as after a load of another snapshot, is not printed again, though its message differs. A runtime prints 100 errors at most, and then a notice that it prints no more.

The codes stay as they are, so that a game may match on them, and `StorycreepRuntime.ERROR_CODES` lists them:

| Code | Reported when | What the runtime does |
| --- | --- | --- |
| `division_by_zero` | An expression divides by zero, with `/` or `%`. | The operation gives `0`, or `0.0` of a `float`, and the evaluation goes on with it: `7 / 0 + 5` is `5`. |
| `integer_overflow` | An `int` result, or `to_int()` of a string, is beyond ±(2^53 − 1). | The operation gives `0`, and the evaluation goes on. |
| `float_not_finite` | A `float` result, or `to_float()` of a string, is infinite or not a number. | The operation gives `0.0`, and the evaluation goes on. |
| `string_too_long` | `+` builds a string of more than 4,096 characters. | The operation gives `""`, and the evaluation goes on. |
| `conversion_failed` | `to_int()` or `to_float()` is given a string that is not a number as it reads one, as `to_int("1.5")` or `to_float(" 2")`. | It gives `0`, or `0.0` of `to_float()`, and the evaluation goes on. |
| `step_budget_exceeded` | An expression takes more than 10,000 evaluation steps, which no expression that Storycreep publishes comes near. | The evaluation stops: a condition is false, and the statement of a script that the step is in, and those after it, have no effect. |
| `function_unregistered` | An expression calls a [host function](#host-functions) of which the game registered nothing, or whose object was freed. | The call gives the zero value of the function's type, `false`, `0`, `0.0`, or `""`, and the evaluation goes on. |
| `function_result_invalid` | A registered function gives no value of the function's type, as another type's or none, or does not take the arguments. Of a call that is a script's statement, whose value is dropped, only the latter is reported. | As for `function_unregistered`. A function that does not take the arguments is not called. |
| `jumper_broken` | The flow comes to a jumper without a target, which only the working draft has, or to one that leads to another jumper. | A connection to it is not taken, and the flow ends at the node that the connection leaves, as a dead end, after that node's on-exit. A `start()`, `goto()`, or `reset()` of it moves the flow nowhere. |
| `flow_loop` | One call passes through 100 branches, as a cycle of branches whose conditions always hold would without end. | The flow ends at the branch, as a dead end. |
| `unknown_node` | `start()`, `goto()`, or `reset()` names a board or a node that the snapshot does not have, a node of another board than the one named, a board without an entry node, or a project without an entry; a jumper leads to a node that its board does not have; or a call that moves the flow is made before a project is loaded. | The call moves the flow nowhere. At a jumper, the flow does as at a jumper without a target. |
| `invalid_choice` | `choose()` is given a connection that is not one of the current choices, or is called while the flow awaits none. | Nothing changes. |
| `cannot_advance` | `advance()` is called while `can_advance()` is false. | Nothing changes. |
| `flow_halted` | `choose()`, `advance()`, or `goto()` is called while strict mode has halted the flow, which stays halted until `start()`, `reset()`, or a `load_state()` that loads its state, though `strict_mode` is turned off meanwhile. | Nothing changes. |
| `schema_unsupported` | `load_project()` is given a snapshot of a version of the format that the addon does not read, as after a pull with a newer addon. | Nothing is loaded, and the project loaded before is gone: `load_project()` returns `ERR_FILE_UNRECOGNIZED`. |
| `ast_unsupported` | `load_project()` is given a snapshot whose expressions need a newer version of the expression language than the addon's. | As for `schema_unsupported`. |
| `unknown_construct` | A file of the snapshot holds a type, a kind, or an operator that the format does not have, or a call of a function that neither the language has nor the project declares. | As for `schema_invalid`. |
| `schema_invalid` | A file of the snapshot is not one of the format, as one changed by hand may be. | Nothing is loaded, and the project loaded before is gone: `load_project()` returns `ERR_INVALID_DATA`. A board's file is read the first time that the flow needs the board, and then the flow does as at a jumper without a target. |
| `file_unreadable` | A file of the snapshot is not there, or cannot be read. | As for `schema_invalid`, but that `load_project()` returns `ERR_FILE_CANT_READ`. |
| `unknown_variable` | `get_variable()` or `set_variable()` names no variable of the scope that it names, as a key that a rename in Storycreep changed. | `get_variable()` returns `null`, and `set_variable()` writes nothing. |
| `unknown_attribute` | `get_attribute()` or `set_attribute()` names no attribute of a component of the snapshot. | `get_attribute()` returns `null`, and `set_attribute()` writes nothing. |
| `attribute_not_runtime` | `set_attribute()` names a static attribute, which the flow does not change. | It writes nothing. |
| `type_mismatch` | `set_variable()` or `set_attribute()` is given a value that is not of the declared type. | It writes nothing. |
| `state_version_unsupported` | `load_state()` is given a state that a newer runtime saved. | It loads nothing, and returns a result whose `ok` is false. |

## Exporting a game

A game needs only the addon's `runtime/` directory. To leave the editor plugin and the [headless pull](#pulling-in-a-ci-build) out of an exported game, add these patterns to the **Exclude** filter of each export preset, under **Resources**:

```text
addons/storycreep/plugin.gd, addons/storycreep/editor/*, addons/storycreep/cli/*
```

The game reads its narrative from the JSON files in `res://storycreep/`, which an export preset of **Export all resources in the project** keeps. A preset that exports selected scenes or resources keeps them only once its **Filters to export non-resource files/folders**, under **Resources**, names them:

```text
storycreep/*.json
```

Keep them out of its **Filters to exclude files/folders from project**, too. Validate, in the **Status** tab, names each preset that would leave one of them out.

## Licence

The addon is licensed under the [MIT License](LICENSE), so that games that include it carry no other obligations. The rest of Storycreep is licensed under the AGPL-3.0-only.
