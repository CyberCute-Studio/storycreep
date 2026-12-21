---
title: Accessibility
description: How Storycreep is built to meet WCAG 2.2 AA, how to read and edit a board without a pointer, with its script view or the canvas's keyboard and screen-reader support, what is known not to work, and how to report a problem.
section: start
order: 30
---

Storycreep is built to conform to the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA: the public site, this documentation, and the web app's menus, panels, dialogs, and forms. The board canvas, which draws a board as a picture of nodes and lines, has a conforming alternative, the board's script view, which reads the board's lines and choices, edits their text, and adds new ones, with a keyboard and a screen reader, together with the Inspector, a panel of fields, which changes the rest of a node or a choice.

This statement covers the Storycreep web app and site. The Godot addon runs inside the Godot editor, whose own accessibility it has.

## The script view

Each board has a script view, which shows its story as a screenplay: each node with its speaker and its text, the choices that leave it as indented lines, each with its label, and their conditions as readable notes. A node's type says in words whether it ends the flow, and whether it is the board's entry or the project's, as its card on the canvas and its item in the canvas's tree do. Open it with **Script**, beside the board's name, or with the command **Show the board's script**. The rule that orders the nodes is written above them: breadth-first from the board's entry node, then the nodes that the entry does not reach, or, on a board without an entry node, in the order that they were made in.

Every control of the view is a button, a link, or a field of the page, which the keyboard and screen readers reach as usual:

- **Edit** changes a node's title and text, and **Edit label** a choice's label.
- **Add node after** inserts a node after an element, which the element's choices then leave, and **Add choice** adds a choice to an element.
- **Show on canvas** selects the node on the canvas, where the Inspector changes the rest of it, as below.

An edit in the script view is the same change as the canvas makes, which every open view of the board shows at once. A board that has no node yet gets its first on the canvas, with **E**, as below.

## The board canvas

The canvas is one stop of the Tab key, and the next stop is a tree of the board's nodes, with its group frames and notes among them, and of the connections that leave each node, which screen readers read, and which the keyboard moves through: the up and down arrows move through the nodes, the right arrow into a node's connections, Home and End to the first and the last, and a typed letter to the next node whose title starts with it. Space selects, Enter opens, Delete deletes, and Shift+F10, or the menu key, opens the menu of what the focus is on. The canvas announces what is selected.

On the canvas, the arrow keys pan, **+** and **−** zoom, **E**, **B**, and **J** add an element, a branch, and a jumper, **N** and **F** add a note and a group frame, around the selected nodes if there are any, **T** tidies the selected nodes, and **Shift+T** the whole board, **C** opens the Inspector's **Connect to**, which connects the selected node to another, **I** opens the Inspector, whose fields change a node's speaker and scripts and a connection's label, condition, and script, and **P** plays from the selected node. **?** lists these keys, with the page's other shortcuts, and Ctrl+K, or ⌘K, opens the page's commands by their names. Your account's **Keyboard shortcuts** page gives any command keys of your own, which follow you to every device that you sign in on. Every page starts with a **Skip to content** link.

## Seeing, reading, and motion

- Storycreep follows the system's light or dark setting, and its forced colours, as Windows's contrast themes set them. Text has a contrast of at least 4.5:1, and the edges of controls at least 3:1, in both themes, and the focus is shown by a ring of at least 3:1.
- When the system asks for reduced motion, the canvas moves without animation.
- On a touch screen, the web app's controls, but links within a line of text, are at least 44 by 44 pixels.

## How it is checked

Every change of Storycreep runs axe's automated checks: of WCAG 2.2 AA over the web app's pages and dialogs, on a desktop and on a tablet, and of axe's default rules over the site's pages and a sample of the documentation's. Storycreep's requirements ask, too, that each minor release's main journeys be checked by hand with the NVDA and VoiceOver screen readers.

## Known limitations

- No key moves a node on the board: its place, which the story never reads, is set by dragging it, or by the Inspector's **Position** fields.
- The documentation's search needs JavaScript, unlike the rest of the site.

## Report a problem

If something in Storycreep is hard or impossible to use with your setup, open an [issue on GitHub](https://github.com/CyberCute-Studio/storycreep/issues), with the page or the screen, what you used, such as your browser and assistive technology, and what happened.
