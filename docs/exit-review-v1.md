# v1's exit review (PRD §12.2)

| Field | Value |
| --- | --- |
| Reviewed | 2026-12-24, by plan item 139 |
| Against | [`PRD.md`](PRD.md) version 2.17, §12.2 |
| Release | `v1.0.0` |
| State | Open while a row of *Criteria* or of *Before the release* is |

v1 is released once every exit criterion of PRD §12.2 is met with evidence, as well as every one of the MVP, which [a review of their own](exit-review.md) holds. The release workflow reads this page for `v1.0.0` and every later release, and refuses the release while a row of *Criteria* or of *Before the release* is open (`server/internal/release`). An earlier release, as `v0.1.0`, goes by the MVP's review alone. [Releasing Storycreep](release-checklist.md) says what else a release needs.

The counts and the times are of CI's [run of `d575252a`](https://github.com/CyberCute-Studio/storycreep/actions/runs/51676468632) on the main branch, of 2026-12-24, the merge of the last item of v1 before this review. Every job of it that ran passed. One never got a runner, *Godot 4.7.2-stable (macos-latest)*, for which GitHub shows the run as failed; five other jobs of the run made the same tests in the same Godot. Three checks are newer than that run, as this review added them: that the image itself serves the demo and the tutorial, that a visitor gates a choice in the demo of an instance, and not of a host of static files alone, and that a criterion of v1 without a test fails the build. CI makes all of these checks of every pull request, and a release needs a run of its own commit that passed.

## Criteria

| # | Criterion | State | Evidence |
| --- | --- | --- | --- |
| 1 | The Czech UI covers at least 98% of the messages | met | All of them: 3,015 of the web app, 270 of the public site, 148 of the server, and 338 of the Godot addon. A part under 98% fails CI (`TestCoverage`), which writes the report into the summary of its *Test* job on Linux. |
| 2 | The `/demo` sandbox is live, and a visitor can create a gated choice and play it without an account | met | The image serves the demo once its public site is on, and not before (`TestComposeUp`). In a browser, on the desktop and on an emulated tablet, a visitor of an instance that has no account yet makes a choice that a condition gates, and plays it: “before the first account is made, a visitor makes a choice that a condition gates, and plays it, under the server's policy, and asks the API for nothing”. On a host of static files, without a server, a reload resumes it too: “a visitor makes a choice that a condition gates, plays it, and finds it again after a reload”. |
| 3 | A published tutorial takes a new user from zero to a running Godot scene | met | *Make your first game*, `/docs/first-game`, which the image serves in English and in Czech (`TestComposeUp`). CI follows the English page from an empty directory to a scene that runs in Godot 4.7.2, with the commit's own image and the repository's addon, on both platforms, in under a minute: “a clean host reaches a running Godot scene, and follows a change of its story, by following Make your first game alone”. The page has its reader download the addon's release, of which there is none yet: that is a row of [*Before the release*](#before-the-release). |
| 4 | Every acceptance criterion of v1 has a passing automated test, and the traceability report shows no gap (NFR-Q-02) | met | Each of the 462 criteria, the MVP's 425 and v1's 37, has a test in the run's report, and every job that ran those tests passed. The report's gate held the MVP's alone until this review, so the run gives 425 as its total. It holds v1's too since: a criterion of either without a test fails CI (`TestGate`, `TestCIBaselines`) and a release (`TestReleaseWorkflow`). |

## What live and published mean

Storycreep is self-hosted until its hosted service (PRD §12.4), and the project runs no public instance. So the maintainer decided on 2026-12-24 that the demo is live, and the tutorial published, where the release's image serves them, to the visitors of each instance that has its public site on (`STORYCREEP_PUBLIC_SITE`, FR-PUB-04). An instance that is private, as by default, serves neither.

Nobody outside the project can pull that image yet, as its package on GitHub is private. That is open in the MVP's review (criterion 5), which holds every release, so it is not a row here a second time.

## Before the release

What `v1.0.0` waits for beside its criteria. A row is set to `landed` once what it names is there.

| What | What is missing | State |
| --- | --- | --- |
| The Godot addon's first release | The tutorial, and the addon's own page, have their reader download the addon's zip from its newest release on GitHub, and there is none yet, so a new user stops at that step. CI's walkthrough does not see it, as it has the repository's addon in place of the download. A maintainer [releases the addon](../CONTRIBUTING.md#releasing-the-addon) as the last step of the release of `v0.1.0`, or before it ([Releasing Storycreep](release-checklist.md#4-publish-it)). | open |
