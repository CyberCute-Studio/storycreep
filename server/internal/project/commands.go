package project

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/retention"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
	"github.com/CyberCute-Studio/storycreep/server/internal/slug"
	"github.com/CyberCute-Studio/storycreep/server/internal/usage"
)

// The types of command of a project (PRD §5.7). Each applies to the project
// of its batch, which it names by its batch alone, so that its payload names
// no project.
const (
	// Rename renames the project, and keeps its slug; SetSlug changes its
	// slug, and Describe its description. Changing each back undoes it.
	Rename   commands.Type = "project.rename"
	SetSlug  commands.Type = "project.set_slug"
	Describe commands.Type = "project.describe"
	// UpdateSettings changes the settings that its payload names: the
	// project's default locale, its publish_min_role (FR-SNAP-01 AC3), and its
	// entry. Changing them back undoes it.
	UpdateSettings commands.Type = "project.update_settings"
	// Archive archives the project, which makes it read-only (FR-PROJ-01
	// AC2), and Unarchive unarchives it. Each undoes the other.
	Archive   commands.Type = "project.archive"
	Unarchive commands.Type = "project.unarchive"
	// Delete deletes the project to its workspace's trash (FR-PROJ-01 AC3),
	// and Restore restores it. Each undoes the other.
	Delete  commands.Type = "project.delete"
	Restore commands.Type = "project.restore"
)

// renamePayload is Rename's payload.
type renamePayload struct {
	Name string `json:"name" maxLength:"100" doc:"The project's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them"`
}

// slugPayload is SetSlug's payload.
type slugPayload struct {
	Slug string `json:"slug" doc:"The project's new slug: groups of lowercase ASCII letters and digits joined by single hyphens, as harbour, of at most 64 characters, that is not a name that Windows reserves for a device, such as con or com1. A slug that is not one is answered with 422 slug_invalid."`
}

// describePayload is Describe's payload.
type describePayload struct {
	Description string `json:"description" maxLength:"2000" doc:"The project's new description, of at most 2000 characters, which may be empty, without white space around it, and without control characters but line feeds and tabs"`
}

// SettingsPayload is UpdateSettings's payload. A setting that it leaves out
// stays as it is.
type SettingsPayload struct {
	DefaultLocale  *string       `json:"default_locale,omitempty" maxLength:"64" doc:"The locale of the project's text, as a BCP 47 tag of a language in its canonical form, such as en or cs-CZ"`
	PublishMinRole *string       `json:"publish_min_role,omitempty" enum:"editor,admin" doc:"The least role that may publish the project's snapshots"`
	Entry          *ProjectEntry `json:"entry,omitempty" doc:"The project's entry, which replaces its entry: without a board, the project has none. A board other than the entry's is one of the project's boards, in its trash or not, and a node, unless the entry keeps both its board and its node, is a node of that board, in the project's trash or not, or the command is answered with 422 validation_failed. Without a node, the flow starts at the board's entry node."`
}

// emptyPayload is the payload of a command that needs nothing but its
// project.
type emptyPayload struct{}

// touches are the kinds of entity that every command of a project touches.
var touches = []ids.Kind{ids.Project}

// The commands that a patch of the project applies (Update), Rename,
// Describe, and UpdateSettings, need the operation patchOperation of the
// actor's role, and the scope patchScope of their API token, which Update
// checks too for a patch that it does not apply, as the pipeline would
// check them.
const (
	patchOperation = authz.ChangeProjectSettings
	patchScope     = scope.ProjectWrite
)

// Register registers in r the project as an entity of the pipeline, whose
// revision a command expects as it does any entity's, and the project's
// commands, each of which changes its draft, so that an API token needs
// project:write for it (FR-AUTH-04). A change of the entry's board checks
// that the board is one of the project's, in its trash or not, and a change
// of its node that the node is one of that board's, in the trash or not; the
// validation reports an entry that no longer exists, or that is in the trash
// (FR-DEP-03, FR-DEP-04).
func Register(r *commands.Registry) {
	commands.RegisterEntity(r, commands.Entity{
		Kind: ids.Project,
		Revs: func(ctx context.Context, tx *commands.Tx, entities []ids.UUID) (map[ids.UUID]int64, error) {
			rows, err := queries.New(tx).ProjectRevs(ctx, queries.ProjectRevsParams{
				WorkspaceID: nullUUID(tx.WorkspaceID()), ID: nullUUID(tx.ProjectID()), Ids: uuids(entities)})
			if err != nil {
				return nil, err
			}
			revs := make(map[ids.UUID]int64, len(rows))
			for _, row := range rows {
				revs[row.ID.Bytes] = row.Rev
			}
			return revs, nil
		},
		States: func(ctx context.Context, tx *commands.Tx, entities []ids.UUID) (map[ids.UUID]any, error) {
			states := map[ids.UUID]any{}
			for _, id := range entities {
				if id != tx.ProjectID() {
					continue
				}
				p, err := read(ctx, tx)
				if err != nil {
					return nil, err
				}
				states[id] = stateOf(p)
			}
			return states, nil
		},
	})

	commands.Register(r, commands.Spec[renamePayload]{
		Type: Rename, Capability: patchOperation, Scope: patchScope, Touches: touches,
		// The step of the inverse writes back the stored name, which the text
		// rules may refuse (commands.Spec.CheckNew).
		CheckNew: func(p renamePayload) input.FieldErrors { return field("name", checkName(p.Name)) },
		Inverse: func(ctx context.Context, tx *commands.Tx, _ renamePayload) ([]commands.Step, error) {
			p, err := read(ctx, tx)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: Rename, Payload: renamePayload{Name: p.Name}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p renamePayload) error {
			return changed(tx)(queries.New(tx).UpdateProjectName(ctx, queries.UpdateProjectNameParams{Name: p.Name,
				UpdatedBy: nullUUID(tx.Actor().UserID), WorkspaceID: nullUUID(tx.WorkspaceID()),
				ID: nullUUID(tx.ProjectID())}))
		},
	})

	commands.Register(r, commands.Spec[slugPayload]{
		Type: SetSlug, Capability: patchOperation, Scope: patchScope, Touches: touches,
		Inverse: func(ctx context.Context, tx *commands.Tx, _ slugPayload) ([]commands.Step, error) {
			p, err := read(ctx, tx)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: SetSlug, Payload: slugPayload{Slug: p.Slug}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p slugPayload) error {
			var e *slug.Error
			if errors.As(slug.Check(p.Slug), &e) {
				return commands.Refuse("slug", e.Problem(), e)
			}
			return changed(tx)(queries.New(tx).UpdateProjectSlug(ctx, queries.UpdateProjectSlugParams{Slug: p.Slug,
				UpdatedBy: nullUUID(tx.Actor().UserID), WorkspaceID: nullUUID(tx.WorkspaceID()),
				ID: nullUUID(tx.ProjectID())}))
		},
	})

	commands.Register(r, commands.Spec[describePayload]{
		Type: Describe, Capability: patchOperation, Scope: patchScope, Touches: touches,
		CheckNew: func(p describePayload) input.FieldErrors {
			return field("description", checkDescription(p.Description))
		},
		Inverse: func(ctx context.Context, tx *commands.Tx, _ describePayload) ([]commands.Step, error) {
			p, err := read(ctx, tx)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: Describe, Payload: describePayload{Description: p.Description}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p describePayload) error {
			return changed(tx)(queries.New(tx).UpdateProjectDescription(ctx, queries.UpdateProjectDescriptionParams{
				Description: p.Description, UpdatedBy: nullUUID(tx.Actor().UserID),
				WorkspaceID: nullUUID(tx.WorkspaceID()), ID: nullUUID(tx.ProjectID())}))
		},
	})

	commands.Register(r, commands.Spec[SettingsPayload]{
		Type: UpdateSettings, Capability: patchOperation, Scope: patchScope, Touches: touches,
		Check: checkSettings,
		// The step of the inverse writes back the stored default locale, which
		// a later version of golang.org/x/text/language may write otherwise
		// in its canonical form (commands.Spec.CheckNew).
		CheckNew: checkNewSettings,
		Inverse: func(ctx context.Context, tx *commands.Tx, p SettingsPayload) ([]commands.Step, error) {
			cur, err := read(ctx, tx)
			if err != nil {
				return nil, err
			}
			// The inverse sets back exactly the settings that p sets.
			set := decodeSettings(cur.Settings)
			var back SettingsPayload
			if p.DefaultLocale != nil {
				back.DefaultLocale = &set.DefaultLocale
			}
			if p.PublishMinRole != nil {
				back.PublishMinRole = &set.PublishMinRole
			}
			if p.Entry != nil {
				back.Entry = &set.Entry
			}
			return []commands.Step{{Type: UpdateSettings, Payload: back}}, nil
		},
		Apply: applySettings,
	})

	commands.Register(r, commands.Spec[emptyPayload]{
		Type: Archive, Capability: authz.ChangeProjectSettings, Scope: scope.ProjectWrite, Touches: touches,
		Inverse: func(context.Context, *commands.Tx, emptyPayload) ([]commands.Step, error) {
			return []commands.Step{{Type: Unarchive, Payload: emptyPayload{}}}, nil
		},
		Apply: lifecycle(func(ctx context.Context, q *queries.Queries, by queries.ArchiveProjectParams) (int64, error) {
			return q.ArchiveProject(ctx, by)
		}, ""),
	})

	commands.Register(r, commands.Spec[emptyPayload]{
		Type: Unarchive, Capability: authz.ChangeProjectSettings, Scope: scope.ProjectWrite, Touches: touches,
		// A batch that unarchives the project may change its content too, as
		// the undo of a batch that archived it with other commands does.
		Archived: true, Unarchives: true,
		// Only an archived project, which counts towards none, adds to the
		// projects. Unarchiving one that is not undoes nothing. One in the
		// trash too is unarchived only by a batch that restores it (Restores),
		// which then counts it, but whose restoration, which the project's
		// archival keeps from adding to the projects, declares nothing, so the
		// unarchival declares it.
		Limits: []commands.Limit[emptyPayload]{{Key: entitlements.Projects, Adds: func(ctx context.Context,
			tx *commands.Tx, _ emptyPayload) (int64, error) {
			p, err := read(ctx, tx)
			if err != nil || !p.ArchivedAt.Valid {
				return 0, err
			}
			return 1, nil
		}}},
		Inverse: func(ctx context.Context, tx *commands.Tx, _ emptyPayload) ([]commands.Step, error) {
			p, err := read(ctx, tx)
			if err != nil || !p.ArchivedAt.Valid {
				return []commands.Step{}, err
			}
			return []commands.Step{{Type: Archive, Payload: emptyPayload{}}}, nil
		},
		Apply: lifecycle(func(ctx context.Context, q *queries.Queries, by queries.ArchiveProjectParams) (int64, error) {
			return q.UnarchiveProject(ctx, queries.UnarchiveProjectParams(by))
		}, ""),
	})

	commands.Register(r, commands.Spec[emptyPayload]{
		Type: Delete, Capability: authz.ManageProjects, Scope: scope.ProjectWrite, Touches: touches,
		// Deleting a project is session-only (FR-AUTH-04), through a batch
		// too.
		SessionOnly: true, Archived: true,
		Inverse: func(context.Context, *commands.Tx, emptyPayload) ([]commands.Step, error) {
			return []commands.Step{{Type: Restore, Payload: emptyPayload{}}}, nil
		},
		Apply: lifecycle(func(ctx context.Context, q *queries.Queries, by queries.ArchiveProjectParams) (int64, error) {
			// The project stays in the trash for as long as its workspace's
			// retention says when it is deleted, which a change of it sets
			// anew for every project in the trash by then, and the purge
			// for one whose deletion committed after the change, which read
			// the retention before it (Purge). Reading it under a lock that
			// the change waits for would take the workspace's lock after the
			// project's, which the change takes the other way around.
			kept, err := retention.Of(ctx, q, by.WorkspaceID.Bytes)
			if err != nil {
				return 0, err
			}
			return q.TrashProject(ctx, queries.TrashProjectParams{Trash: database.Interval(kept.Trash()),
				UpdatedBy: by.UpdatedBy, WorkspaceID: by.WorkspaceID, ID: by.ID})
		}, audit.ActionProjectDelete),
	})

	commands.Register(r, commands.Spec[emptyPayload]{
		Type: Restore, Capability: authz.ManageProjects, Scope: scope.ProjectWrite, Touches: touches,
		// A batch that restores the project may change its content too, as
		// the undo of a batch that deleted it with other commands does.
		SessionOnly: true, Archived: true, Trashed: true, Restores: true,
		// Only a project in the trash that is not archived adds to the
		// projects. Restoring one that is not in the trash undoes nothing.
		Limits: []commands.Limit[emptyPayload]{{Key: entitlements.Projects, Adds: func(ctx context.Context,
			tx *commands.Tx, _ emptyPayload) (int64, error) {
			p, err := read(ctx, tx)
			if err != nil || !p.DeletedAt.Valid || p.ArchivedAt.Valid {
				return 0, err
			}
			return 1, nil
		}}},
		Inverse: func(ctx context.Context, tx *commands.Tx, _ emptyPayload) ([]commands.Step, error) {
			p, err := read(ctx, tx)
			if err != nil || !p.DeletedAt.Valid {
				return []commands.Step{}, err
			}
			return []commands.Step{{Type: Delete, Payload: emptyPayload{}}}, nil
		},
		Apply: lifecycle(func(ctx context.Context, q *queries.Queries, by queries.ArchiveProjectParams) (int64, error) {
			return q.RestoreProject(ctx, queries.RestoreProjectParams(by))
		}, audit.ActionProjectRestore),
	})
}

// read reads the batch's project in its transaction, whether or not it is in
// the trash.
func read(ctx context.Context, tx *commands.Tx) (queries.Project, error) {
	row, err := queries.New(tx).ProjectAny(ctx, queries.ProjectAnyParams{WorkspaceID: nullUUID(tx.WorkspaceID()),
		ID: nullUUID(tx.ProjectID())})
	if err != nil {
		return queries.Project{}, fmt.Errorf("project: read the project: %w", err)
	}
	return row.Project, nil
}

// changed returns a function that reports the change of the batch's project
// to the revision that an update returned, with err, or reports nothing if
// the update found nothing to change, which it returns as pgx.ErrNoRows.
func changed(tx *commands.Tx) func(rev int64, err error) error {
	return func(rev int64, err error) error {
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil
		case err != nil:
			return fmt.Errorf("project: change the project: %w", err)
		}
		return tx.Changed(ids.Project, tx.ProjectID(), rev)
	}
}

// counted returns what the project p adds to its workspace's projects: 1 if
// it is neither archived nor in the trash, and 0 otherwise.
func counted(p queries.Project) int64 {
	if p.ArchivedAt.Valid || p.DeletedAt.Valid {
		return 0
	}
	return 1
}

// lifecycle returns the Apply of a command that archives, unarchives,
// deletes, or restores the batch's project with update, which returns the
// project's new revision, or pgx.ErrNoRows if the project is as the command
// would leave it already, and which records what the change adds to the
// workspace's projects, or takes from them, and to its boards and nodes, and,
// unless action is "", the event action in the audit log.
func lifecycle(update func(ctx context.Context, q *queries.Queries, by queries.ArchiveProjectParams) (int64, error),
	action audit.Action) func(ctx context.Context, tx *commands.Tx, _ emptyPayload) error {
	return func(ctx context.Context, tx *commands.Tx, _ emptyPayload) error {
		before, err := read(ctx, tx)
		if err != nil {
			return err
		}
		q := queries.New(tx)
		rev, err := update(ctx, q, queries.ArchiveProjectParams{UpdatedBy: nullUUID(tx.Actor().UserID),
			WorkspaceID: nullUUID(tx.WorkspaceID()), ID: nullUUID(tx.ProjectID())})
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("project: change the project: %w", err)
		}
		if err := tx.Changed(ids.Project, tx.ProjectID(), rev); err != nil {
			return err
		}
		after, err := read(ctx, tx)
		if err != nil {
			return err
		}
		if err := tx.AddUsage(usage.Projects, counted(after)-counted(before)); err != nil {
			return err
		}
		// The boards of a project in the workspace's trash count for nothing,
		// so that its purge, whose cascade records no delta, leaves the
		// workspace's boards as they are: deleting the project takes its
		// boards that are not in its own trash from them, and restoring it
		// adds them back. They are counted once every command of the batch
		// has applied, so that a board that a later command of the batch
		// creates, deletes, or restores, whose own delta counts it as a board
		// of a project that is not in the trash, is counted with the others,
		// and the batch adds the same to the boards whatever the order of its
		// commands. A batch of the project in the trash, which applies only
		// because it restores it, adds what the restoration counts alone,
		// which the deltas of its other commands, before the restoration or
		// after, are part of already, so the pipeline drops them
		// (commands.Tx.AddUsageOnceApplied). The batch holds the project's
		// lock, under which its boards change, so they are as counted until
		// it commits.
		// So do its nodes, alike.
		if before.DeletedAt.Valid != after.DeletedAt.Valid {
			sign := int64(1)
			if after.DeletedAt.Valid {
				sign = -1
			}
			if err := tx.AddUsageOnceApplied(usage.Boards, func(ctx context.Context) (int64, error) {
				boards, err := q.ProjectBoardCount(ctx, queries.ProjectBoardCountParams{
					WorkspaceID: nullUUID(tx.WorkspaceID()), ProjectID: nullUUID(tx.ProjectID())})
				if err != nil {
					return 0, fmt.Errorf("project: count the project's boards: %w", err)
				}
				return sign * boards, nil
			}); err != nil {
				return err
			}
			if err := tx.AddUsageOnceApplied(usage.Nodes, func(ctx context.Context) (int64, error) {
				nodes, err := q.ProjectNodeCount(ctx, queries.ProjectNodeCountParams{
					WorkspaceID: nullUUID(tx.WorkspaceID()), ProjectID: nullUUID(tx.ProjectID())})
				if err != nil {
					return 0, fmt.Errorf("project: count the project's nodes: %w", err)
				}
				return sign * nodes, nil
			}); err != nil {
				return err
			}
		}
		if action == "" {
			return nil
		}
		return tx.Audit(ctx, audit.Entry{Action: action, SubjectID: tx.ProjectID(), Result: audit.ResultSuccess})
	}
}

// checkSettings returns what is wrong with UpdateSettings's payload p that its
// schema cannot say, but for its default locale (checkNewSettings).
func checkSettings(p SettingsPayload) input.FieldErrors {
	if p.Entry != nil {
		if f, msg := checkEntry(*p.Entry); msg != "" {
			return field("entry."+f, msg)
		}
	}
	return nil
}

// checkNewSettings returns what is wrong with the default locale of
// UpdateSettings's payload p: a BCP 47 tag of a language, in its canonical
// form.
func checkNewSettings(p SettingsPayload) input.FieldErrors {
	if p.DefaultLocale == nil {
		return nil
	}
	switch locale, msg := canonicalLocale(*p.DefaultLocale); {
	case msg != "":
		return field("default_locale", msg)
	case locale != *p.DefaultLocale:
		return field("default_locale", "is not in its canonical form, "+locale)
	}
	return nil
}

// applySettings is UpdateSettings's Apply: it changes the settings that p
// names, and records a change of publish_min_role in the audit log
// (FR-SNAP-01 AC6).
func applySettings(ctx context.Context, tx *commands.Tx, p SettingsPayload) error {
	cur, err := read(ctx, tx)
	if err != nil {
		return err
	}
	previous := decodeSettings(cur.Settings)
	set := previous
	if p.DefaultLocale != nil {
		set.DefaultLocale = *p.DefaultLocale
	}
	if p.PublishMinRole != nil {
		set.PublishMinRole = *p.PublishMinRole
	}
	if p.Entry != nil {
		if err := checkEntryBoard(ctx, tx, previous.Entry, *p.Entry); err != nil {
			return err
		}
		if err := checkEntryNode(ctx, tx, previous.Entry, *p.Entry); err != nil {
			return err
		}
		set.Entry = *p.Entry
	}
	doc, err := json.Marshal(set)
	if err != nil {
		return fmt.Errorf("project: encode the settings: %w", err)
	}
	if err := changed(tx)(queries.New(tx).UpdateProjectSettings(ctx, queries.UpdateProjectSettingsParams{
		Settings: doc, UpdatedBy: nullUUID(tx.Actor().UserID), WorkspaceID: nullUUID(tx.WorkspaceID()),
		ID: nullUUID(tx.ProjectID())})); err != nil {
		return err
	}
	// An import gives a new project the role that its archive holds, which is
	// no change of its policy: its audit entry is project.import.
	if set.PublishMinRole == previous.PublishMinRole || tx.Populating() {
		return nil
	}
	return tx.Audit(ctx, audit.Entry{Action: audit.ActionProjectPublishPolicyChange, SubjectID: tx.ProjectID(),
		Result: audit.ResultSuccess, Metadata: map[string]any{"publish_min_role": set.PublishMinRole,
			"previous_publish_min_role": previous.PublishMinRole}})
}

// checkEntryBoard refuses the batch unless the board of the project's new
// entry is none, the board of its entry before, which may no longer exist,
// so that a change that keeps it is not refused for it, or one of the
// project's boards, in its trash or not (N32), so that the undo of a change
// of the entry from a board that was deleted since, which sets the board
// back, is not refused for it either; the validation reports an entry whose
// board is deleted (FR-DEP-03's ref_dangling). An ID names its board whatever
// the case of its letters, which the stored entry keeps as they were sent.
func checkEntryBoard(ctx context.Context, tx *commands.Tx, before, entry ProjectEntry) error {
	if entry.BoardID == "" {
		return nil
	}
	// Check refused an entry whose board's ID does not decode.
	board, _ := ids.Decode(ids.Board, entry.BoardID)
	if kept, err := ids.Decode(ids.Board, before.BoardID); err == nil && kept == board {
		return nil
	}
	_, err := queries.New(tx).BoardAny(ctx, queries.BoardAnyParams{WorkspaceID: nullUUID(tx.WorkspaceID()),
		ProjectID: nullUUID(tx.ProjectID()), ID: nullUUID(board)})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return commands.Refuse("entry.board_id", "is not a board of the project", nil)
	case err != nil:
		return fmt.Errorf("project: read the entry's board: %w", err)
	}
	return nil
}

// checkEntryNode refuses the batch unless the node of the project's new entry
// is none, the node of its entry before, on the board of its entry before,
// which may no longer exist, so that a change that keeps them is not refused
// for them, or a node of the project, in its trash or not, on the entry's
// board (plan note N32), so that the undo of a change of the entry from a node
// that was deleted since, which sets the node back, is not refused for it
// either; the validation reports an entry whose node is deleted (FR-DEP-03's
// ref_dangling). An ID names its entity whatever the case of its letters.
func checkEntryNode(ctx context.Context, tx *commands.Tx, before, entry ProjectEntry) error {
	if entry.NodeID == "" {
		return nil
	}
	// Check refused an entry whose IDs do not decode, or that has a node
	// without a board.
	node, _ := ids.Decode(ids.Node, entry.NodeID)
	board, _ := ids.Decode(ids.Board, entry.BoardID)
	keptBoard, boardErr := ids.Decode(ids.Board, before.BoardID)
	keptNode, nodeErr := ids.Decode(ids.Node, before.NodeID)
	if boardErr == nil && nodeErr == nil && keptBoard == board && keptNode == node {
		return nil
	}
	row, err := queries.New(tx).NodeAny(ctx, queries.NodeAnyParams{WorkspaceID: nullUUID(tx.WorkspaceID()),
		ProjectID: nullUUID(tx.ProjectID()), ID: nullUUID(node)})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return commands.Refuse("entry.node_id", "is not a node of the project", nil)
	case err != nil:
		return fmt.Errorf("project: read the entry's node: %w", err)
	case row.Node.BoardID.Bytes != board:
		return commands.Refuse("entry.node_id", "is a node of another board than entry.board_id", nil)
	}
	return nil
}

// field returns the problem msg of the payload's field name, or none if msg
// is "".
func field(name, msg string) input.FieldErrors {
	if msg == "" {
		return nil
	}
	return input.FieldErrors{{Field: name, Message: msg}}
}

// uuids returns entities as uuid columns.
func uuids(entities []ids.UUID) []pgtype.UUID {
	out := make([]pgtype.UUID, len(entities))
	for i, id := range entities {
		out[i] = nullUUID(id)
	}
	return out
}
