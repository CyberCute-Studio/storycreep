import type { Usage } from "@storycreep/shared/api";
import { describe, expect, it } from "vitest";
import { usageKey } from "./usages";

describe("the key of a usage", () => {
  it("tells each site of a list from the others, and each attribute that one names", () => {
    const usages: Usage[] = [
      { site: "node_text", node_id: "nd_hello" },
      { site: "node_text", node_id: "nd_bye" },
      { site: "node_on_enter", node_id: "nd_hello" },
      { site: "connection_label", node_id: "nd_hello", connection_id: "cn_1" },
      { site: "connection_label", node_id: "nd_hello", connection_id: "cn_2" },
      {
        site: "branch_output_condition",
        node_id: "nd_which",
        branch_output_id: "bo_1",
      },
      {
        site: "branch_output_condition",
        node_id: "nd_which",
        branch_output_id: "bo_2",
      },
      { site: "component_description", component_id: "cmp_lamp" },
      { site: "component_description", component_id: "cmp_elara" },
      {
        site: "component_description",
        component_id: "cmp_elara",
        attribute_id: "atr_trust",
      },
      { site: "quest_description", quest_id: "qst_debt" },
      { site: "quest_description", quest_id: "qst_light" },
      {
        site: "quest_description",
        quest_id: "qst_light",
        attribute_id: "atr_trust",
      },
    ];
    expect(new Set(usages.map(usageKey)).size).toBe(usages.length);
  });
});
