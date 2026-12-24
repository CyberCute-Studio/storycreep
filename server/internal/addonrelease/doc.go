// Package addonrelease builds and checks a release of the Godot addon,
// godot/addons/storycreep (PRD §8.1, §8.7, FR-GODOT-10, plan note N114).
//
// The addon has a version of its own, which its plugin.cfg declares, and
// releases of its own: pushing the tag godot-addon-v<version> drafts one
// (.github/workflows/godot-addon-release.yml) once the release checklist's
// checks pass. MissingMinors is the checklist's item of FR-GODOT-10 AC4:
// every stable Godot minor released more than 30 days ago is in CI's Godot
// matrix. Build writes the release zip, and Check checks what a zip holds:
// the addon alone, laid out as the Godot Asset Library's installer expects,
// none of the synthetic schema version's test data, and a registry of the
// published format's versions whose newest is the newest real one
// (FR-DATA-03). AssetLibrary is the addon's entry in the Godot Asset
// Library, whose download is a release's zip, and AssetStore its entry in
// the Godot Asset Store, which the zip is uploaded to.
//
// Command addonrelease runs them, in CI, whose godot job builds and checks
// the zip on every run, and in the release workflow.
package addonrelease
