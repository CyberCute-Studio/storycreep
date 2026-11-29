// The client-side validation's report (plan item 93, note N100): the
// findings of the rules (validation.ts) of a draft, split by the mutes of
// the project's findings as the server's report splits them (PRD FR-DEP-03
// AC4), those that are not muted apart from those that are, each with its
// mute, and counted, so that the validation runs offline as it runs on the
// server (FR-OFF-05). A finding is muted where the project has a mute of
// its code on its entity, and its rule's severity is a warning's or an
// info's, never an error's, as the server's report reads a mute; a mute is
// of an entity whether or not the rules find what it silences, so the
// project's list of them (listValidationMutes), which the document holds
// (Doc.mutes), is what the report reads, rather than the muted findings of
// the server's last report.

import type { MuteItem, Report } from "@storycreep/shared/api";
import { muteKey } from "../document/doc";
import type { Draft } from "./draft";
import type { Index } from "./uses";
import { type AnalysisFinding, validate } from "./validation";

/** A finding of the client-side validation that is muted, with its mute. */
export type MutedFinding = AnalysisFinding & {
  readonly mute: MuteItem["mute"];
};

/**
 * The client-side validation's report of a draft: as the server's report
 * holds it, but for the messages of its findings, of which it has the
 * arguments (AnalysisFinding).
 */
export interface AnalysisReport {
  /** The seq of the draft that it validated. */
  readonly seq: number;
  /** The findings that are not muted, in the order of the server's report. */
  readonly findings: readonly AnalysisFinding[];
  /** The findings that are muted, each with its mute, in the order of findings. */
  readonly muted: readonly MutedFinding[];
  /** How many findings it holds of each severity, of those that are not muted, and how many are muted. */
  readonly counts: Report["counts"];
}

/**
 * Returns the report of the draft, whose index is index, as the server's
 * report holds it, its findings split by mutes, the project's every mute by
 * its key (muteKey), as Doc.mutes holds them.
 */
export function reportOf(
  draft: Draft,
  index: Index,
  mutes: ReadonlyMap<string, MuteItem>,
): AnalysisReport {
  const findings: AnalysisFinding[] = [];
  const muted: MutedFinding[] = [];
  const counts = { errors: 0, warnings: 0, infos: 0, muted: 0 };
  for (const f of validate(draft, index)) {
    const mute =
      f.severity === "error"
        ? undefined
        : mutes.get(muteKey(f.entity_id, f.code))?.mute;
    if (mute !== undefined) {
      muted.push({ ...f, mute });
      counts.muted++;
      continue;
    }
    findings.push(f);
    if (f.severity === "error") {
      counts.errors++;
    } else if (f.severity === "warning") {
      counts.warnings++;
    } else {
      counts.infos++;
    }
  }
  return { seq: draft.seq, findings, muted, counts };
}
