# The authoring export format

An authoring export is a zip of a project's authoring data (PRD FR-DATA-01): what a backup or a move to another instance needs, which the published game format leaves out. `POST /api/v1/projects/{project_id}/authoring-exports` asks for one, a job builds it, and the user who asked for it downloads it for seven days.

[`v1/archive.schema.json`](v1/archive.schema.json) is the JSON Schema of version 1. The server generates it from the Go types of `server/internal/authoring`, and `go test ./...` fails when it is out of date: run `go test ./internal/authoring -run TestSchemaFile -update` in `server/`. It describes an object of the archive's JSON files by their paths, so a consumer validates each file against the property of its path.

**A full export contains personal data**: the comments, and the display names of the people who wrote, resolved, or are mentioned in them, saved play states, muted findings, or published releases, and the names that the testers of a playtest gave with their feedback. The archive's README says so too. A content-only export leaves all of it out.

## Layout

| Path | Holds | In |
| --- | --- | --- |
| `README.md` | What this archive holds, and the personal-data notice | every archive |
| `authoring.json` | The manifest: the format and its version, the project, the source, the profile, each section with its item count and SHA-256, and what was left out | every archive |
| `draft/project.json` | The project's name, slug, description, and settings, and, in `functions`, the host functions that it declares (PRD FR-EXPR-05), left out for none, so that a server older than they are refuses an archive that holds any, rather than drop them | an archive of the draft |
| `draft/folders.json`, `boards.json`, `variables.json`, `component_types.json`, `components.json`, `quests.json`, `nodes.json`, `branch_outputs.json`, `connections.json` | The draft's entities, outside its trash, each by its public ID. A quest holds its tasks (PRD FR-QUEST-01), and `quests.json` is left out, and not listed, for a project that has neither a quest nor a folder of quests, so that a server older than the quests are refuses an archive that holds any, naming the section, and imports one that does not | an archive of the draft |
| `draft/expressions.json` | The source of each expression, by its owner and field. An import compiles them again, so no AST is held | an archive of the draft |
| `draft/validation_mutes.json` | The muted warnings and infos of entities outside the trash | an archive of the draft |
| `release/…` | The files of the release, byte for byte, in the published layout | an archive of a release |
| `comments.json` | The threads that are shown. A root that was deleted keeps its place without its body or its author. The feedback of a playtest (FR-PLAY-07) has no author, and holds the version that was played, the playtest link's name, and the name that the tester gave, if any. No playtest link is in an archive | the full profile |
| `play_states.json` | The saved play states, each as it was saved, with the values that answered its host functions' calls in `stubs`, left out for none | the full profile |
| `annotations.json` | The group frames and the notes of the boards (FR-EDIT-12), each with its board, its geometry, and its text | the full profile |
| `people.json` | The ID and display name of everyone whom the archive names. Never an email address | the full profile |
| `releases/index.json`, `releases/<snapshot ID>/…` | Every ready release, with its metadata and its files byte for byte | unless left out |
| `assets/index.json`, `assets/<ID's body>.<extension>` | The project's assets, node cover images among them, as they were uploaded | unless left out |

A section that the manifest does not list is not in the archive. A file's items are in a stable order, by ID where they have one. A draft's field that names what is in the trash is left unset, as the archive does not hold it: the project's entry board or node, a jumper's target, a board's entry node, or an element's speaker. A reference inside a rich text or an expression's source stays as its author wrote it, so it may name what the archive does not hold, as it dangles in the draft, where validation reports it. A play state is held as it was saved, so its cursor, its values, and their names may name a node, a variable, or an attribute that has gone to the trash since, which a load drops and reports (FR-PLAY-05).

## An archive of a release

A release holds only what a game needs, so an archive of one has no folders, no component descriptions, no quests, and none of the other data that only the draft holds. Its comments, play states, and annotations are those of the project when the archive was made: a comment whose thread's target is in the release, a play state with no cursor or whose cursor's node is in the release, and an annotation whose board is in the release. The others are left out, and `leftOut` in the manifest and the README count them, so that nothing goes missing silently. What is in the project's trash is neither exported nor counted, and the README says so: that includes a thread whose target the draft has deleted since, even where the release still has that target.

## Importing

`POST /api/v1/workspaces/{workspace_id}/project-imports` begins an import, or `storycreep import` runs one from a file. An import creates a new project, all or nothing, and its failure names what it refused. It:

- refuses a zip with a member outside the archive, a link, an encrypted member, a path twice, or more than the guards allow (PRD NFR-SEC-13), and any member that no section of the manifest accounts for;
- refuses an archive of more than 4,000 assets, as its one transaction holds a database lock for each, and a release that holds an asset's file, which no build writes;
- refuses a format or a schema version newer than the server reads, and any section that it cannot import, naming it, as a server of before FR-EDIT-12 does a non-empty `annotations` section, and as that server refuses the manifest of an archive of a release whose `leftOut` counts annotations, a field that it does not know, and as a server of before FR-PLAY-07 refuses a `comments.json` that holds the feedback of a playtest, whose `playtest` it does not know, though it imports a content-only archive of the same project, and as a server of before FR-QUEST-01 refuses the `quests` section;
- refuses a section or manifest whose object holds one key twice, as what was validated would not be what is read;
- checks each file against its SHA-256 and the schema above, and verifies every release: its files' hashes, its content hash, its schema, its references, and its ASTs, naming the release's version and the check that failed;
- keeps the archive's IDs unless one is in use on the instance, or fresh IDs are asked for, and then writes every reference to them anew;
- compiles every expression from its source, as the archive holds no AST of the draft's;
- attributes what a member of the workspace wrote to them, and what anyone else wrote to an imported user with the name in `people.json`;
- imports an archive of a release as a project whose draft is that release, and one without its assets without the references to them, which its report counts.

## Versions

`formatVersion` changes with any change that an importer could misread, and each version has a schema of its own at its path. The section registry, `authoring.Sections`, is the one list of what the format holds: a table of authoring data joins a section there, or `authoring.NotExported` with why not, which `TestEveryProjectTableIsAccounted` checks, and plan item 84's import reads the same list.
