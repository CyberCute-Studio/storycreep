---
title: Getting started
description: Run Storycreep with Docker Compose, open the sample project, write a first conversation, try it in play mode, and publish a release for a game.
section: start
order: 10
---

Storycreep is a tool for writing branching dialogue and narrative for games. Writers lay a story out as nodes on boards, gate its choices with conditions, and keep its state in typed variables and in the attributes of its characters and items. A game reads a published release of the project, with the Godot addon or the JSON files of the published format.

This page takes you from nothing to a first release.

## Run Storycreep

Storycreep is one container image and a PostgreSQL database. On a machine with Docker Engine 25 or newer and Docker Compose 2.20.2 or newer:

1. Download [`docker-compose.yml`](../../../../../deploy/docker-compose.yml) and [`.env.example`](../../../../../deploy/.env.example) into a directory of their own, and copy `.env.example` to `.env`.
2. Set `POSTGRES_PASSWORD` in `.env`. `openssl rand -hex 32` makes a good one.
3. To set the first account up as the server starts, set these in `.env` too:

   ```sh
   STORYCREEP_SETUP_OWNER_EMAIL=you@example.com
   STORYCREEP_SETUP_OWNER_NAME=Your Name
   STORYCREEP_SETUP_OWNER_PASSWORD=at-least-twelve-characters
   STORYCREEP_SETUP_WORKSPACE_NAME=My Studio
   ```

4. Start it:

   ```sh
   docker compose up -d
   ```

5. Once `docker compose ps` shows both services as `healthy`, open <http://localhost:7777> and sign in. Remove the setup settings from `.env` afterwards, the password above all, and run `docker compose up -d` again, so that the server no longer has them.

[Self-hosting](/docs/self-hosting) has the rest: first-run setup through the API instead, email, uploaded files, a reverse proxy, and upgrades.

## Open the sample project

A new workspace offers the sample project, *The Lighthouse Keeper*: three boards of a short story, with variables, a character's attributes, conditions, and scripts. Open it from the project list to see how a story is put together, and keep it as a place to try things.

## Write a conversation

A project's story is on its boards, one conversation or scene each. On a board:

- **Elements** are the lines of the story: a line of dialogue, with its speaker, or of narration.
- **Connections** join them. The connections that leave an element are the player's choices, in their order, each with its label; where one connection without a condition leaves an element, play mode offers it as Continue unless it has a label.
- **Branches** pick the way on by themselves, by the first of their conditions that holds, or else by their `else`.
- **Jumpers** go on at a node of another board, or of the same one.

A connection may have a **condition**, an expression that decides whether its choice is offered, as `gold >= 10 and not has_key`, and a **script**, which changes the state as the player takes it, as `gold -= 10`. [The narrative model](/docs/narrative-model) explains each part, and [the expression language](/docs/reference/expression-language) what conditions and scripts can say.

## Try it in play mode

Play mode walks the story as a game would, from the node that you choose: it shows each line, offers the choices whose conditions hold, runs the scripts, and follows jumpers across boards. Its inspector shows every variable and runtime attribute, and changes them, so that you can try a branch without replaying the story to reach it. The project's validation lists what is wrong with it as you write, such as a condition that names a variable that no longer exists.

## Publish a release

When the story is ready, publish a release from the project's releases. A release is a snapshot of the whole project, with a version and a note, which never changes: a game ships a release, not the draft that writers keep changing.

## Put it in a game

[The Godot addon](/docs/godot) pulls a project's releases into a Godot game and plays them with its runtime, which follows the same rules as play mode. A game of another engine reads a release's files, whose [JSON Schemas](/docs/reference/schemas) describe them, or fetches them through the [REST API](/docs/reference/api).
