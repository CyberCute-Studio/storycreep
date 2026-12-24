# Releasing Storycreep

How a maintainer releases Storycreep: the server, with the web app, the public site, and the documentation in its container image. The Godot addon has releases of its own ([Releasing the addon](../CONTRIBUTING.md#releasing-the-addon)).

A release is a commit of the main branch with the tag `v<version>`, as `v0.1.0`, MAJOR.MINOR.PATCH without a pre-release's suffix. The first is `v0.1.0`, the MVP's, and `v1.0.0`, v1's, goes after it (plan note N156). Pushing the tag runs [`release.yml`](../.github/workflows/release.yml), which checks the commit, publishes its image as `ghcr.io/cybercute-studio/storycreep:<version>`, and drafts the release on GitHub (plan note N127). `go run ./cmd/release check -tag v<version>`, in `server/`, makes the workflow's checks of the repository, so you can run it before you tag.

## 1. Check the reference devices

CI measures the server, and runs the web app's and the addon's benchmarks on its own machines, which are not the reference devices of PRD §9.1. So each minor release is checked by hand on them, on the image of the main branch's commit that you mean to release or one shortly before it. A patch release goes by its minor release's results, unless it changes what they measure.

Record every check in `docs/release-results/<minor>.md`, with the device that it was made on, as [its README](release-results/README.md) says.

CI publishes the image of a commit of the main branch as `ghcr.io/cybercute-studio/storycreep:sha-<commit>`. GitHub creates the image's package as private, so before the first release's checks, a maintainer makes it public, once, in the package's settings on GitHub. Until then, nobody can pull an image without signing in to `ghcr.io`, the exit review's criterion 5 stays open, and a release cannot go.

| Device | What it is |
| --- | --- |
| Tablet | The reference tablet of PRD §9.1: mid-range Android, Snapdragon 695-class, 4 GB of RAM, 1920×1200, Chrome stable, as a Galaxy Tab A9+. |
| Desktop | The reference desktop of PRD §9.1: a 4-core laptop of 2019 or later. |
| Phone | A mid-range Android phone, Snapdragon 695-class. |

**The canvas.** Follow [the canvas's checklist](canvas-checklist.md), on the tablet and the desktop. Its section 2 measures NFR-PERF-01 to 06, 11, and 18, and the canvas's criteria, and its section 3 is the check *The canvas by hand*.

**The journeys.** On the tablet, go through J1 to J4, and J7, of [PRD §3](PRD.md#3-key-end-to-end-user-journeys), by touch alone. J7 needs the instance over HTTPS. The steps are those that CI's tests take (`web/app/e2e/journeys.spec.ts`, `journey-offline.spec.ts`). J5 and J6 are a developer's, in Godot on a desktop, where CI runs them.

**The Godot runtime.** On the phone, for NFR-PERF-14 and NFR-PERF-15:

1. Install GUT in the repository's Godot project, for the newest Godot that CI tests, as [The Godot addon](../CONTRIBUTING.md#the-godot-addon) says, and copy the project, the `godot` directory, to the phone.
2. Install the same version of Godot's editor for Android on the phone, and import the project in it.
3. Open the scene `res://test/device/bench.tscn`, and run the current scene. It runs the addon's two benchmarks, and shows what they print: scroll up to the lines that start with `NFR-PERF-14` and `NFR-PERF-15`, which name their bounds, and record them. The run passes when it ends with *All tests passed*. One failure counts as a pass: that of *and its median, by far*, with the 95th percentile within its bound, as the benchmark holds the median of a step to a quarter of the bound, which NFR-PERF-15 does not ask for.

The editor runs a game's debug build, which is slower than an exported game's release build, so a pass there is a pass.

**The screen readers** (NFR-A11Y-08). With NVDA on Windows, and with VoiceOver on a Mac, go through J2 to J4 with the keyboard alone, with the script view in place of the canvas, which is its conforming alternative (NFR-A11Y-02).

A target that is missed is fixed, or changed in the PRD first. The release waits for it.

## 2. Prepare the release

In one pull request, with the version in place of `0.1.0`:

1. Add the release's note, `docs/release-notes/0.1.0.md`, as [its README](release-notes/README.md) says, dated the day that you mean to tag it. The changelog and the release on GitHub show it. List what the release deprecates of the API under `### Deprecated`, the entries of `server/internal/httpserver/deprecations.go` whose `Since` is this release, and what it removes under `### Removed`, the parts that the previous release had as deprecated and that the API lacks now, not those whose deprecation was taken back, which are still there. If the release has another version than an entry expected, change its `Since`, and if it comes so late that a sunset is less than 6 months away, move the sunset, and regenerate the OpenAPI document ([Deprecating a part of the API](../CONTRIBUTING.md#deprecating-a-part-of-the-api)). For the first release, a changed `Since` needs an `API-Break` trailer too, as `pnpm api:check` compares with the main branch until then.
2. Name the release's image as the default of `STORYCREEP_IMAGE` in `deploy/docker-compose.yml`, `deploy/.env.example`, and the settings' table of `deploy/README.md`. `go test -count=1 ./internal/deploy`, in `server/`, holds the three to the newest release note. Between this pull request's merge and the image's publication, the main branch's compose file names an image that does not exist yet.
3. Close what is open in [the exit review](exit-review.md), with its evidence, and, from 1.0.0 on, in [v1's](exit-review-v1.md) too, and read [the security review](security-review.md) against what changed since it was last read. `go test -count=1 ./internal/doccheck`, in `server/`, checks that each exit review has a row for each exit criterion of the PRD, and that the Go tests and the web tests that it cites exist.
4. Last, once your branch holds the newest main branch, archive the documentation. Every release changes it, a patch release too, as it shows `deploy/README.md`, which names the release's image. Archive it again if another pull request that changes it is merged before this one, or if a fix changes it before the release is tagged, as the release's checks see which release the archive is of, and not whether it is out of date:

   ```sh
   pnpm --filter @storycreep/site docs:version 0.1.0
   ```

5. Commit it all, as the checks read the files that you have, whether or not they are committed. Then run them on the branch, as though it were the main branch, in `server/`:

   ```sh
   go run ./cmd/release check -tag v0.1.0 -main HEAD
   ```

## 3. Tag it

Once the pull request is merged, and CI has passed on its merge commit, tag that commit, rather than a later one, whose documentation may no longer be what the pull request archived:

```sh
git fetch origin
git tag v0.1.0 <the pull request's merge commit>
git push origin v0.1.0
```

The tag runs the workflow, which fails at the first of these that does not hold:

- The commit is one of the main branch's own history, as its merge of a pull request, and newer than the release before it.
- The repository holds the release's note, its archived documentation, a compose file that runs it, the passed device checks, and a closed exit review, from 1.0.0 on of v1 too.
- The note lists every part of the API that the release deprecates, each with a sunset at least 6 months after the note's day, and a patch release removes no part.
- CI's run of the commit's push to the main branch passed. A scheduled or manual run does not count, as it runs no benchmark. GitHub drops a queued run for a newer one, so run a dropped one again.
- The image that it builds of the release's version passes the tests of the image and the compose files.
- No acceptance criterion of the MVP or of v1 lacks a test (PRD NFR-Q-02).
- The tag still names the commit.

Then it signs where it built the image, publishes the image that it tested, checks that anyone can pull it, and drafts the release.

If it fails before it publishes the image, nothing is released: delete the tag at once, as CI takes it for a release until then, with `git push --delete origin v0.1.0` and `git tag --delete v0.1.0`, fix what failed, and tag again. If it fails after, run the failed workflow again, which leaves the published image as it is, and drafts the release anew, in place of a draft that the failed run left. A published image never changes, so a release whose image is wrong needs a new patch version.

## 4. Publish it

1. Read the draft on GitHub, and publish it as the latest release. It holds the release's note, the traceability report, and the API's OpenAPI document.
2. Follow *Getting started* with the published image, in a browser, as CI does with each commit's, from a checkout of the tag, whose compose file names the image. With `STORYCREEP_E2E_GODOT`, the path of a Godot editor, it follows the tutorial, *Make your first game*, too:

   ```sh
   pnpm --filter @storycreep/app walkthrough
   ```

3. [Release the Godot addon](../CONTRIBUTING.md#releasing-the-addon), if it has no release yet, or changed since its last one. The documentation has its readers download the zip of its newest release, and `v1.0.0` waits for the first one ([v1's exit review](exit-review-v1.md#before-the-release), whose row you then set to `landed`).

From then on, CI compares the API with this release's, and upgrades a database from this release's migrations (PRD FR-API-01 AC3, FR-ADMIN-04 AC2): each finds the newest release's tag itself. Before the first release, both go by the main branch, and an `API-Break` trailer may allow a change that breaks the API, which a release ends.
