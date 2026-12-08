# Archived documentation

The documentation of earlier releases of Storycreep, one directory for
each minor release, as `1.2/`, which the public site serves at
`/docs/1.2/` (PRD FR-PUB-06, plan note N116). Each holds `manifest.json`,
which names the release that it was archived from and lists its pages,
with their titles, their descriptions, and their places in the
navigation, and `pages/`, the body of each page's article as HTML, whose
links lead to the archive's own pages. A build serves each archive in the
frame of its own pages, so an archive needs neither the sources nor the
templates of its release.

Do not edit an archive. At each minor release, and at a patch release
whose documentation changed, archive the release's documentation, as
[`CONTRIBUTING.md`](../../../CONTRIBUTING.md#the-documentation)
says:

```sh
pnpm --filter @storycreep/site docs:version 1.2.0
```

A build of a release leaves out the archive of its own minor version,
whose pages it serves at `/docs`, and those of later ones. Archive a
release at its own commit: `docs:version` refuses a release of a minor
version older than one archived here. The site's build fails on a
directory here that is not an archive. This README is not one.
