package quest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/board"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/keys"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

// The types of command of a quest (PRD §5.7). Each names the quest that it
// is about by its ID, id, and applies to the quest of the batch's project.
const (
	// Create creates a quest without a task, whose ID the client makes.
	// Deleting it to the trash undoes it.
	Create commands.Type = "quest.create"
	// Rename changes a quest's name, which leaves its key as it is, SetKey
	// its key, Describe its description, and SetCompletesItself whether it
	// completes itself once its tasks are done (FR-QUEST-05). Changing each
	// back undoes it.
	Rename             commands.Type = "quest.rename"
	SetKey             commands.Type = "quest.set_key"
	Describe           commands.Type = "quest.describe"
	SetCompletesItself commands.Type = "quest.set_completes_itself"
	// Move moves a quest into a folder of quests, or to the top, at a place
	// among the folder's children. Moving it back undoes it.
	Move commands.Type = "quest.move"
	// Delete deletes a quest to the project's trash, its tasks with it, and
	// Restore restores it, with the tasks that its deletion took, and the
	// folders above it that were deleted since. Each undoes the other
	// (FR-QUEST-01 AC3).
	Delete  commands.Type = "quest.delete"
	Restore commands.Type = "quest.restore"
)

// CreatePayload is Create's payload.
type CreatePayload struct {
	ID   string `json:"id" doc:"The new quest's ID, a qst_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2). A project has at most 500 quests that are not in its trash, and one more is answered with 422 validation_failed."`
	Name string `json:"name" maxLength:"100" doc:"The quest's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them"`
	Key  string `json:"key,omitempty" doc:"The quest's key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as ferrymans_debt, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other quest of the project has, of those that are not in its trash, which is answered with 409 key_taken. A variable, a component, and a task may have the same key. Without it, the key is derived from the name, as a component's is (PRD FR-COMP-02): its letters and digits in lowercase ASCII, without their accents, each run of other characters an underscore, with an underscore before it if it starts with a digit, or quest for a name without them, and with _2, _3, and so on after it if another quest of the project that is not in its trash has it, or it is a reserved word."`
	// Description is a pointer, so that a null leaves it out, as its absence
	// does, and so is CompletesItself, whose default is true.
	Description     *richtext.Doc `json:"description,omitempty" doc:"The quest's description, which a player reads, a rich-text document (PRD FR-TEXT-01), which may show a global variable's and a runtime attribute's value, and mention a component. A board's variable that it shows is stored, and is a validation error, ref_dangling, since a quest belongs to no board (PRD FR-QUEST-01, FR-DEP-03). Without it, an empty paragraph."`
	CompletesItself *bool         `json:"completes_itself,omitempty" doc:"Whether the quest completes once all of its tasks that are not optional are done (PRD FR-QUEST-05), rather than only when a script completes it. Without it, true."`
	FolderID        string        `json:"folder_id,omitempty" doc:"The ID of the folder of quests that the quest goes into, which is not deleted. Without it, the quest goes at the top."`
	Order           string        `json:"order,omitempty" maxLength:"128" pattern:"^[0-9A-Za-z]*[1-9A-Za-z]$" doc:"The quest's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, qst_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the quest goes after the last child."`
}

// renamePayload is Rename's payload.
type renamePayload struct {
	ID   string `json:"id" doc:"The quest's ID"`
	Name string `json:"name" maxLength:"100" doc:"The quest's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them. Its key stays as it is."`
}

// keyPayload is SetKey's payload.
type keyPayload struct {
	ID  string `json:"id" doc:"The quest's ID"`
	Key string `json:"key" doc:"The quest's new key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as ferrymans_debt, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other quest of the project has, of those that are not in its trash, which is answered with 409 key_taken. The quest keeps its ID."`
}

// describePayload is Describe's payload.
type describePayload struct {
	ID          string       `json:"id" doc:"The quest's ID"`
	Description richtext.Doc `json:"description" doc:"The quest's new description, which a player reads, a rich-text document (PRD FR-TEXT-01), which may show a global variable's and a runtime attribute's value, and mention a component. A board's variable that it shows is stored, and is a validation error, ref_dangling, since a quest belongs to no board (PRD FR-QUEST-01, FR-DEP-03). It may be an empty paragraph."`
}

// completesItselfPayload is SetCompletesItself's payload.
type completesItselfPayload struct {
	ID              string `json:"id" doc:"The quest's ID"`
	CompletesItself bool   `json:"completes_itself" doc:"Whether the quest completes once all of its tasks that are not optional are done (PRD FR-QUEST-05), rather than only when a script completes it"`
}

// movePayload is Move's payload.
type movePayload struct {
	ID       string `json:"id" doc:"The quest's ID"`
	FolderID string `json:"folder_id,omitempty" doc:"The ID of the folder of quests that the quest goes into, which is not deleted. Without it, the quest goes to the top."`
	Order    string `json:"order,omitempty" maxLength:"128" pattern:"^[0-9A-Za-z]*[1-9A-Za-z]$" doc:"The quest's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, qst_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the quest goes after the last child, or stays where it is if it is the last child of the folder already that is not deleted."`
}

// idPayload is the payload of a command that needs nothing but its quest's
// ID.
type idPayload struct {
	ID string `json:"id" doc:"The quest's ID"`
}

// registerQuests registers in r the commands of a quest.
func registerQuests(r *commands.Registry) {
	quest := []ids.Kind{ids.Quest}
	inFolder := []ids.Kind{ids.Quest, ids.Folder}
	op, sc := authz.ManageVariablesAndComponents, scope.ProjectWrite

	commands.Register(r, commands.Spec[CreatePayload]{
		Type: Create, Capability: op, Scope: sc, Touches: inFolder,
		Check: func(p CreatePayload) input.FieldErrors {
			return append(newID(ids.Quest, p.ID), optionalID(ids.Folder, "folder_id", p.FolderID)...)
		},
		CheckNew: func(p CreatePayload) input.FieldErrors { return field("name", checkName(p.Name)) },
		Inverse: func(_ context.Context, _ *commands.Tx, p CreatePayload) ([]commands.Step, error) {
			return []commands.Step{{Type: Delete, Payload: idPayload{ID: p.ID}}}, nil
		},
		Apply: applyCreate,
	})

	commands.Register(r, commands.Spec[renamePayload]{
		Type: Rename, Capability: op, Scope: sc, Touches: quest,
		Check:    func(p renamePayload) input.FieldErrors { return entityID(ids.Quest, "id", p.ID) },
		CheckNew: func(p renamePayload) input.FieldErrors { return field("name", checkName(p.Name)) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p renamePayload) ([]commands.Step, error) {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: Rename, Payload: renamePayload{ID: p.ID, Name: u.Name}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p renamePayload) error {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return err
			}
			return changed(tx, ids.Quest, u.ID)(queries.New(tx).UpdateQuestName(ctx, queries.UpdateQuestNameParams{
				Name: p.Name, UpdatedBy: by(tx), WorkspaceID: u.WorkspaceID, ProjectID: u.ProjectID, ID: u.ID}))
		},
	})

	commands.Register(r, commands.Spec[keyPayload]{
		Type: SetKey, Capability: op, Scope: sc, Touches: quest,
		Check: func(p keyPayload) input.FieldErrors { return entityID(ids.Quest, "id", p.ID) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p keyPayload) ([]commands.Step, error) {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: SetKey, Payload: keyPayload{ID: p.ID, Key: u.Key}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p keyPayload) error {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return err
			}
			q := queries.New(tx)
			if err := keys.Check(ctx, questKeyOwner(q, u.WorkspaceID, u.ProjectID), "key", p.Key, u.ID,
				"quest"); err != nil {
				return err
			}
			return changed(tx, ids.Quest, u.ID)(q.UpdateQuestKey(ctx, queries.UpdateQuestKeyParams{Key: p.Key,
				UpdatedBy: by(tx), WorkspaceID: u.WorkspaceID, ProjectID: u.ProjectID, ID: u.ID}))
		},
	})

	commands.Register(r, commands.Spec[describePayload]{
		Type: Describe, Capability: op, Scope: sc, Touches: quest,
		Check: func(p describePayload) input.FieldErrors { return entityID(ids.Quest, "id", p.ID) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p describePayload) ([]commands.Step, error) {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return nil, err
			}
			doc, err := richtext.Parse(u.Description)
			if err != nil {
				return nil, fmt.Errorf("quest: the description of the quest %s: %w", p.ID, err)
			}
			return []commands.Step{{Type: Describe, Payload: describePayload{ID: p.ID, Description: *doc}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p describePayload) error {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return err
			}
			doc, err := json.Marshal(p.Description)
			if err != nil {
				return fmt.Errorf("quest: encode the description: %w", err)
			}
			return changed(tx, ids.Quest, u.ID)(queries.New(tx).UpdateQuestDescription(ctx,
				queries.UpdateQuestDescriptionParams{Description: doc, UpdatedBy: by(tx), WorkspaceID: u.WorkspaceID,
					ProjectID: u.ProjectID, ID: u.ID}))
		},
	})

	commands.Register(r, commands.Spec[completesItselfPayload]{
		Type: SetCompletesItself, Capability: op, Scope: sc, Touches: quest,
		Check: func(p completesItselfPayload) input.FieldErrors { return entityID(ids.Quest, "id", p.ID) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p completesItselfPayload) ([]commands.Step, error) {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: SetCompletesItself, Payload: completesItselfPayload{ID: p.ID,
				CompletesItself: u.CompletesItself}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p completesItselfPayload) error {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return err
			}
			return changed(tx, ids.Quest, u.ID)(queries.New(tx).UpdateQuestCompletesItself(ctx,
				queries.UpdateQuestCompletesItselfParams{CompletesItself: p.CompletesItself, UpdatedBy: by(tx),
					WorkspaceID: u.WorkspaceID, ProjectID: u.ProjectID, ID: u.ID}))
		},
	})

	commands.Register(r, commands.Spec[movePayload]{
		Type: Move, Capability: op, Scope: sc, Touches: inFolder,
		Check: func(p movePayload) input.FieldErrors {
			return append(entityID(ids.Quest, "id", p.ID), optionalID(ids.Folder, "folder_id", p.FolderID)...)
		},
		Inverse: func(ctx context.Context, tx *commands.Tx, p movePayload) ([]commands.Step, error) {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: Move, Payload: movePayload{ID: p.ID, FolderID: encode(ids.Folder,
				u.FolderID), Order: u.Order}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p movePayload) error {
			u, err := liveQuest(ctx, tx, "id", p.ID)
			if err != nil {
				return err
			}
			q := queries.New(tx)
			folder, err := board.LiveFolder(ctx, q, u.WorkspaceID, u.ProjectID, board.KindQuest, "folder_id",
				p.FolderID)
			if err != nil {
				return err
			}
			order, err := board.SortKey(ctx, q, u.WorkspaceID, u.ProjectID, board.KindQuest, folder, p.Order,
				&board.Child{ID: u.ID, Parent: u.FolderID, Key: u.Order, Kind: ids.Quest})
			if err != nil {
				return err
			}
			return changed(tx, ids.Quest, u.ID)(q.MoveQuest(ctx, queries.MoveQuestParams{FolderID: folder,
				SortKey: order, UpdatedBy: by(tx), WorkspaceID: u.WorkspaceID, ProjectID: u.ProjectID, ID: u.ID}))
		},
	})

	commands.Register(r, commands.Spec[idPayload]{
		Type: Delete, Capability: op, Scope: sc, Touches: quest,
		Check: func(p idPayload) input.FieldErrors { return entityID(ids.Quest, "id", p.ID) },
		// Deleting a quest that is in the trash already does nothing, and its
		// undo nothing either.
		Inverse: func(ctx context.Context, tx *commands.Tx, p idPayload) ([]commands.Step, error) {
			u, err := anyQuest(ctx, tx, "id", p.ID)
			if err != nil || u.DeletedAt.Valid {
				return []commands.Step{}, err
			}
			return []commands.Step{{Type: Restore, Payload: idPayload{ID: p.ID}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p idPayload) error {
			u, err := anyQuest(ctx, tx, "id", p.ID)
			if err != nil || u.DeletedAt.Valid {
				return err
			}
			return changed(tx, ids.Quest, u.ID)(queries.New(tx).TrashQuest(ctx, queries.TrashQuestParams{
				UpdatedBy: by(tx), WorkspaceID: u.WorkspaceID, ProjectID: u.ProjectID, ID: u.ID}))
		},
	})

	commands.Register(r, commands.Spec[idPayload]{
		Type: Restore, Capability: op, Scope: sc, Touches: inFolder,
		Check: func(p idPayload) input.FieldErrors { return entityID(ids.Quest, "id", p.ID) },
		// Restoring a quest that is not in the trash does nothing, and its undo
		// nothing either. The undo of a restore deletes the quest, and then the
		// folders that the restore restored above it, from the nearest, each of
		// which then holds nothing that is not deleted.
		Inverse: func(ctx context.Context, tx *commands.Tx, p idPayload) ([]commands.Step, error) {
			u, err := anyQuest(ctx, tx, "id", p.ID)
			if err != nil || !u.DeletedAt.Valid {
				return []commands.Step{}, err
			}
			deleted, err := board.DeletedFolders(ctx, queries.New(tx), u.WorkspaceID, u.ProjectID, u.FolderID)
			if err != nil {
				return nil, err
			}
			return append([]commands.Step{{Type: Delete, Payload: idPayload{ID: p.ID}}},
				board.DeleteFolderSteps(deleted)...), nil
		},
		Apply: applyRestore,
	})
}

// applyCreate is Create's Apply.
func applyCreate(ctx context.Context, tx *commands.Tx, p CreatePayload) error {
	q := queries.New(tx)
	ws, project := nullUUID(tx.WorkspaceID()), nullUUID(tx.ProjectID())
	id := decoded(ids.Quest, p.ID)
	// A quest of the project with the ID is refused for its ID before
	// anything else is checked, as a variable's create is.
	if _, err := q.QuestAny(ctx, queries.QuestAnyParams{WorkspaceID: ws, ProjectID: project, ID: id}); err == nil {
		return commands.Refuse("id", "is the ID of a quest that exists already", commands.ErrIDTaken)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("quest: read the quest: %w", err)
	}
	if err := checkQuestRoom(ctx, q, ws, project); err != nil {
		return err
	}
	key := p.Key
	if key == "" {
		var err error
		if key, err = keys.Derive(ctx, func(ctx context.Context, stem string) ([]string, error) {
			return q.QuestKeysFrom(ctx, queries.QuestKeysFromParams{WorkspaceID: ws, ProjectID: project, Stem: stem})
		}, p.Name, "quest"); err != nil {
			return fmt.Errorf("quest: derive the quest's key: %w", err)
		}
	} else if err := keys.Check(ctx, questKeyOwner(q, ws, project), "key", key, pgtype.UUID{}, "quest"); err != nil {
		return err
	}
	folder, err := board.LiveFolder(ctx, q, ws, project, board.KindQuest, "folder_id", p.FolderID)
	if err != nil {
		return err
	}
	order, err := board.SortKey(ctx, q, ws, project, board.KindQuest, folder, p.Order, nil)
	if err != nil {
		return err
	}
	var description richtext.Doc
	if p.Description != nil {
		description = *p.Description
	}
	doc, err := json.Marshal(description)
	if err != nil {
		return fmt.Errorf("quest: encode the description: %w", err)
	}
	err = q.InsertQuest(ctx, queries.InsertQuestParams{ID: id, WorkspaceID: ws, ProjectID: project, FolderID: folder,
		SortKey: order, Key: key, Name: p.Name, Description: doc,
		CompletesItself: p.CompletesItself == nil || *p.CompletesItself, CreatedBy: by(tx)})
	if database.UniqueViolation(err, "quest_pkey") {
		// The ID is another workspace's, or another project's, whose rows this
		// transaction does not see.
		return commands.Refuse("id", "is the ID of a quest that exists already", commands.ErrIDTaken)
	}
	if err != nil {
		return fmt.Errorf("quest: add the quest: %w", err)
	}
	return tx.Changed(ids.Quest, id.Bytes, 1)
}

// applyRestore is Restore's Apply.
func applyRestore(ctx context.Context, tx *commands.Tx, p idPayload) error {
	u, err := anyQuest(ctx, tx, "id", p.ID)
	if err != nil || !u.DeletedAt.Valid {
		return err
	}
	q := queries.New(tx)
	// The quest in the trash, which nothing but its restore changes, keeps
	// its key, so the quest that has taken it is the one to change.
	if err := keys.Free(ctx, questKeyOwner(q, u.WorkspaceID, u.ProjectID), "id", u.Key, u.ID,
		"is a quest whose key another quest, which is not in the trash, has taken since it was deleted: change that "+
			"quest's key, or delete it, first"); err != nil {
		return err
	}
	if err := checkQuestRoom(ctx, q, u.WorkspaceID, u.ProjectID); err != nil {
		return err
	}
	if err := board.RestoreFolders(ctx, tx, q, u.WorkspaceID, u.ProjectID, u.FolderID); err != nil {
		return err
	}
	return changed(tx, ids.Quest, u.ID)(q.RestoreQuest(ctx, queries.RestoreQuestParams{UpdatedBy: by(tx),
		WorkspaceID: u.WorkspaceID, ProjectID: u.ProjectID, ID: u.ID}))
}

// checkQuestRoom refuses the batch, at the payload's id, the quest that a
// create or a restore adds to the project's quests, if the project has
// MaxQuests that are not in its trash already (FR-QUEST-01 AC5).
func checkQuestRoom(ctx context.Context, q *queries.Queries, ws, project pgtype.UUID) error {
	n, err := q.QuestCount(ctx, queries.QuestCountParams{WorkspaceID: ws, ProjectID: project})
	switch {
	case err != nil:
		return fmt.Errorf("quest: count the project's quests: %w", err)
	case n >= MaxQuests:
		return commands.Refuse("id", fmt.Sprintf("is a quest more than the %d that are not in the project's trash "+
			"already, the most that a project may have", MaxQuests), nil)
	}
	return nil
}

// questKeyOwner returns the owner of a key among the project's quests.
func questKeyOwner(q *queries.Queries, ws, project pgtype.UUID) keys.Owner {
	return func(ctx context.Context, key string) (pgtype.UUID, error) {
		return q.QuestWithKey(ctx, queries.QuestWithKeyParams{WorkspaceID: ws, ProjectID: project, Key: key})
	}
}

// anyQuest returns the quest of the batch's project whose ID is id, a
// quest's ID at the payload's field at that its Check checked, whether or not
// it is in the trash, or refuses the batch if the project has no such quest.
func anyQuest(ctx context.Context, tx *commands.Tx, at, id string) (queries.Quest, error) {
	row, err := queries.New(tx).QuestAny(ctx, queries.QuestAnyParams{WorkspaceID: nullUUID(tx.WorkspaceID()),
		ProjectID: nullUUID(tx.ProjectID()), ID: decoded(ids.Quest, id)})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return queries.Quest{}, commands.Refuse(at, "is not a quest of the project", nil)
	case err != nil:
		return queries.Quest{}, fmt.Errorf("quest: read the quest: %w", err)
	}
	return row.Quest, nil
}

// liveQuest returns the quest of the batch's project whose ID is id as
// anyQuest does, or refuses the batch if it is in the trash, where nothing
// but restoring it changes it.
func liveQuest(ctx context.Context, tx *commands.Tx, at, id string) (queries.Quest, error) {
	u, err := anyQuest(ctx, tx, at, id)
	if err == nil && u.DeletedAt.Valid {
		return queries.Quest{}, commands.Refuse(at, "is a quest in the project's trash, which only restoring it "+
			"changes", nil)
	}
	return u, err
}
