// What the demo says where the app says that it is offline (PRD FR-PUB-03,
// FR-OFF-03 AC3, plan note N154): the demo is the app without a connection,
// whose pages say what needs one, and what becomes of a change until the
// server has it, and none of it is true of a page that never has a server,
// nor that a rename of a key rewrites what names it, as the server does;
// nor has the demo the trash's page, which the app says that a deleted thing
// is in, and comes back from. The demo's catalogs give each of those messages the
// demo's own words, so that the pages, which say them, need not know which
// they are part of.

import {
  type Catalog,
  SOURCE_LOCALE,
  catalogs as shared,
} from "@storycreep/shared/i18n";

/** Names a message of the catalog, as t does, which keeps the catalog to the keys that the code names (pnpm i18n:extract). */
const t = (key: string) => key;

/** The demo's message in place of each of the app's that a page of the demo's may show of a server, or of the trash, with the same arguments. */
export const demoWords: Readonly<Record<string, string>> = {
  "attribute.convert_offline": t("demo.words.convert"),
  "attribute.delete_body": t("demo.words.deleted_attribute"),
  "attribute.error.key_taken": t("demo.words.attribute_key_taken"),
  "attribute.key_hint": t("demo.words.attribute_key"),
  "board.delete_intro": t("demo.words.deleted_board"),
  "board.error.slug_taken": t("demo.refused.slug_taken"),
  "board.kept": t("demo.words.kept"),
  "boards.delete_board_body": t("demo.words.deleted_board"),
  "boards.delete_folder_body": t("demo.words.folder_empty"),
  "boards.jumpers_offline": t("demo.words.jumpers"),
  "canvas.clipboard_offline": t("demo.words.clipboard"),
  "comments.offline": t("demo.words.comments"),
  "component_type.delete_body": t("demo.words.deleted_type"),
  "component_type.delete_intro": t("demo.words.type_unused"),
  "component_types.not_found": t("demo.words.type_unknown"),
  "components.not_found": t("demo.words.component_unknown"),
  "deletion.body_component": t("demo.words.deleted_component"),
  "deletion.body_variable": t("demo.words.deleted_variable"),
  "error.network": t("demo.words.not_kept"),
  "expr.error.unknown_node": t("demo.words.node_unknown"),
  "functions.deleted_kept": t("functions.deleted"),
  "functions.saved_kept": t("demo.words.function_kept"),
  "history.needs_connection": t("demo.words.history"),
  "inspector.duplicate_offline": t("demo.words.duplicate"),
  "inspector.speaker_unknown": t("demo.words.speaker_unknown"),
  "offline.analysis.local": t("demo.words.analysis"),
  "offline.analysis.unread": t("demo.words.unread"),
  "offline.analysis.unread_short": t("demo.words.unread"),
  "offline.image": t("demo.words.image"),
  "offline.needs_connection.body": t("demo.words.body"),
  "offline.needs_connection.short": t("demo.words.short"),
  "offline.needs_connection.title": t("demo.words.title"),
  "offline.upload": t("demo.words.upload"),
  "play.saved.offline": t("demo.words.saved_states"),
  "play.stand_in.connection_target": t("demo.words.play_connection_target"),
  "play.stand_in.reference_label": t("demo.words.play_reference_label"),
  "play.stand_in.reference_text": t("demo.words.play_reference_text"),
  "play.stand_in.speaker": t("demo.words.play_speaker"),
  "play.stand_in.target": t("demo.words.play_target"),
  "rename.intro_component": t("demo.words.rename_component"),
  "rename.intro_variable": t("demo.words.rename_variable"),
  "rename.preview_offline": t("demo.words.rename"),
  "variables.not_found": t("demo.words.variable_unknown"),
  "variables.organise_kept": t("demo.words.organised"),
};

/**
 * Returns catalogs with the demo's words. A locale that lacks one of them
 * lacks the message that it stands for too, so that both are shown in
 * English, as any message that a translation lacks, rather than the app's.
 */
export function demoCatalogs(
  catalogs: Readonly<Record<string, Catalog>> = shared,
): Record<string, Catalog> {
  return Object.fromEntries(
    Object.entries(catalogs).map(([locale, catalog]) => {
      const words = { ...catalog };
      for (const [key, word] of Object.entries(demoWords)) {
        const said = catalog[word];
        if (said !== undefined) {
          words[key] = said;
        } else if (locale !== SOURCE_LOCALE) {
          delete words[key];
        }
      }
      return [locale, words];
    }),
  );
}
