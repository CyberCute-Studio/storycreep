# Release notes

One Markdown file for each release of Storycreep, which the public site's
`/changelog` lists, newest first (PRD FR-PUB-01 AC5, plan note N7). A new
file appears on the page at the site's next build, with no change to the
site; the Atom feed of plan item 122 is built from the same files.

A note is named after its release's version, as `1.2.0.md`, or
`1.3.0-rc.1.md` for a pre-release, and starts with a frontmatter that gives
the version again, the day of the release, and, for a release that fixes a
vulnerability, `security: true`, which the page shows (PRD NFR-SEC-17):

```markdown
---
version: 1.2.0
date: 2027-03-01
security: true
---

Fixes a vulnerability of password reset, and adds the script view's export.

### Fixed

- …
```

The body is Markdown, under the page's own heading of the release, so its
headings start at `###`. Deprecations of the API are listed here too (PRD
FR-API-05). A note has no footnotes, whose links would lead to another
note's on the page that lists them all, and no images, which the site's
checks of its images cannot hold a note's to. Its links are absolute, as
`https://…`, since the release on GitHub shows the note too, where a link
such as `/docs/self-hosting` leads nowhere. One to a file of the repository
names the release's tag, as `…/blob/v1.2.0/deploy/README.md`, so that it
leads to the release's. The site's build fails on a note that is not named
after a version, whose frontmatter lacks the version or a valid date, that
says nothing, that has footnotes, or that has an image, rather than leave
the release off the page. This README is not a note.
