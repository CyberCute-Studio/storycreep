---
title: Make your first game
description: A tutorial from nothing to a running Godot scene. Write a short story with a choice that has to be earned, publish it, pull it into a new Godot project, build the scene that plays it, and change the story.
section: start
order: 15
---

This tutorial takes you from nothing to a small game that runs in Godot. You write a short story in Storycreep, about a ferry that costs more coins than the player has, publish it, pull it into a new Godot project, and build a scene that shows its lines and offers its choices. At the end, you change the story, and the game follows. It gives every step, and expects you to know neither Storycreep nor Godot.

To look around before you install anything, open the [demo](/docs/getting-started#try-the-demo), which needs no account.

## What you need

- Storycreep, running on your computer, with you signed in: the five steps of [Run Storycreep](/docs/getting-started#run-storycreep) do that. An instance that somebody else runs works too, if you may make a project there: its address then takes the place of `http://localhost:7777` below.
- Godot, from version 4.3 to 4.7, which you download from [godotengine.org](https://godotengine.org/download). The standard version is enough, without .NET.

## Make the project

1. On your workspace's **Projects** page, choose **New project**, enter `The Night Ferry` as its **Name**, and choose **Create the project**, which opens it.
2. In the project's navigation, choose **Component types**, and then **New type**. Enter `Character` as its **Name**, and choose **Create the type**.
3. Choose **Components**, and then **New component**. Enter `Mira` as its **Name**, choose `Character` as its **Type**, and choose **Create the component**. Mira runs the ferry, and speaks in the story.
4. Choose **Variables**, and then **New variable**. Enter `coins` as its **Key**, choose `whole number (int)` as its **Type**, enter `3` as its **Default**, and choose **Create the variable**. The player starts with 3 coins.

## Write the scene

The story has one board, with four lines:

| Title | Kind | Text |
| --- | --- | --- |
| Mira waits | Dialogue | Ten coins for the crossing, and not one less. |
| Under the pier | Narration | A purse lies in the mud, with eight coins in it. |
| The crossing | Narration | The boat noses out into the fog. |
| Home | Narration | You walk home along the dark shore. |

1. Choose **Boards**, and then **New board**. Enter `The Landing` as its name, choose **Create the board**, and open it from the list.
2. Click an empty place of the board, which then takes the keys that you press. Press **E**, which adds an element, a line of the story, and then Enter, which opens its text. Type the text of *Mira waits*, and choose **Save the text**.
3. Choose **Inspector**, above the board, which opens it. Enter the line's **Title**, choose its **Kind**, and choose Mira as its **Speaker**. Then choose **Save the node**.
4. Add the three others in the same way, each with a click on an empty place of the board, and then **E**. They are narration, so they have no speaker. *The crossing* and *Home* end the story, so tick **The flow ends here** on both before you save them. The Inspector stays open, and shows whatever is selected.
5. Each new line covers a part of the one before it. Choose **Tidy**, above the board, and then **Tidy the board**, which lays them out side by side, and then **Fit to content**, which shows them all.
6. Click *Under the pier*, which selects it, and in the Inspector, under **Scripts**, enter `coins += 8` as **On enter**, and choose **Save the scripts**. The script runs as the player gets there, and gives them the coins of the purse.

The lines are not connected yet. A connection from one line to another is a choice of the player's:

| From | To | Label | Condition | On traverse |
| --- | --- | --- | --- | --- |
| Mira waits | The crossing | Pay Mira | `coins >= 10` | `coins -= 10` |
| Mira waits | Under the pier | Look under the pier | `coins < 10` | |
| Mira waits | Home | Walk home | | |
| Under the pier | Mira waits | Go back to Mira | | |

7. For each row, click the line that it is from, and press **C**. Choose the line that it goes to in **Connect to**, and choose **Connect**. The Inspector now lists the connection, last under **Connections**, with no label yet: choose **Edit** beside it. Enter its **Label**, and its **Condition** and its **On traverse** script where the table has them, and choose **Save the connection**.
8. Click *Mira waits*, and in the Inspector, under **Entry**, choose **Make it the board's entry**, and then **Make it the project's entry**. The story now starts there, on the board and in the game.

The condition is what gates the choice: *Pay Mira* is offered only to a player who has ten coins, and its script takes them.

## Play it

Click an empty place of the board, so that nothing is selected, and press **P**. The **Play** panel shows Mira's line, and offers *Look under the pier* and *Walk home*, but not *Pay Mira*, as the player has 3 coins, which the panel's **Values** show.

Choose *Look under the pier*, and *Go back to Mira*. The player has 11 coins now, so *Pay Mira* is there. Choose it, and the ferry leaves. **Stop** ends play.

## Publish it

A game plays a release, which never changes, rather than the draft that you go on writing.

1. Choose **Releases** in the project's navigation, and then **Publish**. The dialog checks the project, and finds no errors and no warnings. If it finds any, one of the steps above went differently: the dialog lists them, each with what it is about, so that you can correct them, and then publish. Errors block publishing, and **Open the project's validation** shows them. Warnings do not, but ask you to tick that you have read them.
2. Keep the **Version**, `0.1.0`, enter a **Changelog note**, such as `The first scene`, and choose **Publish**.
3. Wait until the release is listed as **Ready**.

## Start a Godot project

1. In Godot's Project Manager, create a new project, with any name, in an empty folder. The editor opens it.
2. Download `storycreep-godot-<version>.zip` from the newest release named "Storycreep for Godot" on [GitHub](https://github.com/CyberCute-Studio/storycreep/releases), and unpack it. It holds a folder of the same name, with an `addons` folder in it: copy the `addons` folder into your project's folder, beside `project.godot`, and go back to the editor, which finds it. [The Godot addon](/docs/godot#installing) has the other ways to install it.
3. Open **Project → Project Settings → Plugins**, and tick the box of Storycreep, under **Enabled**. A **Storycreep** panel joins the others at the bottom of the editor.

## Pull the release

1. In your browser, choose **Storycreep**, at the top of the page, which leads to your **Projects**, and open *The Night Ferry*. Copy the page's address, such as `http://localhost:7777/app/projects/prj_…`.
2. In Godot, open the **Storycreep** panel, on its **Connection** tab. Paste the address as the **Instance URL**, and choose **Save to connection.json**. The address names the project too. Over plain HTTP, the addon connects only to an address of your machine or your local network, as `http://localhost:7777`, unless you allow plain HTTP to the instance on the same tab.
3. Godot fetches the release with an API token, which stands in for your password. In your browser, choose your name, at the top of the page, which opens your **Account**, and then **API tokens**. If you are a member of more than one workspace, choose the project's as the **Workspace**. Choose **Make a token**, enter `Godot` as its **Name**, leave `snapshot:read` ticked, which reads releases and nothing else, and choose **Make the token**.
4. **Copy** the token, which starts with `scp_`. It is shown only this once, so paste it in Godot, in the field below **Save to connection.json**, before you choose **Done** in the browser.
5. In Godot, choose **Save for this project**. The token stays in your editor's settings, and never goes into the game's files. Then choose **Test connection**. It says that you are connected to the project The Night Ferry, or what is wrong.
6. On the **Releases** tab, choose **Refresh**, select `0.1.0`, and choose **Review changes**. The **Changes** tab lists what the release brings, which for the first one is everything.
7. Choose **Apply…**, and then **Apply release 0.1.0**. The story is now in the game, in `res://storycreep/`.

## Build the scene

1. In the **Scene** dock, choose **User Interface**. It makes a node named *Control*: rename it to `Main`, with F2, or Enter on a Mac.
2. Add five nodes, each with a type, inside the one that the table says. To add one, select the node that it goes inside, press Ctrl+A, or ⌘A, or the plus button above the scene's tree, search for the type, and choose **Create**. Then rename it in the same way:

   | Name | Type | Inside |
   | --- | --- | --- |
   | `Story` | `StorycreepRuntime` | `Main` |
   | `Lines` | `VBoxContainer` | `Main` |
   | `Speaker` | `Label` | `Lines` |
   | `Text` | `RichTextLabel` | `Lines` |
   | `Choices` | `VBoxContainer` | `Lines` |

   `Story` runs the narrative, and the others show it.
3. Select `Lines`, and in the toolbar above the scene, open the anchor presets, and choose **Full Rect**, so that it fills the window.
4. Select `Text`, and in the Inspector, at the right, tick **BBCode Enabled**, which shows bold and italic text as you wrote it, and **Fit Content**, which makes it as tall as its text.
5. Select `Main`, and attach a new script to it, with the button of a scroll with a plus above the scene's tree. Keep the path that the dialog proposes, `res://main.gd`, choose **Create**, and replace what the script holds with this:

   ```gdscript
   extends Control

   @onready var story: StorycreepRuntime = $Story
   @onready var speaker: Label = $Lines/Speaker
   @onready var text: RichTextLabel = $Lines/Text
   @onready var choices: VBoxContainer = $Lines/Choices


   func _ready() -> void:
   	story.node_ready.connect(_show)
   	if story.load_project() == OK:
   		story.start()


   # Shows a line of the story, who says it, and a button for each choice.
   func _show(node: StorycreepNode) -> void:
   	speaker.text = node.speaker.get("name", "")
   	text.text = node.bbcode()
   	# The old buttons go at once, not at the end of the frame, so that no
   	# second click in it takes a choice that the story no longer offers.
   	for button in choices.get_children():
   		choices.remove_child(button)
   		button.queue_free()
   	for choice in story.get_choices():
   		# A connection without a label reads as Continue, as in play mode.
   		var label: String = choice.text()
   		_add_button(label if label != "" else "Continue", story.choose.bind(choice.id))
   	if story.get_choices().is_empty():
   		_add_button("Play again", story.reset)


   func _add_button(label: String, action: Callable) -> void:
   	var button := Button.new()
   	button.text = label
   	button.pressed.connect(action)
   	choices.add_child(button)
   ```

6. Save the scene with Ctrl+S, or ⌘S, as `main.tscn`.

The runtime does the rest: it reads the story, runs its scripts, decides which choices hold, and says with `node_ready` that there is a line to show.

## Run the game

Press F5, or ⌘B on a Mac. The first time, Godot asks for the project's main scene: choose **Select Current**.

The game shows Mira's line, and the same two choices as play mode did. Find the purse, go back, and pay her. The boat leaves, and **Play again** starts the story over, with 3 coins.

## Change the story

Writers go on writing while the game stays at the release that it has, until you pull the next one.

1. In your browser, choose **Storycreep**, at the top of the page, and open *The Night Ferry*. Open *The Landing* from **Boards**, click *Home*, and press Enter. Add a sentence to the end of its text, `Behind you, a bell rings once.`, and choose **Save the text**.
2. On **Releases**, choose **Publish** again. Keep the **Version** that it proposes, enter a **Changelog note**, and choose **Publish**.
3. In Godot, on the **Releases** tab of the **Storycreep** panel, choose **Refresh**, select the new release, and choose **Review changes**. The **Changes** tab lists one change, on *The Landing*: open that row, and select *Home*, to see the words that were added.
4. Choose **Apply…**, confirm it, and run the game again. Walk home, and the bell rings.

If you do not like what a release brought, **Roll back to…**, on the **Releases** tab, lists those that the game had before: choose one, and then **Apply…**, as for a new one.

## Where to go next

- [The narrative model](/docs/narrative-model) describes the other parts of a story: branches, jumpers between boards, and attributes, such as how much a character trusts the player.
- [Writing tools](/docs/writing-tools) shows how to keep a large board readable, and how to find out why a line is never reached.
- [The Godot addon](/docs/godot) describes the runtime in full: saving and loading, functions of your game that the story calls, exporting the game, and pulling releases in a CI build.
- [Releases and playtests](/docs/releases-and-playtests) shows how to let somebody play a release in the browser, without an account and without Godot.
