// Package godot tests what the Godot addon's own GUT suite (godot/test)
// cannot of the addon in the repository's godot directory: that CI's Godot
// job tests every Godot minor of the range that the addon declares (PRD
// FR-GODOT-10), and runs the GUT suite and the example game headless in each
// (FR-GODOT-09), that the addon's README names the range, that a game that
// CI exports of the addon's project carries the addon's runtime alone (§8.4,
// §8.7), and the example with its narrative, and that what the addon knows
// of the expression language, its ast_version and built-ins, is the Go
// language's (FR-GODOT-04). It has only tests, and the binary does not use
// it.
//
// The test of the exported game runs only when STORYCREEP_TEST_GODOT_PACK
// names the game's pack, which godot --export-pack writes.
package godot
