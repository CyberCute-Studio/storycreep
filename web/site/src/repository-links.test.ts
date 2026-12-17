// The links of the repository's documents as the documentation shows them
// (repository-links.ts): a link to a document that the documentation shows
// leads to its page, any other to the file on GitHub, of the repository
// that the build's settings name.

import { describe, expect, test } from "vitest";
import { docsPathOf } from "./docs";
import { siteURL } from "./repository-links";
import type { Links } from "./settings";

const links: Links = {
  github: "https://github.com/example-studio/storycreep",
  ref: "main",
  docs: "/docs",
};

describe("a link of a document of the repository", () => {
  test("leads to the page of a document that the documentation shows, with its anchor", () => {
    expect(siteURL("deploy/README.md", "../docs/configuration.md", links)).toBe(
      "/docs/reference/configuration",
    );
    expect(
      siteURL("deploy/README.md", "../docs/configuration.md#keys", links),
    ).toBe("/docs/reference/configuration#keys");
    expect(
      siteURL(
        "deploy/README.md",
        "../web/site/src/content/docs/backup-and-restore.md",
        links,
      ),
    ).toBe("/docs/backup-and-restore");
    expect(
      siteURL(
        "web/site/src/content/docs/getting-started.md",
        "reference/expression-language.md",
        links,
      ),
    ).toBe("/docs/reference/expression-language");
  });

  test("leads to any other file of the repository on GitHub", () => {
    expect(siteURL("deploy/README.md", "docker-compose.yml", links)).toBe(
      "https://github.com/example-studio/storycreep/blob/main/deploy/docker-compose.yml",
    );
    expect(
      siteURL("deploy/README.md", "../CONTRIBUTING.md#the-web-app", links),
    ).toBe(
      "https://github.com/example-studio/storycreep/blob/main/CONTRIBUTING.md#the-web-app",
    );
    expect(
      siteURL(
        "godot/addons/storycreep/README.md",
        "/schema/published/README.md",
        links,
      ),
    ).toBe(
      "https://github.com/example-studio/storycreep/blob/main/schema/published/README.md",
    );
  });

  // Verifies: FR-PUB-01/AC4
  test("leads to the build's repository where it names the repository absolutely", () => {
    const file = "godot/addons/storycreep/README.md";
    expect(
      siteURL(file, "https://github.com/CyberCute-Studio/storycreep", links),
    ).toBe("https://github.com/example-studio/storycreep");
    expect(
      siteURL(
        file,
        "https://github.com/CyberCute-Studio/storycreep/releases?q=godot",
        links,
      ),
    ).toBe("https://github.com/example-studio/storycreep/releases?q=godot");
    // Another repository whose name starts alike is another repository.
    expect(
      siteURL(file, "https://github.com/CyberCute-Studio/storycreep-x", links),
    ).toBe("https://github.com/CyberCute-Studio/storycreep-x");
  });

  test("keeps an anchor of its page, and an absolute URL", () => {
    for (const url of [
      "#uploaded-files",
      "https://example.com/x",
      "mailto:a@example.com",
      "",
    ]) {
      expect(siteURL("deploy/README.md", url, links)).toBe(url);
    }
  });

  test("leads nowhere out of the repository", () => {
    expect(() => siteURL("deploy/README.md", "../../secret", links)).toThrow(
      /leads out of the repository/,
    );
  });

  test("leads to no file of a translation, whose page a link names by its path, but leads a translation's link to an English page to that page", () => {
    const czech = "web/site/src/content/docs-cs/getting-started.md";
    for (const [file, url] of [
      [czech, "narrative-model.md"],
      [czech, "./reference/expression-language.md#operators"],
      [czech, "."],
      [
        "deploy/README.md",
        "../web/site/src/content/docs-cs/getting-started.md",
      ],
    ] as const) {
      expect(() => siteURL(file, url, links), url).toThrow(
        /leads to a file of the documentation's translations/,
      );
    }
    expect(siteURL(czech, "../docs/narrative-model.md", links)).toBe(
      "/docs/narrative-model",
    );
    expect(
      siteURL(czech, "../../../../../deploy/docker-compose.yml", links),
    ).toBe(
      "https://github.com/example-studio/storycreep/blob/main/deploy/docker-compose.yml",
    );
  });

  test("names the page of a document or of the collection, and of no other file", () => {
    expect(docsPathOf("godot/addons/storycreep/README.md")).toBe("/docs/godot");
    expect(docsPathOf("web/site/src/content/docs/godot.mdx")).toBe(
      "/docs/godot",
    );
    expect(docsPathOf("web/site/src/content/docs.md")).toBeUndefined();
    expect(docsPathOf("README.md")).toBeUndefined();
  });
});
