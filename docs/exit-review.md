# The MVP's exit review (PRD §12.1)

| Field | Value |
| --- | --- |
| Reviewed | 2026-12-14, by plan item 119 |
| Against | [`PRD.md`](PRD.md) version 1.95, §12.1 |
| Release | `v0.1.0` |
| State | Open while a row of *Criteria* or of *Before the release* is |

The MVP is released once every exit criterion of PRD §12.1 is met with evidence. The release workflow reads this page, and refuses a release while a row of *Criteria* or of *Before the release* is open (`server/internal/release`). [Releasing Storycreep](release-checklist.md) says how to close them. v1's exit criteria have [a review of their own](exit-review-v1.md), which holds `v1.0.0` and every later release beside this one.

The evidence from CI is of its [run of `dd707bc7`](https://github.com/CyberCute-Studio/storycreep/actions/runs/49116227782) on the main branch, of 2026-12-13, whose jobs all passed. CI makes the same checks of every pull request, and the release needs a run of its own commit that passed.

## Criteria

| # | Criterion | State | Evidence |
| --- | --- | --- | --- |
| 1 | Journeys J1 (self-hosted variant) to J7 on desktop and on the reference tablet | open | CI's end-to-end job passes J1 to J4 on the desktop and on an emulated tablet, J5 and J6 in Godot 4.7.2 (`TestCIJourneysGodot`), and J7 on the desktop and on the emulated tablet, offline. Still open: J1 to J4 and J7 by hand on the reference tablet. |
| 2 | Every MVP acceptance criterion has a passing automated test, and the traceability report shows no gap (NFR-Q-02) | met | The report verifies all 422 criteria, and a criterion without a test fails CI (`TestGate`, `TestCIBaselines`). |
| 3 | NFR-PERF-01 to 15 met on the reference devices | open | CI holds the server's targets, and those of the others that a runner can tell ([Performance](#performance)). Still open: the targets of the devices, in [`release-results/0.1.md`](release-results/0.1.md). |
| 4 | The conformance suite passes in Go, TypeScript, and GDScript for every supported Godot minor | met | `TestConformance` in Go, its twin in the web app's tests, and `test_conformance.gd` in Godot 4.3, 4.4, 4.5, 4.6, and 4.7, the declared range, to which `TestCIGodotMatrix` holds CI's matrix. |
| 5 | A clean host reaches a first published snapshot in under 15 minutes by the documentation alone | open | CI's documentation walkthrough does, in under a minute, on both platforms, with the commit's own image. Still open: nobody outside the project can pull the published image, as its package on GitHub is private, so the page's `docker compose up` fails. A maintainer makes the package public, once. |
| 6 | The backup and restore drill passes in CI (NFR-BAK-01) | met | `TestBackupRestoreDrill`, with the published compose file, on both platforms. |
| 7 | The security checklist (§9.5) is reviewed, and the cross-tenant isolation tests pass | met | [The security review](security-review.md), read again for this review on 2026-12-14, when what had merged since it was written had changed no code of the server, and as a whole on 2026-12-25, at `9fd6595d`, against all the code of v1, which is on the main branch too. `TestTenantIsolation` and `TestTenantIsolationWithoutWorkspace` pass on PostgreSQL 15, 16, and 17. |

## Performance

What CI measured, and who measures the target of the reference device.

| Target | What | Bound | CI's run | Reference device |
| --- | --- | --- | --- | --- |
| NFR-PERF-01 | Pan and zoom of `medium`, tablet | 30 fps, p95 under 33 ms | 15 fps, p95 117 ms, drawn in software, which a runner cannot hold to the target | Tablet, open |
| NFR-PERF-02 | Pan and zoom of `medium`, desktop | 60 fps, p95 under 16 ms | 19 fps, p95 100 ms, drawn in software | Desktop, open |
| NFR-PERF-03 | A pinned project opens, tablet | 2 s | 1.4 s, emulated | Tablet, open |
| NFR-PERF-04 | `medium` opens over a LAN, tablet | 3 s | 1.4 s, emulated | Tablet, open |
| NFR-PERF-05 | `large` opens, desktop | 6 s | 0.6 s | Desktop, open |
| NFR-PERF-06 | A local edit is shown | 50 ms | p95 23 ms on the emulated tablet, 10 ms on the desktop | Tablet, open |
| NFR-PERF-07 | A command's round trip, server p95 | 150 ms | 38 ms, the slowest of six commands | Met by CI, of the server |
| NFR-PERF-08 | A change shows in another session, p95 | 2 s | 27 ms | Met by CI, of the server |
| NFR-PERF-09 | Project search of `large`, server p95 | 300 ms | 38 ms | Met by CI, of the server |
| NFR-PERF-10 | Validation of `large` | 3 s | 0.31 s | Met by CI, of the server |
| NFR-PERF-11 | The dependency view of 60 boards, tablet | 1 s | 0.39 s, emulated | Tablet, open |
| NFR-PERF-12 | Snapshot build of `large` | 20 s | 4.1 s | Met by CI, of the server |
| NFR-PERF-13 | Diff of two `large` snapshots | 2 s | 0.24 s | Met by CI, of the server |
| NFR-PERF-14 | Godot's manifest load, and a board's | 100 ms, and 50 ms | 21 ms, and 8 ms | Phone, open |
| NFR-PERF-15 | A step of Godot's runtime | 2 ms | p95 0.03 ms | Phone, open |

## Before the release

These pull requests show as merged on GitHub, but the main branch lacks their code: each was merged into the branch of another pull request after that one had been merged. The maintainer decided on 2026-12-14 that the release waits for them. Each lands in a pull request of its own to the main branch, and its row is then set to `landed`. One that the maintainer decides not to land is `dropped`, and its row says why.

| Pull request | What the main branch lacks | State |
| --- | --- | --- |
| [#24](https://github.com/CyberCute-Studio/storycreep/pull/24) | When an instance admin loses that access, the invitations that it made are revoked. Without it, a former instance admin can accept an invitation of its own and become a workspace's owner. Lands in [#152](https://github.com/CyberCute-Studio/storycreep/pull/152). | landed |
| [#57](https://github.com/CyberCute-Studio/storycreep/pull/57) | Changing an attribute definition's key rewrites the expressions that name it. Without it, they stop compiling. Lands in [#153](https://github.com/CyberCute-Studio/storycreep/pull/153). | landed |
| [#60](https://github.com/CyberCute-Studio/storycreep/pull/60) | The server refuses an ID that another kind of the project's content has. The maintainer dropped it on 2026-12-14: the main branch has since told such entities apart by their kinds, which #106 finishes, so that refusing them would fix nothing more ([#155](https://github.com/CyberCute-Studio/storycreep/pull/155), plan note N130). | dropped |
| [#82](https://github.com/CyberCute-Studio/storycreep/pull/82) | Escape closes the canvas's text editor in a real browser. Lands in [#154](https://github.com/CyberCute-Studio/storycreep/pull/154). | landed |
| [#106](https://github.com/CyberCute-Studio/storycreep/pull/106) | The lists of usages, and the checks before a deletion, tell apart two owners that share an ID. Lands in [#155](https://github.com/CyberCute-Studio/storycreep/pull/155). | landed |
| [#111](https://github.com/CyberCute-Studio/storycreep/pull/111) | Offline, the app lists where a variable or a component is used. Lands in [#156](https://github.com/CyberCute-Studio/storycreep/pull/156). | landed |
| [#131](https://github.com/CyberCute-Studio/storycreep/pull/131) | The purge of deleted projects has half an hour, so that a large project is deleted rather than rolled back every hour. Lands in [#157](https://github.com/CyberCute-Studio/storycreep/pull/157). | landed |
| [#135](https://github.com/CyberCute-Studio/storycreep/pull/135) | An instance admin that acts as an owner cannot cancel a workspace's deletion that would leave it without an owner. Lands in [#158](https://github.com/CyberCute-Studio/storycreep/pull/158). | landed |
| [#140](https://github.com/CyberCute-Studio/storycreep/pull/140) | The web app marks a board's entry node and the project's entry, and shows them. Lands in [#159](https://github.com/CyberCute-Studio/storycreep/pull/159). | landed |
