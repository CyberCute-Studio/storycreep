---
title: The narrative model
description: How a Storycreep project is built from boards, nodes, connections, variables, components, and releases, and how the flow moves through them.
section: write
order: 10
---

A Storycreep project is a story as a game plays it: lines of text, the choices between them, and the state that the choices change. This page describes each part, and how the flow moves through them.

## Workspaces and projects

A **workspace** is a team's: its members, its projects, its files, and its API tokens. A member's role in the workspace, owner, admin, editor, commenter, or viewer, says what they may do, and a project may give a member another role of its own, as it gives a guest, who acts on no project but those that give them one. A **project** is one story, or one game's: its boards, its variables, its components, and its releases.

An owner deletes a workspace from its settings, by typing its slug. Every member, its owners too, loses access to it at once. Its owners find it under *Scheduled for deletion*, and can cancel the deletion there, which gives the workspace back as it was, until a grace period ends: 30 days, unless the instance's `STORYCREEP_WORKSPACE_DELETION_GRACE` sets another. Then the workspace is deleted for good, with every project, release, file, member, invitation, and API token of it. Only its entries of the audit log are kept.

An owner hands their ownership of a workspace over to another member under *Members*, with **Transfer ownership** on that member, by typing the workspace's slug: the member becomes an owner, and the owner an admin, in one step, so that the workspace never lacks an owner. Only an owner can make the former owner one again. A member whose account an instance admin suspended, or whose deletion is pending, cannot take it over.

A user deletes their own account under *Your data*, by giving its password. They are signed out everywhere at once, and the page gives them a link that cancels the deletion without signing in, which is emailed to them too where the instance sends email. After 30 days the account is deleted for good, with its memberships, sessions, API tokens, and playtest links. What its user wrote stays in the workspaces, shown as a former member's, and the audit log keeps the account's identifier, without its name or email address. The only owner of a workspace that has other members makes another member an owner, or transfers the ownership to one, or deletes the workspace, first, or, for a workspace that an instance admin suspended, asks an instance admin. A workspace whose only member they are is deleted with the account, and comes back with it if they cancel, suspended still if an instance admin suspended it.

Storycreep speaks English and Czech. Each user picks their language under *Account*, in *Language*, which shows the tool in it at once, on every device that they sign in on, and which the instance writes their account's email in. With *The browser's language*, each browser's own settings choose, and where they ask for neither language, the instance's default does: English, unless its operator sets `STORYCREEP_DEFAULT_LOCALE`. The Godot addon speaks the language of the Godot editor, where it is English or Czech, and English otherwise.

A comment that mentions a member, with **@** and their name, shows in that member's **Notifications**, and, where the instance sends email, is emailed to them too, 5 minutes later, unless they have read it there by then, by following its link or marking it as read, or it is no longer there for them. The email names who mentioned them and the project, and holds the start of the comment. Each user turns these emails off, or on again, under *Account*, in *Email notifications*. Only an address that its user has verified is emailed, and at most 30 of the mentions of an hour are, the rest of which are in *Notifications* alone.

A workspace keeps what it no longer needs for as long as its **retention** settings say, which its owners and admins change under *Retention* in its settings, and every hour the server deletes what has passed its time. Unless they change them, what is deleted stays in its trash, a project's or the workspace's, for 30 days, and a shorter time applies to what is in the trash already too, which is deleted within the hour once it has been there for longer; the detailed history of each project's changes is kept for 180 days, and then reduced to a summary of who changed each item, how often, and when, while the content itself, and the undo of recent changes, stay as they were; and the server's answers to the changes that clients send are kept for 24 hours, so that a change sent again, as after a lost connection, is not applied twice. The audit log keeps each entry for 365 days, unless the instance's `STORYCREEP_AUDIT_RETENTION_DAYS` sets another, for every workspace alike.

The **audit log** records what is done in a workspace that concerns who has access to it and what leaves it: changes of its members and their roles, invitations, the creation and deletion of its projects, releases, playtest links made and revoked, exports of a project or of the whole workspace, imports, and refused uses of API tokens. Its owners and admins read it under *Audit log*, newest first, narrow it by who did something, by the action, by the project, and by a range of days, and download what they narrowed it to with **Download**, as CSV for a spreadsheet or as JSON Lines. Each entry holds who did it, and the IP address and the browser that it was done from, which are personal data. Nothing changes an entry, and sign-ins, which belong to no workspace, are in none.

## Boards

A **board** is a canvas of nodes, usually one conversation or one scene. A project has as many boards as it needs, in folders, and each may have an **entry node**, where the flow starts when it enters the board without a node to go to. A node's menu, or the Inspector's **Entry**, sets it with **Make it the board's entry**, and the node's type then says **Board entry**, or **Board and project entry** where it is the project's entry too. The script view lists the board's nodes from there, and play mode's **P**, with nothing selected, starts there.

A project has an **entry** of its own: the node where a game's `start()` with no arguments starts the flow, which **Make it the project's entry** sets, and which the node's type then says. Only the project's owners and admins change it, as they change its other settings.

A board also takes **group frames** and **notes**, which are for its writers alone: no release holds them, and the player never sees them. The canvas's **Add** adds either, as **F** and **N** do, a frame around the nodes that are selected, if any are. Select a frame by its label, or by its edge, and drag it by either, and whatever lies whole inside it moves along, as a note, once selected, moves by any part of it; in the canvas's **Select** mode, a drag moves either at once. Inside a frame, the canvas works as it does beside it. The Inspector changes a frame's label, a note's text, and the place and the size of both. Deleting a frame leaves what is inside it. A full authoring export holds frames and notes, and a copy of a project does not.

**Tidy**, in the canvas's toolbar, lays a board out from left to right, as its connections lead: each node goes in the column after those that lead to it, and nodes without a connection go in rows underneath. **Tidy the board**, or **Shift+T**, moves everything, a frame as one with what is inside it, and a note along with the node or the frame that it is beside. **Tidy the selection**, or **T**, moves only the nodes that are selected, two or more, such as those inside a frame, which does not grow to fit them. Nodes of one column stay in the order that you put them in, from top to bottom, unless another order crosses fewer connections. Each is one change, which one undo takes back.

What you change in the **Inspector**'s fields, of a node, a connection, a frame, or a note, is saved once you press the Save button under them; a colour and a tag change at once. If you select something else first, what you typed is kept: a line over the canvas names the item, with **Go back to it**, which shows what you typed again, and **Discard**. It is kept until you reload or close the tab, or sign out.

## Nodes

A node is one of three kinds, which it keeps:

- An **element** is a line of the story: dialogue, with its **speaker**, a component of the project, or narration, without one. Its text is rich text, which may show a variable's or an attribute's value, and mention a component. A node marked as an **ending** ends the flow there.
- A **branch** picks the way on by itself: its outputs are an `if` and any number of `elseif`s, each with a condition, and an optional `else`. The flow takes the first output whose condition holds, or else the `else`, and goes on by the first of that output's connections whose condition holds; where it finds no way on, it ends at the branch.
- A **jumper** goes on at another node, of another board or of the same one, without stopping. The node that it leads to lists the jumpers that lead to it.

Every node has a title, a colour, and tags, which are for the writers: the player sees none of them unless the game shows them. A release holds every node's title and each element's tags, which a game can read, and leaves out the colour. An element and a branch may have scripts, and a jumper has none: an **on-enter** script, which runs when the flow arrives at the node, and an **on-exit** script, when the flow leaves it.

## Connections and choices

A **connection** leads from a node to another of the same board. The connections that leave an element are its **choices**, in their order, each with its **label**, the text that the player picks. A connection may have a **condition**, without which its choice is always offered, and an **on-traverse** script, which runs as the player takes it. An element that one connection leaves, without a condition, still waits for the player: play mode shows that one choice by its label, or as Continue without one, and a game may take it with the Godot addon's `advance()`.

## Variables

A **variable** holds a value of the story's state: a `bool`, an `int`, a `float`, or a `string`, with a default. A **global** variable is the whole project's. A **board** variable belongs to one board, and only that board's expressions read it; it keeps its value when the flow leaves the board, as a global one does, unless it is set to **reset on enter**, for state that only matters while the board plays. Renaming a variable rewrites every expression and text that names it, since they refer to it by its ID.

A project's variables are listed under *Variables* in **folders**, which only organise the list: a variable's key is the same whatever folder it is in, and moving it changes nothing that uses it. The list's **Sort** lists them by how much they are used instead, **Most used first** or **Least used first**, each with how many places read it and change it, which finds the variables that nothing uses any more. An editor's **Organise** shows the variables that the list shows, as its filter and its sort leave them, each with its description in a field of its own and a box to tick: they edit the descriptions of many at once, and **Move to a folder…** moves the ticked ones. Nothing is saved until **Save the changes**, which saves them all together, so that one undo takes them all back.

## Components

A **component** is a character, an item, a place, a faction, or anything else that the story refers to, of a **component type**, which declares its **attributes**. An attribute marked **runtime** is part of the game's state, as a variable is: expressions read it as `elara.trust`, scripts change it, and a save keeps it. Other attributes are notes for the writers, which the game receives too.

## Expressions

Conditions and scripts are written in a small language of their own, which [the expression language reference](/docs/reference/expression-language) describes:

```
visits(node("nd_01HQ8Z41M9D2PK7VW3RB6XGHTY")) < 2 and elara.trust >= 3
```

The editor checks each expression as it is written, its names and its types, and the project's validation lists every problem of the project, such as a variable that a condition names and nobody sets, or a node that no flow reaches.

## Game functions

What the game knows and the story does not, such as whether the player has an item, an expression asks the game for by calling a **function** that the game provides:

```
has_item("lantern") and elara.trust >= 3
```

A project's functions are listed under *Functions*, where its editors declare each: its name, its parameters and their types, the type of what it returns, and whether it only answers, and changes nothing in the game. Conditions and scripts may call a function that only answers. Only scripts may call one that changes something, such as `give_item`, or whose answer is random, since a condition is read, maybe several times, to offer a choice, and not once the player has picked it. The editor checks every call against the declaration.

An expression calls a function by its name, so renaming one rewrites no expression, unlike renaming a variable: those that call it by its old name are not valid until they are changed, as those that call a deleted function are not, and the project's validation lists them.

The game answers the calls. In Godot, it registers each function by its name, with the addon's `register_function()`. Play mode has no game to ask, so its inspector lists the functions, and every call of one returns the value that you set for it there, at first `false`, 0, or an empty text. The values stay as you play again, and a saved play state keeps its own, which playing from it brings back.

## How the flow moves

When the flow leaves a node along a connection, it:

1. runs the node's on-exit script,
2. runs the connection's on-traverse script,
3. enters the next node, which first resets the reset-on-enter variables of its board if it enters another board, and then counts a visit,
4. runs that node's on-enter script,
5. evaluates the conditions of the connections that leave it, to offer the choices that hold, if it is an element and not an ending; a branch picks its way on instead, as above.

A jumper is never stopped at: the flow goes on at its target at once. The flow ends at an ending, at a node that no connection leaves, where no choice's condition holds, or at a branch that finds no way on. The on-exit script of the node that it ends at runs too, but only once the node is ready, as the Godot addon's `node_ready` signal says: the text that play mode shows, and that a game reads then, has the values from before that script, and a text that a game reads later has those from after it. An error in an expression never aborts the game: the operation that fails gives its type's zero value, which the expression goes on with, and the error is reported. In strict mode, which play mode always uses and the Godot addon uses by default in debug builds, the flow then halts, so that the error is noticed. Play mode and the Godot addon follow these rules alike, and the conformance suite of the repository holds every runtime to them.

What must hold for the flow to reach a node is spread over the conditions before it, at times on several boards. The inspector's **Why is this gated?**, of a node or of a connection, gathers them. **Show the explanation** gives a path from the board's entry, or from another board's or the project's where none from there can ever be open, with each condition along it in plain words, and every script that writes what the conditions read. Where the flow can never get there, it says which condition can never hold, such as one that needs a variable that no script writes to change, or that no path leads there at all. It looks at the conditions of each connection by themselves, so it does not notice two along a path that can each hold but never one after the other, which play mode shows. What a function of the game's returns only the game knows, so a condition that calls one counts as one that can hold, unless nothing that the function returns could have it hold. A game that sets a variable itself, or starts the flow at a node of its own choice, may open what the project alone keeps closed.

## Releases

Publishing turns the project's draft into a **release**: a snapshot of the whole project, with a version, a note, and its validation report, which never changes. A release's files are the published game format, whose [JSON Schemas](/docs/reference/schemas) describe them: a manifest, the project's files of its settings, which list its functions, its variables, its component types, and its components, and a file of each board. A game ships a release, so that writers keep writing while the game stays on the version that it was tested with.

An owner or an admin of the project can take the draft back to a release: **Restore**, beside a ready release on *Releases*, compares the two, and lists what would change in the draft. Nothing changes until **Restore the draft** confirms it, and if somebody has changed the draft meanwhile, Storycreep compares again and asks once more. The restored draft holds the release's boards, nodes, connections, variables, components, and functions, and what the release does not have goes to the project's trash, but for a function, which is deleted. What no release holds stays as it is: folders, colours, sizes, and the descriptions of boards and components, and the project's name too. So do comments, group frames, and notes, but those of what goes to the trash go there with it. **Undo** takes the whole restoration back in one step, as long as nobody else has changed anything that it changed.

## Playtest links

A **playtest link** lets somebody without an account play a release in the browser. An owner, an admin, or an editor of the project makes one with **Playtest link**, beside a ready release on *Releases*: they give it a name, choose how long it works, up to 90 days, and may set a password, of at least 8 characters and not a common one, which testers then type before they play. The link is shown only once, so copy it then.

A tester sees what a player would: who speaks, the text, and the choices, with a step back and a way to start again. The release plays in their browser, as it would in a game, so the link gives them the whole release, with the scenes that they do not reach. It gives them nothing else of the project. There is no game there to answer its [functions](#game-functions), so every call of one returns `false`, 0, or an empty text.

Under the story, **Send feedback** posts what a tester writes as a comment on the node that they are at. The comment says that a tester wrote it, with the name that they gave, if any, the release that they played, and the name of the link. Members answer and resolve it as any other comment, though the tester does not see their answers. Nobody can edit it, and whoever may make playtest links can delete it.

*Releases* lists the project's playtest links, whoever made them, and says which of them do not work. **Revoke** stops one at once: it opens nothing more, and takes no more feedback, though somebody who is playing already can finish. A link also stops working while the member who made it may not make one, as when their role becomes commenter, and is revoked when they are removed from the workspace.

## How big a project can be

Storycreep is tested up to 10,000 nodes and 100 boards per project, 2,000 nodes per board: the reference projects that its tests and benchmarks generate are of those sizes. They are what is tested, not limits: a larger project works, with a board canvas that draws it more slowly.
