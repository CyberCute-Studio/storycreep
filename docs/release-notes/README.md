# Release notes

One Markdown file for each release of Storycreep, which the public site's
`/changelog` lists, newest first (PRD FR-PUB-01 AC5, plan note N7), and
its Atom feed, `/changelog.atom`, has as an entry each, as `/cs/changelog`
and `/cs/changelog.atom` do in Czech, with the notes in English (PRD
FR-PUB-09, plan note N135). A new file appears on the page and in the feed
at the site's next build, with no change to the site.

A note is named after its release's version, as `1.2.0.md`, or
`1.3.0-rc.1.md` for a pre-release, and starts with a frontmatter that gives
the version again, the day of the release, and, for a release that fixes a
vulnerability, `security: true`, which the page shows, and the feed's entry
in its title and its category, `security` (PRD NFR-SEC-17):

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
headings start at `###`. A note has no footnotes, whose links would lead to another
note's on the page that lists them all, and no images, which the site's
checks of its images cannot hold a note's to. Its links are absolute, as
`https://…`, since the release on GitHub shows the note too, where a link
such as `/docs/self-hosting` leads nowhere. One to a file of the repository
names the release's tag, as `…/blob/v1.2.0/deploy/README.md`, so that it
leads to the release's. The site's build fails on a note that is not named
after a version, whose frontmatter lacks the version or a valid date, that
says nothing, that has footnotes, or that has an image, rather than leave
the release off the page. This README is not a note.

## Deprecations of the API

The note of a release that deprecates parts of the API lists each under
`### Deprecated` (PRD FR-API-05), in an item of its own that starts with the
part's name in backticks, as the OpenAPI document writes it, and gives its
sunset, the day until which it works at least:

```markdown
### Deprecated

- `GET /api/v1/things`: use `GET /api/v1/items` instead. It works until
  2027-10-01, and in 0.4 and 0.5, at least.
- `sort` of `GET /api/v1/items`: use `order` instead. It works until
  2027-10-01, and in 0.4 and 0.5, at least.
- `ItemBody.colour`: read `color` instead. It is there until 2027-10-01, and
  in 0.4 and 0.5, at least.
```

The first is an operation, the second a parameter of one, and the third a
field of one of the document's schemas. An item is one paragraph, and the
section may group its items under headings of its own, from `####`.
`go run ./cmd/release check`, in `server/`, fails on a note that lacks a
deprecation that its release brings, and names the item that it needs. It
reads the note line by line, so it takes a section in a block of code or in a
comment, which the changelog does not show as one, for the note's. The note of
a release that removes a part whose support is over says so too, under
`### Removed`, which no check holds it to.
[`CONTRIBUTING.md`](../../CONTRIBUTING.md#deprecating-a-part-of-the-api) says
how a part is deprecated and removed.
