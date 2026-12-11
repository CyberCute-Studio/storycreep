---
title: Licensing FAQ
description: What Storycreep's licences, the AGPL-3.0 for the tool and the MIT licence for the Godot addon, ask of a game, of a studio that runs Storycreep, and of someone who changes it.
section: start
order: 20
---

Storycreep is free software. Its server, web app, and site are licensed under the [GNU Affero General Public License, version 3 only](../../../../../LICENSE) (AGPL-3.0), and its Godot addon under the [MIT licence](../../../../../godot/addons/storycreep/LICENSE). This page answers the questions that people ask about them in plain words. The licences' own texts are what apply, and this page is not legal advice.

## Does my game have to be open source?

No. A game takes two things from Storycreep: the Godot addon, which it includes, and the files of a release, which it reads. The addon is MIT-licensed, which lets a game of any licence, open or closed, free or sold, include it. A release's files are your project's data, not Storycreep's code, so no licence of Storycreep's applies to them. The same holds for a game of another engine that reads the files of a release with code of its own, or fetches them through the REST API.

## What does the MIT licence ask of my game?

Only that the addon's copyright notice and licence text go with the copies of it, as a game's credits or its notices of third-party software keep them, the way Godot's own licence asks for the engine's. It asks nothing of the game's own code, content, or licence.

## Who owns what I write in Storycreep?

You do. The licences cover the software, not what you make with it: your projects, their exports, and the releases that your games read are yours, under whatever terms you choose.

## Can my studio run Storycreep, for commercial work?

Yes. Running Storycreep, unchanged, for any purpose, at any scale, asks nothing of you: there is no fee, no licence key, and no limit, and the AGPL puts no condition on what you make with it.

## What if I change Storycreep?

Changing it for your own use asks nothing either. If you let other people use a changed version over a network, your own team included, the AGPL asks you to offer each of them the source code of your version, under the same licence.

## Can I offer Storycreep to others as a service?

Yes, under the same terms: unchanged, it asks nothing more; changed, you offer your version's source code to its users.

## Is a program that uses Storycreep's API covered by the AGPL?

A program that talks to Storycreep through its REST API, such as a CI job that pulls releases, or a tool of your own, is a separate program, and keeps its own licence. The AGPL covers Storycreep itself, and changes of it.

## Why do contributors sign a CLA?

Contributors sign a [Contributor License Agreement](../../../../../CONTRIBUTING.md#contributor-license-agreement), which lets the maintainer offer Storycreep under other terms later, such as a commercial licence alongside the AGPL, without having to find every past contributor. Contributors keep the copyright in their work, which is still published under the licence of the part of Storycreep that it changes. Using, running, or changing Storycreep needs no CLA.
