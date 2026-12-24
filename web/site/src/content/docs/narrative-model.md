---
title: The narrative model
description: How a Storycreep project is built from boards, nodes, connections, variables, components, and releases, and how the flow moves through them.
section: write
order: 10
---

A Storycreep project is a story as a game plays it: lines of text, the choices between them, and the state that the choices change. This page describes each part, and how the flow moves through them.

## Workspaces and projects

A **project** is one story, or one game's: its boards, its variables, its components, and its releases. It belongs to a **workspace**, a team's, whose members work on it, each with a role that says what they may do. [Workspaces and members](/docs/workspaces) describes both.

## Boards

A **board** is a canvas of nodes, usually one conversation or one scene. A project has as many boards as it needs, in folders, and each may have an **entry node**, where the flow starts when it enters the board without a node to go to. A node's menu, or the Inspector's **Entry**, sets it with **Make it the board's entry**, and the node's type then says **Board entry**, or **Board and project entry** where it is the project's entry too. The script view lists the board's nodes from there, and play mode's **P**, with nothing selected, starts there.

A project has an **entry** of its own: the node where a game's `start()` with no arguments starts the flow, which **Make it the project's entry** sets, and which the node's type then says. Only the project's owners and admins change it, as they change its other settings.

A board also takes **group frames** and **notes**, which are for its writers alone: no release holds them, and the player never sees them. [Writing tools](/docs/writing-tools) describes them, and what else helps to keep a large board readable.

## Nodes

A node is one of three kinds, which it keeps:

- An **element** is a line of the story: dialogue, with its **speaker**, a component of the project, or narration, without one. Its text is rich text, which may show a variable's or an attribute's value, and mention a component. A node marked as an **ending** ends the flow there.
- A **branch** picks the way on by itself: its outputs are an `if` and any number of `elseif`s, each with a condition, and an optional `else`. The flow takes the first output whose condition holds, or else the `else`, and goes on by the first of that output's connections whose condition holds; where it finds no way on, it ends at the branch.
- A **jumper** goes on at another node, of another board or of the same one, without stopping. The node that it leads to lists the jumpers that lead to it.

Every node has a title, a colour, and tags, which are for the writers: the player sees none of them unless the game shows them. A release holds every node's title and each element's tags, which a game can read, and leaves out the colour. An element and a branch may have scripts, and a jumper has none: an **on-enter** script, which runs when the flow arrives at the node, and an **on-exit** script, when the flow leaves it.

## Connections and choices

A **connection** leads from a node to another of the same board. The connections that leave an element are its **choices**, in their order, each with its **label**, the text that the player picks. A connection may have a **condition**, without which its choice is always offered, and an **on-traverse** script, which runs as the player takes it. An element that one connection leaves, without a condition, still waits for the player: play mode shows that one choice by its label, or as Continue without one, and a game may take it with the Godot addon's `advance()`.

## Variables

A **variable** holds a value of the story's state: a `bool`, an `int`, a `float`, or a `string`, with a default. A **global** variable is the whole project's. A **board** variable belongs to one board, and only that board's expressions read it; it keeps its value when the flow leaves the board, as a global one does, unless it is set to **reset on enter**, for state that only matters while the board plays. Renaming a variable rewrites every expression and text that names it, since they refer to it by its ID. [Writing tools](/docs/writing-tools#organise-the-variables) shows how to keep many variables in order.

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

What must hold for the flow to reach a node is spread over the conditions before it, at times on several boards. The Inspector's [**Why is this gated?**](/docs/writing-tools#why-is-this-gated) gathers them.

## Releases

Publishing turns the project's draft into a **release**: a snapshot of the whole project, with a version, a note, and its validation report, which never changes. A release's files are the published game format, whose [JSON Schemas](/docs/reference/schemas) describe them: a manifest, the project's files of its settings, which list its functions, its variables, its component types, and its components, and a file of each board. A game ships a release, so that writers keep writing while the game stays on the version that it was tested with.

[Releases and playtests](/docs/releases-and-playtests) shows how to take the draft back to a release, and how to let somebody play one in the browser.

## How big a project can be

Storycreep is tested up to 10,000 nodes and 100 boards per project, 2,000 nodes per board: the reference projects that its tests and benchmarks generate are of those sizes. They are what is tested, not limits: a larger project works, with a board canvas that draws it more slowly.
