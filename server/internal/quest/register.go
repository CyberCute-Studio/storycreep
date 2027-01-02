package quest

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
)

// Register registers in r the quest and its task as entities of the
// pipeline, whose revisions a command expects as it does any entity's, and
// their commands, each of which changes the project's draft, so that an API
// token needs project:write for it (FR-AUTH-04), and its role "Manage
// variables, components, component types, quests, host functions" (§5.6). The
// quests' commands refer to their folders, so r has the folder registered
// already (board.Register).
func Register(r *commands.Registry) {
	commands.RegisterEntity(r, commands.Entity{
		Kind: ids.Quest,
		Revs: func(ctx context.Context, tx *commands.Tx, entities []ids.UUID) (map[ids.UUID]int64, error) {
			return revs(func(row queries.QuestRevsRow) (pgtype.UUID, int64) { return row.ID, row.Rev })(
				queries.New(tx).QuestRevs(ctx, queries.QuestRevsParams{WorkspaceID: nullUUID(tx.WorkspaceID()),
					ProjectID: nullUUID(tx.ProjectID()), Ids: uuids(entities)}))
		},
		States: func(ctx context.Context, tx *commands.Tx, entities []ids.UUID) (map[ids.UUID]any, error) {
			q := queries.New(tx)
			rows, err := q.QuestsByID(ctx, queries.QuestsByIDParams{WorkspaceID: nullUUID(tx.WorkspaceID()),
				ProjectID: nullUUID(tx.ProjectID()), Ids: uuids(entities)})
			if err != nil {
				return nil, err
			}
			quests := make([]queries.Quest, len(rows))
			for i, row := range rows {
				quests[i] = row.Quest
			}
			states, err := questsOf(ctx, q, quests)
			if err != nil {
				return nil, err
			}
			out := make(map[ids.UUID]any, len(states))
			for i, u := range states {
				out[quests[i].ID.Bytes] = u
			}
			return out, nil
		},
	})
	commands.RegisterEntity(r, commands.Entity{
		Kind: ids.QuestTask,
		Revs: func(ctx context.Context, tx *commands.Tx, entities []ids.UUID) (map[ids.UUID]int64, error) {
			return revs(func(row queries.QuestTaskRevsRow) (pgtype.UUID, int64) { return row.ID, row.Rev })(
				queries.New(tx).QuestTaskRevs(ctx, queries.QuestTaskRevsParams{WorkspaceID: nullUUID(tx.WorkspaceID()),
					ProjectID: nullUUID(tx.ProjectID()), Ids: uuids(entities)}))
		},
		States: func(ctx context.Context, tx *commands.Tx, entities []ids.UUID) (map[ids.UUID]any, error) {
			rows, err := queries.New(tx).QuestTasksByID(ctx, queries.QuestTasksByIDParams{
				WorkspaceID: nullUUID(tx.WorkspaceID()), ProjectID: nullUUID(tx.ProjectID()), Ids: uuids(entities)})
			if err != nil {
				return nil, err
			}
			out := make(map[ids.UUID]any, len(rows))
			for _, row := range rows {
				t := taskOf(row.QuestTask)
				// A task of a quest in the trash is in the trash with it, which
				// its state says, as the state of an entity in the trash does,
				// though only its quest's deletion put it there.
				if t.DeletedAt == nil && row.QuestDeletedAt.Valid {
					t.DeletedAt = timeOf(row.QuestDeletedAt)
				}
				out[row.QuestTask.ID.Bytes] = t
			}
			return out, nil
		},
	})
	registerQuests(r)
	registerTasks(r)
}

// revs returns a function that returns the revisions that a query of the
// entities' revisions returned, with its error, by the UUIDs of their
// entities, as the pipeline asks for them (commands.Entity.Revs), or the
// query's error. of returns a row's entity and its revision.
func revs[R any](of func(R) (pgtype.UUID, int64)) func(rows []R, err error) (map[ids.UUID]int64, error) {
	return func(rows []R, err error) (map[ids.UUID]int64, error) {
		if err != nil {
			return nil, err
		}
		out := make(map[ids.UUID]int64, len(rows))
		for _, row := range rows {
			id, rev := of(row)
			out[id.Bytes] = rev
		}
		return out, nil
	}
}

// checkName says what is wrong with the name of a quest or of a task, or
// returns "".
func checkName(name string) string {
	return input.CheckTrimmedName(name, MaxNameLength)
}

// changed returns a function that reports the change of the entity id of the
// kind, to the revision that an update returned, with err, or reports
// nothing if the update found nothing to change, which it returns as
// pgx.ErrNoRows.
func changed(tx *commands.Tx, kind ids.Kind, id pgtype.UUID) func(rev int64, err error) error {
	return func(rev int64, err error) error {
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil
		case err != nil:
			return fmt.Errorf("quest: change the %s: %w", kind, err)
		}
		return tx.Changed(kind, id.Bytes, rev)
	}
}

// by returns the batch's actor, as the column of who changed a row.
func by(tx *commands.Tx) pgtype.UUID {
	return nullUUID(tx.Actor().UserID)
}

// decoded returns the UUID of id, an ID of the kind that a payload's Check
// checked, as a uuid column.
func decoded(kind ids.Kind, id string) pgtype.UUID {
	// Check refused a payload whose ID does not decode.
	u, _ := ids.Decode(kind, id)
	return nullUUID(u)
}

// newID returns the problem of id, the ID of an entity of the kind that a
// command creates, unless it is an ID of the kind of a UUIDv7 (PRD §5.2).
func newID(kind ids.Kind, id string) input.FieldErrors {
	u, err := ids.Decode(kind, id)
	switch {
	case err != nil:
		return field("id", fmt.Sprintf("is not a %s's ID: %v", kind, err))
	case !u.IsV7():
		return field("id", "is not the ID of a UUIDv7, which the ID of every entity is")
	}
	return nil
}

// entityID returns the problem of the payload's field name, unless its value
// id is an ID of the kind.
func entityID(kind ids.Kind, name, id string) input.FieldErrors {
	if _, err := ids.Decode(kind, id); err != nil {
		return field(name, fmt.Sprintf("is not a %s's ID: %v", kind, err))
	}
	return nil
}

// optionalID returns the problem of the payload's field name as entityID
// does, unless its value id is "", for none.
func optionalID(kind ids.Kind, name, id string) input.FieldErrors {
	if id == "" {
		return nil
	}
	return entityID(kind, name, id)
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
