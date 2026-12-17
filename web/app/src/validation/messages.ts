// The messages of the findings that the page's own validation finds (plan
// item 93, note N100), which run offline on the project's document (PRD
// FR-OFF-05): the client-side engine gives each finding its message's
// arguments (analysis/validation.ts), and the page formats them with the
// app's catalog, in the user's locale, as the server formats them with its
// own, in the request's, for its report. The app's messages are the
// server's, in each locale that both have a catalog of (validation.<code>
// of server/internal/i18n/catalog/), which messages.test.ts holds them to,
// so that a finding found offline says what the server's report says of it.

import type { Finding, Report } from "@storycreep/shared/api";
import type { TFunction } from "i18next";
import type { AnalysisReport } from "../analysis/report";
import type { AnalysisFinding, Args, Code } from "../analysis/validation";

/** Returns the message of a finding of code, of the arguments args, in t's locale. */
export function findingMessage(t: TFunction, code: Code, args: Args): string {
  // Each key is written out, as the catalogs' extraction reads them from
  // the calls of t (CONTRIBUTING.md).
  switch (code) {
    case "expr_invalid":
      return t("validation.finding.expr_invalid", args);
    case "ref_dangling":
      return t("validation.finding.ref_dangling", args);
    case "jumper_broken":
      return t("validation.finding.jumper_broken", args);
    case "jumper_invalid":
      return t("validation.finding.jumper_invalid", args);
    case "branch_no_outputs":
      return t("validation.finding.branch_no_outputs", args);
    case "port_unconnected":
      return t("validation.finding.port_unconnected", args);
    case "var_read_never_written":
      return t("validation.finding.var_read_never_written", args);
    case "var_written_never_read":
      return t("validation.finding.var_written_never_read", args);
    case "node_unreachable":
      return t("validation.finding.node_unreachable", args);
    case "node_empty":
      return t("validation.finding.node_empty", args);
    case "choice_duplicate_label":
      return t("validation.finding.choice_duplicate_label", args);
    case "dead_end":
      return t("validation.finding.dead_end", args);
    case "speaker_missing":
      return t("validation.finding.speaker_missing", args);
    case "board_entry_missing":
      return t("validation.finding.board_entry_missing", args);
    case "connection_self":
      return t("validation.finding.connection_self", args);
    case "connection_parallel":
      return t("validation.finding.connection_parallel", args);
  }
}

/** Returns the finding f as the server's report holds it, with its message in t's locale. */
function asFinding(
  t: TFunction,
  { args, ...f }: AnalysisFinding & { mute?: Finding["mute"] },
): Finding {
  return { ...f, message: findingMessage(t, f.code, args) };
}

/** Returns report as the server's report holds it, each finding with its message in t's locale. */
export function asReport(t: TFunction, report: AnalysisReport): Report {
  return {
    seq: report.seq,
    counts: report.counts,
    findings: report.findings.map((f) => asFinding(t, f)),
    muted: report.muted.map((f) => asFinding(t, f)),
  };
}
