// Package restoration restores a project's draft from one of its snapshots
// (PRD FR-SNAP-05, plan note N148): it replaces the draft's content with what
// the snapshot holds of it, as one command of the pipeline (package
// commands), draft.restore, and so one entry of the operation log and one
// undo, which another, draft.revert, applies.
//
// What a snapshot holds is what the published format does: the boards, their
// nodes, outputs, and connections with their expressions, the variables, and
// the component types that components are of, with their definitions and the
// components. A restoration writes exactly that, so that a snapshot of the
// draft that it leaves would hold what the snapshot does, and what a diff of
// the draft into the snapshot shows beforehand is what it changes (AC1):
// each entity that the draft still has, in its trash or not, is changed where
// it differs, and keeps its ID, so that whatever refers to it, a comment, a
// saved play, or a game's translation, refers to it still; each that the
// snapshot lacks goes to the project's trash, with its comments and, of a
// board, its annotations, as when it is deleted, for as long as anything
// there; and each that the trash was purged of since is added again, under
// its ID (writer.resolve). What the format does not hold stays as the draft
// has it: the folders and what is in them, the places of the boards, the
// variables, and the components, the descriptions of boards and components,
// colours, sizes, quests, annotations, comments, and mutes (AC3).
//
// The client that restores has shown the user the diff and had it confirmed,
// which the command holds it to: it names the content hash of the draft that
// the diff was of, and is refused with ErrDraftChanged if the draft's content
// is another by then (AC1).
//
// The undo of a restoration would be as large as the project, more than the
// operation log's inverse, and the answer of a batch, may hold. So the
// restoration keeps what it replaces in a table, draft_restoration, by its
// command's ID, for as long as the operation log keeps the command, and its
// inverse names that ID alone. A revert keeps what it replaces in the same
// way, so that it is undone, which is the redo, by a revert of it.
package restoration

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/schemaversion"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
	"github.com/CyberCute-Studio/storycreep/server/internal/snapshot"
)

// The types of command that restore the draft.
const (
	// Restore replaces the draft's content with a snapshot's. Reverting it
	// undoes it.
	Restore commands.Type = "draft.restore"
	// Revert undoes a restoration, or another Revert, which redoes what that
	// one undid: it puts back what the command that its payload names
	// replaced. Reverting it undoes it.
	Revert commands.Type = "draft.revert"
)

// ErrDraftChanged is the reason of Restore's refusal of a draft whose content
// is not what the diff that was confirmed showed.
var ErrDraftChanged = errors.New("restoration: the draft's content has changed since the diff")

// commandField is the field of Revert's payload.
const commandField = "command_id"

// restorePayload is Restore's payload.
type restorePayload struct {
	SnapshotID string `json:"snapshot_id" doc:"The ID of the snapshot whose content replaces the draft's, but for the project's name and slug, which stay as they are: a ready one of the project's. One that is building or failed is answered with 409 snapshot_not_ready, one of a newer version of the published format that the server's cannot express with 409 schema_unrepresentable, and one that holds what the draft may not, as an imported one may, with 422 validation_failed"`
	DraftHash  string `json:"draft_hash" pattern:"^sha256:[0-9a-f]{64}$" doc:"The content hash of the draft that the confirmed diff was from, its from.contentHash, of POST /api/v1/projects/{project_id}/diff from draft into the snapshot: the command is answered with 409 draft_changed if the draft's content has another by now, so that nothing is replaced that the user was not shown (PRD FR-SNAP-05 AC1), but for what the draft's files stand in for, which the diff does not list: an expression that does not compile, and a reference to something in the trash"`
}

// revertPayload is Revert's payload.
type revertPayload struct {
	CommandID string `json:"command_id" format:"uuid" doc:"The command_id of the draft.restore, or of the draft.revert, to undo, as the undo of its batch gives it. It can be undone for as long as the operation log keeps it, unless the trash was purged of something that it changed, or another entity has a key or a slug that the undo would give back, or a branch would be left with two elses, or with an else and no conditional output: it is answered then with 409 slug_taken or key_taken for a slug or a key, and with 422 validation_failed for the others, unless a revision that it expects says so first."`
}

// touches are the kinds of entity that a restoration may change.
var touches = []ids.Kind{ids.Board, ids.Node, ids.BranchOutput, ids.Connection, ids.Variable, ids.ComponentType,
	ids.AttributeDef, ids.Component, ids.Folder, ids.Project}

// Register registers in r the commands that restore the draft, each of which
// changes it, so that an API token needs project:write for it (FR-AUTH-04),
// and needs the role "Restore draft from snapshot" (§5.6), an admin's. They
// change the project's entities of every kind of its content, so r has them
// registered already.
func Register(r *commands.Registry) {
	inverse := func(tx *commands.Tx) []commands.Step {
		return []commands.Step{{Type: Revert, Payload: revertPayload{CommandID: tx.CommandID().String()}}}
	}
	commands.Register(r, commands.Spec[restorePayload]{
		Type:       Restore,
		Capability: authz.RestoreDraft,
		Scope:      scope.ProjectWrite,
		Touches:    touches,
		Check: func(p restorePayload) input.FieldErrors {
			if _, err := ids.Decode(ids.Snapshot, p.SnapshotID); err != nil {
				return input.FieldErrors{{Field: "snapshot_id", Message: "is not a snapshot's ID: " + err.Error()}}
			}
			return nil
		},
		Inverse: func(_ context.Context, tx *commands.Tx, _ restorePayload) ([]commands.Step, error) {
			return inverse(tx), nil
		},
		Apply: applyRestore,
	})
	commands.Register(r, commands.Spec[revertPayload]{
		Type:       Revert,
		Capability: authz.RestoreDraft,
		Scope:      scope.ProjectWrite,
		Touches:    touches,
		Check: func(p revertPayload) input.FieldErrors {
			if _, err := ids.ParseUUID(p.CommandID); err != nil {
				return input.FieldErrors{{Field: commandField, Message: "is not a UUID in the form " +
					"xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"}}
			}
			return nil
		},
		Inverse: func(_ context.Context, tx *commands.Tx, _ revertPayload) ([]commands.Step, error) {
			return inverse(tx), nil
		},
		Apply: applyRevert,
	})
}

// applyRestore is Restore's Apply.
func applyRestore(ctx context.Context, tx *commands.Tx, p restorePayload) error {
	// Check refused a payload whose ID does not decode.
	id, _ := ids.Decode(ids.Snapshot, p.SnapshotID)
	files, err := snapshot.Files(ctx, tx, tx.WorkspaceID(), tx.ProjectID(), id)
	var notReady *snapshot.NotReadyError
	var unrepresentable *schemaversion.UnrepresentableError
	switch {
	case errors.Is(err, snapshot.ErrNotFound):
		return commands.Refuse("snapshot_id", "is not a snapshot of the project", nil)
	case errors.As(err, &notReady):
		return commands.Refuse("snapshot_id", fmt.Sprintf("is a snapshot that is %s, which has no files",
			notReady.Status), notReady)
	case errors.As(err, &unrepresentable):
		return commands.Refuse("snapshot_id", "is a snapshot whose content the version of the published format that "+
			"the server writes cannot express", unrepresentable)
	case err != nil:
		return err
	}
	// The project's lock, which the batch holds, keeps the draft as the hash
	// says it is until the restoration has written it.
	hash, err := snapshot.DraftHash(ctx, tx, tx.WorkspaceID(), tx.ProjectID())
	if errors.Is(err, pgx.ErrNoRows) {
		// Another command of the batch deletes the project before this one, or
		// restores it after.
		return commands.Refuse("draft_hash", "is not the content hash of the draft, which has none while the project "+
			"is in the trash: restore the project first", nil)
	}
	if err != nil {
		return err
	}
	if hash != p.DraftHash {
		return commands.Refuse("draft_hash", "is not the content hash of the draft, which has changed since the diff "+
			"that was confirmed", ErrDraftChanged)
	}
	for path, data := range files {
		if schemaversion.IsJSON(path) && holdsNUL(data) {
			// As with the texts and the names below, only an import brings
			// such a release.
			return commands.Refuse("snapshot_id", "is a snapshot of which a text holds a NUL character, which no "+
				"text of the draft may hold", nil)
		}
	}
	w := newWriter(tx)
	d, err := read(ctx, w.q, w.ws, w.project)
	if err != nil {
		return err
	}
	err = w.restore(ctx, d, files)
	// The published format does not bound everything that the draft does, as
	// the length of a text, or of a board's name, so a release that was
	// imported may hold what no command could set. What only the commands
	// bound, and not the database, checkLimits has refused by here.
	if errors.Is(err, errText) {
		return commands.Refuse("snapshot_id", "is a snapshot of which a text is none that the draft may hold, as one "+
			"that is too long", nil)
	}
	if constraint, ok := database.CheckViolation(err); ok {
		return commands.Refuse("snapshot_id", "is a snapshot whose content the draft may not hold, as a name that is "+
			"too long, by the database's check "+constraint, nil)
	}
	return err
}

// restore has the draft d hold what files, a snapshot's, hold.
func (w *writer) restore(ctx context.Context, d *draft, files schemaversion.Files) error {
	r, err := w.resolve(ctx, d, files)
	if err != nil {
		return err
	}
	if err := d.plan(r); err != nil {
		return err
	}
	return w.write(ctx, d)
}

// applyRevert is Revert's Apply.
func applyRevert(ctx context.Context, tx *commands.Tx, p revertPayload) error {
	// Check refused a payload whose ID does not parse.
	id, _ := ids.ParseUUID(p.CommandID)
	w := newWriter(tx)
	d, err := read(ctx, w.q, w.ws, w.project)
	if err != nil {
		return err
	}
	if err := w.planUndo(ctx, d, id); err != nil {
		return err
	}
	return w.write(ctx, d)
}
