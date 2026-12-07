// The release notes that the changelog is built from (releases.ts).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { compareVersions, readReleases } from "./releases";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Writes the notes to a new directory, and returns it. */
function notes(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "storycreep-release-notes-"));
  dirs.push(dir);
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(join(dir, name), data);
  }
  return dir;
}

describe("release notes", () => {
  test("are read newest first, with their dates, the security releases, and their bodies as HTML", async () => {
    const releases = await readReleases(
      notes({
        "README.md": "Not a note.",
        "1.0.0.md":
          "---\nversion: 1.0.0\ndate: 2027-01-10\n---\n\nThe first release.\n",
        "1.0.1.md":
          "---\nversion: 1.0.1\ndate: 2027-01-20\nsecurity: true\n---\n\n### Fixed\n\n- A **flaw**.\n",
        "1.1.0-rc.1.md":
          '---\nversion: "1.1.0-rc.1"\ndate: "2027-01-20"\n---\n\nA candidate.\n',
      }),
    );
    expect(releases.map((r) => [r.version, r.date, r.security])).toEqual([
      ["1.1.0-rc.1", "2027-01-20", false],
      ["1.0.1", "2027-01-20", true],
      ["1.0.0", "2027-01-10", false],
    ]);
    expect(releases[1].html).toContain("<strong>flaw</strong>");
    expect(releases[2].html).toContain("<p>The first release.</p>");
  });

  test("give their headings ids of their own release's, which no other heading of the page has", async () => {
    const releases = await readReleases(
      notes({
        "1.0.0.md":
          "---\nversion: 1.0.0\ndate: 2027-01-10\n---\n\n### Fixed\n\n- A.\n\n### Fixed\n\n- B.\n",
        "1.1.0.md":
          "---\nversion: 1.1.0\ndate: 2027-02-10\n---\n\n### Fixed\n\n- C.\n\n### Known *issues*\n\n- D.\n",
      }),
    );
    const ids = releases.map((r) =>
      [...r.html.matchAll(/<h3 id="([^"]*)"/g)].map((m) => m[1]),
    );
    expect(ids).toEqual([
      ["v1.1.0_fixed", "v1.1.0_known-issues"],
      ["v1.0.0_fixed", "v1.0.0_fixed-1"],
    ]);
  });

  test("fail the build on a note that would not be listed as it should", async () => {
    for (const [name, data, why] of [
      [
        "latest.md",
        "---\nversion: latest\ndate: 2027-01-10\n---\nx\n",
        "the name is not a version",
      ],
      [
        "1.0.0.md",
        "---\nversion: 1.0.1\ndate: 2027-01-10\n---\nx\n",
        "the frontmatter's version is not 1.0.0",
      ],
      [
        "1.0.0.md",
        "---\nversion: 1.0.0\ndate: 2027-02-30\n---\nx\n",
        "the frontmatter has no valid date",
      ],
      [
        "1.0.0.md",
        "---\nversion: 1.0.0\n---\nx\n",
        "the frontmatter has no valid date",
      ],
      [
        "1.0.0.md",
        "---\nversion: 1.0.0\ndate: 2027-01-10\nsecurity: yes please\n---\nx\n",
        "security is not true or false",
      ],
      [
        "1.0.0.md",
        "---\nversion: 1.0.0\ndate: 2027-01-10\n---\n\n",
        "the note says nothing",
      ],
    ]) {
      await expect(readReleases(notes({ [name]: data }))).rejects.toThrow(why);
    }
  });

  test("order versions as semantic versioning does", () => {
    const sorted = [
      "1.0.0",
      "1.0.0-rc.1",
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-rc.11",
      "1.0.0-rc.2",
      "0.9.10",
      "0.9.9",
    ].sort(compareVersions);
    expect(sorted).toEqual([
      "0.9.9",
      "0.9.10",
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-rc.1",
      "1.0.0-rc.2",
      "1.0.0-rc.11",
      "1.0.0",
    ]);
  });
});
