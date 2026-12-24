import { describe, expect, it } from "vitest";
import { boardPart } from "../document/doc";
import { projectParts } from "../document/whole";
import { analyse, type LocalAnalysis } from "../offline/analysis";
import { sampleFile, sampleProject } from "../test/sample";
import { readSample } from "./sample";

// The sample project as the demo reads it of its archive (PRD FR-PUB-03,
// FR-PROJ-05): the whole of it, which the page's own analysis finds as the
// server finds it, with the one warning and the graph that the sample is
// held to (server/internal/sample). demo.spec.ts compares it with what a
// server answers of the sample.

describe("the demo's sample project", () => {
  // Verifies: FR-PUB-03/AC2
  it("is the whole of the archive, the visitor's own", async () => {
    const { doc, project, workspace, account, session, entry } =
      await sampleProject();
    expect(project).toMatchObject({
      name: "The Lighthouse Keeper",
      slug: "the-lighthouse-keeper",
      role: "owner",
      workspace_id: workspace.id,
    });
    expect(session.user_id).toBe(account.id);
    expect(entry).toBe(project.entry?.board_id);
    expect(doc.boards.has(entry)).toBe(true);
    expect([...doc.parts].sort()).toEqual(
      [...projectParts, ...[...doc.boards.keys()].map(boardPart)].sort(),
    );
    expect(doc.boards.size).toBe(3);
    expect(doc.nodes.size).toBe(40);
    expect(doc.variables.size).toBe(6);
    expect(doc.components.size).toBe(4);
    // Every reference within the project leads to what it holds.
    for (const c of doc.connections.values()) {
      expect(doc.nodes.has(c.from_node_id), c.id).toBe(true);
      expect(doc.nodes.has(c.to_node_id), c.id).toBe(true);
    }
    for (const n of doc.nodes.values()) {
      expect(doc.boards.has(n.board_id), n.id).toBe(true);
    }
  });

  // Verifies: FR-PUB-03/AC2
  it("has the validation's one finding, and the graph that the server's view of it draws", async () => {
    const { doc } = await sampleProject();
    const analysis = analyse(doc, true) as LocalAnalysis;
    expect(typeof analysis).toBe("object");
    const { findings, counts } = analysis.validation();
    expect(findings.map((f) => f.code)).toEqual(["var_written_never_read"]);
    expect(counts).toMatchObject({ errors: 0, warnings: 1 });

    const want = JSON.parse(
      new TextDecoder().decode(sampleFile("dependencies.json")),
    ) as {
      boards: { name: string; inbound: number; outbound: number }[];
      edges: {
        from: string;
        to: string;
        kind: string;
        contributions: number;
      }[];
    };
    const graph = analysis.graph();
    const nameOf = (id: string) => doc.boards.get(id)?.name ?? id;
    const sorted = <T>(list: T[]) => list.map((e) => JSON.stringify(e)).sort();
    expect(
      sorted(
        graph.boards.map((b) => ({
          name: b.name,
          inbound: b.inbound,
          outbound: b.outbound,
        })),
      ),
    ).toEqual(sorted(want.boards));
    expect(
      sorted(
        graph.edges.map((e) => ({
          from: nameOf(e.from_board_id),
          to: nameOf(e.to_board_id),
          kind: e.kind,
          contributions: e.contributions,
        })),
      ),
    ).toEqual(sorted(want.edges));
  });

  it("refuses an archive that lacks one of its files", async () => {
    await expect(readSample(new Uint8Array(4))).rejects.toThrow();
  });
});
