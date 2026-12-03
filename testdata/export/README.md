# The server's export of a release

`fixture-v1.zip` is the zip that the server answers the export of a release with (PRD FR-SYNC-01, FR-SNAP-02) when the release's stored files are the published format's fixture project of version 1, [`schema/fixtures/v1`](../../schema/fixtures/v1): a member of each file at its path, in the order of their paths, compressed with Deflate, with no member of a folder and one fixed modification time, as `snapshot.Export.Zip` writes it. Its manifest names the fixture's own project and release.

It holds FR-SNAP-02 AC1 across the server and the Godot addon, whose tests cannot run each other:

- `TestExportZipFixture` (`server/internal/httpserver`) exports such a release, both as the web app downloads it, without `schema`, and as the addon fetches it, at version 1, the release's own, and fails unless each holds this zip's members, in its order, byte for byte, and they are the fixture's files.
- `test_the_servers_export_is_applied_byte_for_byte` (`godot/test/pull/test_apply.gd`) keeps this zip in the addon's snapshot cache, as a review does, applies it into a game that holds no files yet, and fails unless the game's files are its members, byte for byte.

A client compares an export's files, not its zip's bytes, which another release of Go may compress otherwise, so the Go test reads the members alone. After a change of what the export holds, write the zip again by running `go test ./internal/httpserver -run TestExportZipFixture -update` in `server/`.
