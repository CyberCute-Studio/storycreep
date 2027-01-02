package quest

import (
	"context"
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
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

// The types of command of a task of a quest (PRD §5.7). Each names the task
// that it is about by its ID, id, and applies to the task of the batch's
// project.
const (
	// CreateTask adds a task to a quest, which is then fixed, and whose ID
	// the client makes. Deleting it to the trash undoes it.
	CreateTask commands.Type = "quest_task.create"
	// RenameTask changes a task's name, which leaves its key as it is,
	// SetTaskKey its key, and SetTaskOptional whether its quest completes
	// itself without it (FR-QUEST-05). Changing each back undoes it.
	RenameTask      commands.Type = "quest_task.rename"
	SetTaskKey      commands.Type = "quest_task.set_key"
	SetTaskOptional commands.Type = "quest_task.set_optional"
	// MoveTask places a task among its quest's. Moving it back undoes it.
	MoveTask commands.Type = "quest_task.move"
	// DeleteTask deletes a task to the project's trash, and RestoreTask
	// restores it, in its place. Each undoes the other.
	DeleteTask  commands.Type = "quest_task.delete"
	RestoreTask commands.Type = "quest_task.restore"
)

// CreateTaskPayload is CreateTask's payload.
type CreateTaskPayload struct {
	ID       string `json:"id" doc:"The new task's ID, a tsk_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2)"`
	QuestID  string `json:"quest_id" doc:"The ID of the quest that the task is added to, which is not in the project's trash, which has fewer than 50 tasks that are not, and which is fixed once the task is created"`
	Name     string `json:"name" maxLength:"100" doc:"The task's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them"`
	Key      string `json:"key,omitempty" doc:"The task's key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as find_the_oar, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other task of the quest has, of those that are not in the project's trash, which is answered with 409 key_taken. A task of another quest may have the same key. Without it, the key is derived from the name, as a component's is (PRD FR-COMP-02): its letters and digits in lowercase ASCII, without their accents, each run of other characters an underscore, with an underscore before it if it starts with a digit, or task for a name without them, and with _2, _3, and so on after it if another task of the quest that is not in the project's trash has it, or it is a reserved word."`
	Optional bool   `json:"optional,omitempty" doc:"Whether the quest completes itself without the task (PRD FR-QUEST-05). Without it, false."`
	Order    string `json:"order,omitempty" maxLength:"128" pattern:"^[0-9A-Za-z]*[1-9A-Za-z]$" doc:"The task's place among its quest's. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the tasks by its bytes, and those with the same key by their IDs without the prefix, tsk_, compared by their bytes too: pick one between the keys of the tasks that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the task goes after the quest's last."`
}

// renameTaskPayload is RenameTask's payload.
type renameTaskPayload struct {
	ID   string `json:"id" doc:"The task's ID"`
	Name string `json:"name" maxLength:"100" doc:"The task's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them. Its key stays as it is."`
}

// taskKeyPayload is SetTaskKey's payload.
type taskKeyPayload struct {
	ID  string `json:"id" doc:"The task's ID"`
	Key string `json:"key" doc:"The task's new key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as find_the_oar, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other task of the quest has, of those that are not in the project's trash, which is answered with 409 key_taken. The task keeps its ID."`
}

// taskOptionalPayload is SetTaskOptional's payload.
type taskOptionalPayload struct {
	ID       string `json:"id" doc:"The task's ID"`
	Optional bool   `json:"optional" doc:"Whether the quest completes itself without the task (PRD FR-QUEST-05)"`
}

// moveTaskPayload is MoveTask's payload.
type moveTaskPayload struct {
	ID    string `json:"id" doc:"The task's ID"`
	Order string `json:"order,omitempty" maxLength:"128" pattern:"^[0-9A-Za-z]*[1-9A-Za-z]$" doc:"The task's place among its quest's. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the tasks by its bytes, and those with the same key by their IDs without the prefix, tsk_, compared by their bytes too: pick one between the keys of the tasks that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the task goes after the quest's last, or stays where it is if it is the last already that is not deleted."`
}

// taskIDPayload is the payload of a command that needs nothing but its
// task's ID.
type taskIDPayload struct {
	ID string `json:"id" doc:"The task's ID"`
}

// registerTasks registers in r the commands of a task.
func registerTasks(r *commands.Registry) {
	task := []ids.Kind{ids.QuestTask}
	op, sc := authz.ManageVariablesAndComponents, scope.ProjectWrite

	commands.Register(r, commands.Spec[CreateTaskPayload]{
		Type: CreateTask, Capability: op, Scope: sc, Touches: []ids.Kind{ids.QuestTask, ids.Quest},
		Check: func(p CreateTaskPayload) input.FieldErrors {
			return append(newID(ids.QuestTask, p.ID), entityID(ids.Quest, "quest_id", p.QuestID)...)
		},
		CheckNew: func(p CreateTaskPayload) input.FieldErrors { return field("name", checkName(p.Name)) },
		Inverse: func(_ context.Context, _ *commands.Tx, p CreateTaskPayload) ([]commands.Step, error) {
			return []commands.Step{{Type: DeleteTask, Payload: taskIDPayload{ID: p.ID}}}, nil
		},
		Apply: applyCreateTask,
	})

	commands.Register(r, commands.Spec[renameTaskPayload]{
		Type: RenameTask, Capability: op, Scope: sc, Touches: task,
		Check:    func(p renameTaskPayload) input.FieldErrors { return entityID(ids.QuestTask, "id", p.ID) },
		CheckNew: func(p renameTaskPayload) input.FieldErrors { return field("name", checkName(p.Name)) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p renameTaskPayload) ([]commands.Step, error) {
			t, err := liveTask(ctx, tx, p.ID)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: RenameTask, Payload: renameTaskPayload{ID: p.ID, Name: t.Name}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p renameTaskPayload) error {
			t, err := liveTask(ctx, tx, p.ID)
			if err != nil {
				return err
			}
			return changed(tx, ids.QuestTask, t.ID)(queries.New(tx).UpdateQuestTaskName(ctx,
				queries.UpdateQuestTaskNameParams{Name: p.Name, UpdatedBy: by(tx), WorkspaceID: t.WorkspaceID,
					ProjectID: t.ProjectID, ID: t.ID}))
		},
	})

	commands.Register(r, commands.Spec[taskKeyPayload]{
		Type: SetTaskKey, Capability: op, Scope: sc, Touches: task,
		Check: func(p taskKeyPayload) input.FieldErrors { return entityID(ids.QuestTask, "id", p.ID) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p taskKeyPayload) ([]commands.Step, error) {
			t, err := liveTask(ctx, tx, p.ID)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: SetTaskKey, Payload: taskKeyPayload{ID: p.ID, Key: t.Key}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p taskKeyPayload) error {
			t, err := liveTask(ctx, tx, p.ID)
			if err != nil {
				return err
			}
			q := queries.New(tx)
			if err := keys.Check(ctx, taskKeyOwner(q, t.WorkspaceID, t.ProjectID, t.QuestID), "key", p.Key, t.ID,
				"task of the quest"); err != nil {
				return err
			}
			return changed(tx, ids.QuestTask, t.ID)(q.UpdateQuestTaskKey(ctx, queries.UpdateQuestTaskKeyParams{
				Key: p.Key, UpdatedBy: by(tx), WorkspaceID: t.WorkspaceID, ProjectID: t.ProjectID, ID: t.ID}))
		},
	})

	commands.Register(r, commands.Spec[taskOptionalPayload]{
		Type: SetTaskOptional, Capability: op, Scope: sc, Touches: task,
		Check: func(p taskOptionalPayload) input.FieldErrors { return entityID(ids.QuestTask, "id", p.ID) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p taskOptionalPayload) ([]commands.Step, error) {
			t, err := liveTask(ctx, tx, p.ID)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: SetTaskOptional, Payload: taskOptionalPayload{ID: p.ID,
				Optional: t.Optional}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p taskOptionalPayload) error {
			t, err := liveTask(ctx, tx, p.ID)
			if err != nil {
				return err
			}
			return changed(tx, ids.QuestTask, t.ID)(queries.New(tx).UpdateQuestTaskOptional(ctx,
				queries.UpdateQuestTaskOptionalParams{Optional: p.Optional, UpdatedBy: by(tx),
					WorkspaceID: t.WorkspaceID, ProjectID: t.ProjectID, ID: t.ID}))
		},
	})

	commands.Register(r, commands.Spec[moveTaskPayload]{
		Type: MoveTask, Capability: op, Scope: sc, Touches: task,
		Check: func(p moveTaskPayload) input.FieldErrors { return entityID(ids.QuestTask, "id", p.ID) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p moveTaskPayload) ([]commands.Step, error) {
			t, err := liveTask(ctx, tx, p.ID)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: MoveTask, Payload: moveTaskPayload{ID: p.ID, Order: t.Order}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p moveTaskPayload) error {
			t, err := liveTask(ctx, tx, p.ID)
			if err != nil {
				return err
			}
			q := queries.New(tx)
			order, err := taskSortKey(ctx, q, t.WorkspaceID, t.ProjectID, t.QuestID, p.Order,
				&board.Child{ID: t.ID, Key: t.Order, Kind: ids.QuestTask})
			if err != nil {
				return err
			}
			return changed(tx, ids.QuestTask, t.ID)(q.MoveQuestTask(ctx, queries.MoveQuestTaskParams{SortKey: order,
				UpdatedBy: by(tx), WorkspaceID: t.WorkspaceID, ProjectID: t.ProjectID, ID: t.ID}))
		},
	})

	commands.Register(r, commands.Spec[taskIDPayload]{
		Type: DeleteTask, Capability: op, Scope: sc, Touches: task,
		Check: func(p taskIDPayload) input.FieldErrors { return entityID(ids.QuestTask, "id", p.ID) },
		// Deleting a task that is in the trash already does nothing, and its
		// undo nothing either. One of a quest in the trash, in the trash with
		// it but not deleted itself, is refused, as a type's attribute
		// definition is, because its undo, a restore, would be refused until
		// the quest is restored.
		Inverse: func(ctx context.Context, tx *commands.Tx, p taskIDPayload) ([]commands.Step, error) {
			row, err := anyTask(ctx, tx, p.ID)
			if err != nil || row.QuestTask.DeletedAt.Valid || row.QuestDeleted {
				return []commands.Step{}, err
			}
			return []commands.Step{{Type: RestoreTask, Payload: taskIDPayload{ID: p.ID}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p taskIDPayload) error {
			row, err := anyTask(ctx, tx, p.ID)
			switch {
			case err != nil:
				return err
			case row.QuestTask.DeletedAt.Valid:
				return nil
			case row.QuestDeleted:
				return refuseQuestInTrash()
			}
			t := row.QuestTask
			return changed(tx, ids.QuestTask, t.ID)(queries.New(tx).TrashQuestTask(ctx, queries.TrashQuestTaskParams{
				UpdatedBy: by(tx), WorkspaceID: t.WorkspaceID, ProjectID: t.ProjectID, ID: t.ID}))
		},
	})

	commands.Register(r, commands.Spec[taskIDPayload]{
		Type: RestoreTask, Capability: op, Scope: sc, Touches: task,
		Check: func(p taskIDPayload) input.FieldErrors { return entityID(ids.QuestTask, "id", p.ID) },
		// Restoring a task that is not in the trash does nothing, and its undo
		// nothing either. One of a quest in the trash is refused, deleted
		// itself or not, since it comes back with its quest, or once its
		// quest has.
		Inverse: func(ctx context.Context, tx *commands.Tx, p taskIDPayload) ([]commands.Step, error) {
			row, err := anyTask(ctx, tx, p.ID)
			if err != nil || !row.QuestTask.DeletedAt.Valid || row.QuestDeleted {
				return []commands.Step{}, err
			}
			return []commands.Step{{Type: DeleteTask, Payload: taskIDPayload{ID: p.ID}}}, nil
		},
		Apply: applyRestoreTask,
	})
}

// applyCreateTask is CreateTask's Apply.
func applyCreateTask(ctx context.Context, tx *commands.Tx, p CreateTaskPayload) error {
	q := queries.New(tx)
	ws, project := nullUUID(tx.WorkspaceID()), nullUUID(tx.ProjectID())
	id := decoded(ids.QuestTask, p.ID)
	// A task of the project with the ID is refused for its ID before anything
	// else is checked, as a variable's create is.
	if _, err := q.QuestTaskAny(ctx, queries.QuestTaskAnyParams{WorkspaceID: ws, ProjectID: project,
		ID: id}); err == nil {
		return commands.Refuse("id", "is the ID of a task that exists already", commands.ErrIDTaken)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("quest: read the task: %w", err)
	}
	u, err := liveQuest(ctx, tx, "quest_id", p.QuestID)
	if err != nil {
		return err
	}
	if err := checkTaskRoom(ctx, q, ws, project, u.ID, "quest_id", "is a quest"); err != nil {
		return err
	}
	key := p.Key
	if key == "" {
		if key, err = keys.Derive(ctx, func(ctx context.Context, stem string) ([]string, error) {
			return q.QuestTaskKeysFrom(ctx, queries.QuestTaskKeysFromParams{WorkspaceID: ws, ProjectID: project,
				QuestID: u.ID, Stem: stem})
		}, p.Name, "task"); err != nil {
			return fmt.Errorf("quest: derive the task's key: %w", err)
		}
	} else if err := keys.Check(ctx, taskKeyOwner(q, ws, project, u.ID), "key", key, pgtype.UUID{},
		"task of the quest"); err != nil {
		return err
	}
	order, err := taskSortKey(ctx, q, ws, project, u.ID, p.Order, nil)
	if err != nil {
		return err
	}
	err = q.InsertQuestTask(ctx, queries.InsertQuestTaskParams{ID: id, WorkspaceID: ws, ProjectID: project,
		QuestID: u.ID, SortKey: order, Key: key, Name: p.Name, Optional: p.Optional, CreatedBy: by(tx)})
	if database.UniqueViolation(err, "quest_task_pkey") {
		// The ID is another workspace's, or another project's, whose rows this
		// transaction does not see.
		return commands.Refuse("id", "is the ID of a task that exists already", commands.ErrIDTaken)
	}
	if err != nil {
		return fmt.Errorf("quest: add the task: %w", err)
	}
	return tx.Changed(ids.QuestTask, id.Bytes, 1)
}

// applyRestoreTask is RestoreTask's Apply.
func applyRestoreTask(ctx context.Context, tx *commands.Tx, p taskIDPayload) error {
	row, err := anyTask(ctx, tx, p.ID)
	switch {
	case err != nil:
		return err
	case row.QuestDeleted:
		return commands.Refuse("id", "is a task of a quest in the project's trash, which comes back only with its "+
			"quest: restore the quest first", nil)
	case !row.QuestTask.DeletedAt.Valid:
		return nil
	}
	t := row.QuestTask
	q := queries.New(tx)
	if err := keys.Free(ctx, taskKeyOwner(q, t.WorkspaceID, t.ProjectID, t.QuestID), "id", t.Key, t.ID,
		"is a task whose key another task of its quest, which is not in the trash, has taken since it was deleted: "+
			"change that task's key, or delete it, first"); err != nil {
		return err
	}
	if err := checkTaskRoom(ctx, q, t.WorkspaceID, t.ProjectID, t.QuestID, "id", "is a task of a quest"); err != nil {
		return err
	}
	return changed(tx, ids.QuestTask, t.ID)(q.RestoreQuestTask(ctx, queries.RestoreQuestTaskParams{
		UpdatedBy: by(tx), WorkspaceID: t.WorkspaceID, ProjectID: t.ProjectID, ID: t.ID}))
}

// checkTaskRoom refuses the batch, at the payload's field at, which what
// names, a quest or a task of one, if the quest has MaxTasks that are not in
// the trash already (FR-QUEST-01 AC5).
func checkTaskRoom(ctx context.Context, q *queries.Queries, ws, project, quest pgtype.UUID, at, what string) error {
	n, err := q.QuestTaskCount(ctx, queries.QuestTaskCountParams{WorkspaceID: ws, ProjectID: project, QuestID: quest})
	switch {
	case err != nil:
		return fmt.Errorf("quest: count the quest's tasks: %w", err)
	case n >= MaxTasks:
		return commands.Refuse(at, fmt.Sprintf("%s that has %d tasks that are not in the project's trash already, "+
			"the most that a quest may have", what, MaxTasks), nil)
	}
	return nil
}

// taskSortKey returns the key that a task of the quest is placed at among
// the quest's: the key given, if it is not "", or else as board.SortKey
// places a child among a folder's, after the quest's last task. moving is the
// task that moves, or nil for a new one.
func taskSortKey(ctx context.Context, q *queries.Queries, ws, project, quest pgtype.UUID, given string,
	moving *board.Child) (string, error) {
	if given != "" {
		return given, nil
	}
	params := queries.LastQuestTaskSortKeysParams{WorkspaceID: ws, ProjectID: project, QuestID: quest}
	if moving != nil {
		params.Moved = moving.ID
	}
	last, err := q.LastQuestTaskSortKeys(ctx, params)
	if err != nil {
		return "", fmt.Errorf("quest: read the quest's last keys: %w", err)
	}
	return board.Place(board.Last{Key: last.Last, Live: last.LastLive, LiveID: last.LastLiveID}, moving,
		"the quest's last task")
}

// taskKeyOwner returns the owner of a key among the tasks of the quest.
func taskKeyOwner(q *queries.Queries, ws, project, quest pgtype.UUID) keys.Owner {
	return func(ctx context.Context, key string) (pgtype.UUID, error) {
		return q.QuestTaskWithKey(ctx, queries.QuestTaskWithKeyParams{WorkspaceID: ws, ProjectID: project,
			QuestID: quest, Key: key})
	}
}

// anyTask returns the task of the batch's project whose ID is id, a task's
// ID that its payload's Check checked, whether or not it is in the trash,
// with whether its quest is, or refuses the batch if the project has no such
// task.
func anyTask(ctx context.Context, tx *commands.Tx, id string) (queries.QuestTaskAnyRow, error) {
	row, err := queries.New(tx).QuestTaskAny(ctx, queries.QuestTaskAnyParams{
		WorkspaceID: nullUUID(tx.WorkspaceID()), ProjectID: nullUUID(tx.ProjectID()), ID: decoded(ids.QuestTask, id)})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return queries.QuestTaskAnyRow{}, commands.Refuse("id", "is not a task of a quest of the project", nil)
	case err != nil:
		return queries.QuestTaskAnyRow{}, fmt.Errorf("quest: read the task: %w", err)
	}
	return row, nil
}

// liveTask returns the task of the batch's project whose ID is id as anyTask
// does, or refuses the batch if it is in the trash, where nothing but
// restoring it changes it, or its quest is, with which it comes back.
func liveTask(ctx context.Context, tx *commands.Tx, id string) (queries.QuestTask, error) {
	row, err := anyTask(ctx, tx, id)
	switch {
	case err != nil:
		return queries.QuestTask{}, err
	case row.QuestTask.DeletedAt.Valid:
		return queries.QuestTask{}, commands.Refuse("id", "is a task in the project's trash, which only restoring it "+
			"changes", nil)
	case row.QuestDeleted:
		return queries.QuestTask{}, refuseQuestInTrash()
	}
	return row.QuestTask, nil
}

// refuseQuestInTrash returns the refusal of a command that would change a
// task of a quest in the trash, which is in the trash with it, and which
// nothing but the quest's restoration changes.
func refuseQuestInTrash() error {
	return commands.Refuse("id", "is a task of a quest in the project's trash, which comes back with its quest", nil)
}
