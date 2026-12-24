---
title: Writing tools
description: What helps you write a large story. Frames and notes, tidying a board, what the Inspector keeps, why a line or a choice is gated, organising the variables, and keyboard shortcuts of your own.
section: write
order: 20
---

A board of ten lines needs none of this. These are the tools for the story that has grown: they keep its boards readable and its variables in order, and find what keeps a line from being reached.

## Frames and notes

A board takes **group frames** and **notes**, which are for its writers alone: no release holds them, and the player never sees them. The canvas's **Add** adds either, as **F** and **N** do, a frame around the nodes that are selected, if any are. Select a frame by its label, or by its edge, and drag it by either, and whatever lies whole inside it moves along, as a note, once selected, moves by any part of it; in the canvas's **Select** mode, a drag moves either at once. Inside a frame, the canvas works as it does beside it. The Inspector changes a frame's label, a note's text, and the place and the size of both. Deleting a frame leaves what is inside it. A full authoring export holds frames and notes, and a copy of a project does not.

## Tidy a board

**Tidy**, in the canvas's toolbar, lays a board out from left to right, as its connections lead: each node goes in the column after those that lead to it, and nodes without a connection go in rows underneath. **Tidy the board**, or **Shift+T**, moves everything, a frame as one with what is inside it, and a note along with the node or the frame that it is beside. **Tidy the selection**, or **T**, moves only the nodes that are selected, two or more, such as those inside a frame, which does not grow to fit them. Nodes of one column stay in the order that you put them in, from top to bottom, unless another order crosses fewer connections. Each is one change, which one undo takes back.

## What the Inspector keeps

What you change in the **Inspector**'s fields, of a node, a connection, a frame, or a note, is saved once you press the Save button under them; a colour and a tag change at once. If you select something else first, what you typed is kept: a line over the canvas names the item, with **Go back to it**, which shows what you typed again, and **Discard**. It is kept until you reload or close the tab, or sign out.

## Why is this gated?

What must hold for the flow to reach a node is spread over the conditions before it, at times on several boards. The Inspector's **Why is this gated?**, of a node or of a connection, gathers them. **Show the explanation** gives a path from the board's entry, or from another board's or the project's where none from there can ever be open, with each condition along it in plain words, and every script that writes what the conditions read. Where the flow can never get there, it says which condition can never hold, such as one that needs a variable that no script writes to change, or that no path leads there at all. It looks at the conditions of each connection by themselves, so it does not notice two along a path that can each hold but never one after the other, which play mode shows. What a function of the game's returns only the game knows, so a condition that calls one counts as one that can hold, unless nothing that the function returns could have it hold. A game that sets a variable itself, or starts the flow at a node of its own choice, may open what the project alone keeps closed.

## Organise the variables

A project's variables are listed under *Variables* in **folders**, which only organise the list: a variable's key is the same whatever folder it is in, and moving it changes nothing that uses it. The list's **Sort** lists them by how much they are used instead, **Most used first** or **Least used first**, each with how many places read it and change it, which finds the variables that nothing uses any more. An editor's **Organise** shows the variables that the list shows, as its filter and its sort leave them, each with its description in a field of its own and a box to tick: they edit the descriptions of many at once, and **Move to a folder…** moves the ticked ones. Nothing is saved until **Save the changes**, which saves them all together, so that one undo takes them all back.

## Keys of your own

Any command can have keys of your own, in place of its usual ones. Your account's **Keyboard shortcuts** page lists the commands: choose **Add a key** beside one, and press the keys, which join those that it has, each of which the **×** beside it removes. **Reset** gives a command its usual keys back. A command has at most four keys. Your account keeps them, so they work on every device that you sign in on, and **?** on a board, and the commands that Ctrl+K, or ⌘K, opens, show them.

- A command that works anywhere on a page needs Ctrl with its key, or Cmd or Ctrl on a Mac.
- A command of the canvas may have a key alone, as **E** or **+**, which works while the canvas has the focus.
- Alt, or Option on a Mac, and the Windows key, or Search, cannot be part of a key, and a character other than a letter or a digit, as **+**, cannot be held with Ctrl or Cmd.
- A key that another command has is refused, with the name of that command: remove it there first.
- A key that a browser or the system keeps for itself is refused too, on whichever system, since your keys follow you to all of them, and so is one that a text's editor in Storycreep uses, as Ctrl+Shift+8, for a command that works while you type.
