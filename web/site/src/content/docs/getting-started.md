---
title: Getting started
description: Run Storycreep with Docker Compose, set it up, open the sample project, try it in play mode, write a conversation, publish a first release, and pull it into a Godot game.
section: start
order: 10
---

Storycreep is a tool for writing branching dialogue and narrative for games. Writers lay a story out as nodes on boards, gate its choices with conditions, and keep its state in typed variables and in the attributes of its characters and items. A game reads a published release of the project, with the Godot addon or the JSON files of the published format.

This page takes you from nothing to a first release in a game. If you would rather make a small game step by step, [Make your first game](/docs/first-game) is a tutorial that ends with a running Godot scene.

## Try the demo

To look around before you install anything, open the [demo](/demo): the sample project in the real editor, in your browser, without an account. Write lines and connect them, gate a choice with a condition, play the story, and see what the validation and the dependency view say of it. What needs a server, such as publishing, comments, and images, is disabled there, and says why.

The demo stays in your browser, and is never sent anywhere. Closing the tab ends it. After a reload, **Resume where you left off** goes on with your changes, and **Start over** opens the sample project afresh. To remove the demo from your browser at once, choose **Start over…** in its banner, and then **Delete and leave**. What a demo leaves behind where you only closed its tab is deleted when you next open the demo, or Storycreep at the same address, in that browser, a day or more later.

## Run Storycreep

Storycreep is one container image and a PostgreSQL database. On a machine with Docker Engine 25 or newer and Docker Compose 2.20.2 or newer:

1. Download [`docker-compose.yml`](../../../../../deploy/docker-compose.yml) and [`.env.example`](../../../../../deploy/.env.example) into a directory of their own, and copy `.env.example` to `.env`.
2. Set `POSTGRES_PASSWORD` in `.env`. `openssl rand -hex 32` makes a good one.
3. Start it, in that directory:

   ```sh
   docker compose up -d
   ```

4. Once `docker compose ps` shows both services as `healthy`, print the setup code, which the server writes to its log until setup is complete:

   ```sh
   docker compose logs app | grep setup_code
   ```

   In PowerShell, `docker compose logs app | Select-String setup_code` does the same.

5. Open <http://localhost:7777>, which shows **Set up Storycreep**. Enter the **Setup code**, your name, email address, and a password of at least 12 characters, twice, and a **Workspace name**, and choose **Complete setup**. It creates your account, which administers the instance, and your workspace, and signs you in.

The instance answers on this machine alone. To let other people, and other machines, reach it, serve it over HTTPS, as [Serving over HTTPS](/docs/self-hosting#serving-over-https) says: with Caddy, which the published files run for you, it takes two more files and two settings. [Self-hosting](/docs/self-hosting) has the rest: email, uploaded files, backups, and upgrades.

## Open the sample project

Your workspace's **Projects** page offers **Open the sample project**, after **New project** and **Import project**. It adds *The Lighthouse Keeper*, a short story on three boards, *Harbour Intro*, where it starts, *Elara — First Meeting*, and *Harbourmaster*, with variables, characters, conditions, and scripts, and opens it. Keep it as a place to try things: you can open it again for a fresh copy.

A project's pages are in its navigation: its **Boards**, **Variables**, **Components**, such as its characters, **Validation**, and **Releases**, among others. Open *Harbour Intro* from **Boards**.

## Try it in play mode

On a board, click an empty place, so that the board takes the keys that you press, and press **P**, or choose **Play from the board's entry node** in the menu of an empty place of the board, which a right-click, a long press, or, with nothing selected, Shift+F10 opens, to walk the story as a game would. The **Play** panel shows each line, offers the choices whose conditions hold, as buttons, or **Continue** where a line has one unlabelled way on, runs the scripts, and follows jumpers across boards. Its **Values** show every variable and runtime attribute, and change them, so that you can try a branch without replaying the story to reach it. **Step back** undoes a choice, **Restart** starts again, and **Stop**, or Shift+P on the board, ends play.

To play from another node, select it and press **P**, or choose **Play from here** in its menu.

## Write a conversation

On **Boards**, choose **New board**, give it a name, and choose **Create the board**. Open it from the list. On the board:

- **Add** adds a node, as **E**, **B**, and **J** do once you have clicked an empty place of the board: an **Element**, a line of the story, a **Branch**, which picks the way on by its conditions, or a **Jumper**, which goes on at a node of another board, or of the same one.
- Double-click an element, or select it and press Enter, to write its text, then choose **Save the text**. The **Inspector**, which its button above the board opens, or **I** once you have clicked the node, sets the node's **Title**, an element's **Kind**, **Dialogue** or **Narration**, and a line of dialogue's **Speaker**, a component of the project; tick **The flow ends here** on an element that the story ends at, and choose **Save the node**.
- Drag the handle on the right edge of a selected element onto another node to connect them, or onto an empty place, and choose the kind of node to create there and connect it. Or select the element on the board and press **C**, which opens the Inspector's **Connect to**, where you choose the node, and **Connect** connects them.
- The connections that leave an element are the player's choices. Select one and press Enter to open it in the Inspector: its **Label** is the text that the player picks, its **Condition** says when the choice is offered, as `coins >= 10`, and its **On traverse** script changes the state as the player takes it, as `coins -= 10`. Choose **Save the connection**.

**Variables**, in the project's navigation, makes the variables that conditions and scripts use: **New variable**, with a **Key**, a **Type**, and a **Default**; choose **Create the variable**. [The narrative model](/docs/narrative-model) explains each part of a project, and [the expression language](/docs/reference/expression-language) what conditions and scripts can say.

Click an empty place of a board and press **?** for its keyboard shortcuts, or press Ctrl+K, or ⌘K, for every command of the page, by its name. **Script**, beside the board's name, shows the board as a screenplay, which you can read and edit with the keyboard alone.

A new board has no entry node, where its flow starts. Open the menu of its first node, with a right-click, a long press, or, with the node selected, Shift+F10, and choose **Make it the board's entry**, or select the node and choose the same under **Entry** in the Inspector. The node's type then says **Board entry**, on its card and in the script view, and from then on **P**, with nothing selected, plays the board from there, as a game does that starts the board without naming a node.

## Check the project

**Validation** lists what is wrong with the project as you write: errors, such as a condition that names a variable that no longer exists, which block publishing, and warnings and infos, such as a node that no flow reaches, which you can **Mute** where they are intended. The sample project has one warning on purpose: its variable `heard_rumour` is set and never read.

## Publish a release

A release is a snapshot of the whole project, with a version and a note, which never changes: a game ships a release, not the draft that writers keep changing.

1. On **Releases**, choose **Publish**. The dialog validates the draft first. Errors block publishing, and **Open the project's validation** shows them. Warnings ask you to tick that you have read them, as the sample project's one does.
2. Keep the **Version** that it proposes, `0.1.0` for a first release, or enter another, as `1.0.0`, which is MAJOR.MINOR.PATCH; enter a **Changelog note** of what the release holds; and choose **Publish**.
3. The release is listed as **Building** while its files are made, then as **Ready**. **View** shows it, and **Download** downloads its files as a zip.

## Put it in a game

[The Godot addon](/docs/godot) pulls a project's releases into a Godot game, from Godot 4.3, and plays them with its runtime, which follows the same rules as play mode:

1. Download the addon, `storycreep-godot-<version>.zip`, from the newest release named "Storycreep for Godot" on [GitHub](https://github.com/CyberCute-Studio/storycreep/releases), and unpack it. In the folder of the same name that it holds, find `addons/storycreep`, and copy that `storycreep` folder into the `addons` folder of the game's project, which you make if it has none, so that the addon is at `res://addons/storycreep/`. Enable it under **Project → Project Settings → Plugins**. [Installing](/docs/godot#installing) has the other ways.
2. In the editor's **Storycreep** panel, on its **Connection** tab, paste the address of one of the project's pages in Storycreep as the **Instance URL**, which names the project too, and choose **Save to connection.json**, which keeps it with the game. Over plain HTTP, the addon connects only to an address of your machine or your local network, as `http://localhost:7777`, unless you allow plain HTTP to the instance on the same tab.
3. In Storycreep, make an API token of the project's workspace under **Account → API tokens**, with **Make a token**, which holds the scope `snapshot:read`, which reads the releases. It is shown only once: copy it, paste it on the panel's **Connection** tab, and choose **Save for this project**, and then **Test connection**.
4. On the **Releases** tab, choose **Refresh**, select the release, and choose **Review changes**, which shows on the **Changes** tab what applying it changes. **Apply…**, once you confirm it, writes its files to `res://storycreep/`.
5. Add a `StorycreepRuntime` node to a scene, and start the narrative from a script, as [Running the narrative](/docs/godot#running-the-narrative) shows. `start()` with no arguments starts at the project's entry, a node that an owner or an admin of the project marks with **Make it the project's entry**, in the node's menu or under **Entry** in the Inspector, and whose type then says **Project entry**, or **Board and project entry** where it is its board's entry node too. The sample project's entry is the first node of *Harbour Intro*, which is both.

A game of another engine reads a release's files, whose [JSON Schemas](/docs/reference/schemas) describe them, or fetches them through the [REST API](/docs/reference/api).
