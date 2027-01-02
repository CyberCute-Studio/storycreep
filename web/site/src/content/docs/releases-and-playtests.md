---
title: Releases and playtests
description: What to do with a release once it is published. Take the draft back to it, and let somebody play it in the browser, without an account, with a playtest link.
section: write
order: 30
---

Publishing turns the project's draft into a **release**, which never changes, as [the narrative model](/docs/narrative-model#releases) describes, and [Getting started](/docs/getting-started#publish-a-release) shows how to publish one. This page is about what comes after: taking the draft back to a release, and having a release played in the browser.

## Restore the draft

An owner or an admin of the project can take the draft back to a release: **Restore**, beside a ready release on *Releases*, compares the two, and lists what would change in the draft. Nothing changes until **Restore the draft** confirms it, and if somebody has changed the draft meanwhile, Storycreep compares again and asks once more. The restored draft holds the release's boards, nodes, connections, variables, components, and functions, and what the release does not have goes to the project's trash, but for a function, which is deleted. What no release holds stays as it is: folders, colours, sizes, the descriptions of boards and components, and quests, and the project's name too. So do comments, group frames, and notes, but those of what goes to the trash go there with it. **Undo** takes the whole restoration back in one step, as long as nobody else has changed anything that it changed.

## Playtest links

A **playtest link** lets somebody without an account play a release in the browser. An owner, an admin, or an editor of the project makes one with **Playtest link**, beside a ready release on *Releases*: they give it a name, choose how long it works, up to 90 days, and may set a password, of at least 8 characters and not a common one, which testers then type before they play. The link is shown only once, so copy it then.

A tester sees what a player would: who speaks, the text, and the choices, with a step back and a way to start again. The release plays in their browser, as it would in a game, so the link gives them the whole release, with the scenes that they do not reach. It gives them nothing else of the project. There is no game there to answer its [functions](/docs/narrative-model#game-functions), so every call of one returns `false`, 0, or an empty text.

Under the story, **Send feedback** posts what a tester writes as a comment on the node that they are at. The comment says that a tester wrote it, with the name that they gave, if any, the release that they played, and the name of the link. Members answer and resolve it as any other comment, though the tester does not see their answers. Nobody can edit it, and whoever may make playtest links can delete it.

*Releases* lists the project's playtest links, whoever made them, and says which of them do not work. **Revoke** stops one at once: it opens nothing more, and takes no more feedback, though somebody who is playing already can finish. A link also stops working while the member who made it may not make one, as when their role becomes commenter, and is revoked when they are removed from the workspace.
