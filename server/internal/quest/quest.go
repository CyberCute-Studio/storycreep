// Package quest keeps the quests of a project (PRD FR-QUEST-01, §5.3): what
// a player sets out to do, each with its tasks, in order. A quest has a name,
// a key, by which the game and, later, its expressions name it, a
// description, which a player reads, and whether it completes itself once its
// tasks are done; and it sits in a folder of quests, or at the top, as a
// component does in one of components. A task belongs to one quest, which is
// fixed once it is created, and has a name, a key of its own among the
// quest's tasks, and whether it is optional.
//
// The quests change through the pipeline of package commands alone, by the
// commands that Register registers, each of which an undo takes back exactly,
// and a Service reads them. Deleting a quest takes its tasks to the trash
// with it, as the live view of the tasks reads them, without a change of
// theirs, so that restoring it brings back those that it took, in their
// order, and none that was deleted before it. A task that is deleted on its
// own is in the trash unlisted, as a type's attribute definition is (package
// component), and comes back by the undo of its deletion.
//
// A quest's description is a text of the story: what it shows and mentions is
// in the usage lists (package dependency). It belongs to no board, so it may
// show a global variable and a runtime attribute, and mention a component,
// but not show a board's variable, which the validation reports (package
// validation) rather than a command refuses, as it does a node's text that
// shows another board's.
package quest

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
)

// MaxNameLength is the most characters that the name of a quest or of a task
// may have, as a component's may.
const MaxNameLength = 100

// The most quests that a project may have, and the most tasks that a quest
// may have, that are not in the trash (FR-QUEST-01 AC5).
const (
	MaxQuests = 500
	MaxTasks  = 50
)

// ErrNotFound is returned for a quest that the project does not have, or
// that is in its trash.
var ErrNotFound = errors.New("quest: no such quest")

// QuestSummary is a quest as the API lists it: with its tasks, but without its
// description, which a quest's own read shows (Quest).
type QuestSummary struct {
	ID              string      `json:"id" doc:"The quest's ID"`
	ProjectID       string      `json:"project_id" doc:"The ID of the quest's project"`
	FolderID        string      `json:"folder_id,omitempty" doc:"The ID of the folder of quests that the quest is in, if it is in one, or none for a quest at the top"`
	Order           string      `json:"order" doc:"The quest's place among the folders and quests of its folder, or of the top: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, qst_ or fld_, compared by their bytes too (package orderkey)"`
	Key             string      `json:"key" doc:"The quest's key: an identifier of the expression language (PRD §5.8.1), unique among the project's quests that are not in its trash, and apart from the keys of its variables and its components. A change of the quest's name leaves it as it is."`
	Name            string      `json:"name" doc:"The quest's name, which a player reads, as The ferryman's debt"`
	CompletesItself bool        `json:"completes_itself" doc:"Whether the quest completes once all of its tasks that are not optional are done (PRD FR-QUEST-05), rather than only when a script completes it"`
	Tasks           []QuestTask `json:"tasks" nullable:"false" doc:"The quest's tasks that are not in the project's trash, or, of a quest that is there, those that went there with it, which restoring it brings back, in their order: by their order, compared by its bytes, then by their IDs without the prefix, tsk_, compared by their bytes too (package orderkey)"`
	Rev             int64       `json:"rev" doc:"The quest's revision, which every change of it increments, and which a change expects with expected_rev. A change of one of its tasks changes the task's revision, not the quest's."`
	// DeletedAt is set while the quest is in the project's trash, which only
	// an answer of revision_conflict shows.
	DeletedAt *time.Time `json:"deleted_at,omitempty" doc:"When the quest went to the project's trash, if it is there"`
	CreatedAt time.Time  `json:"created_at" doc:"When the quest was created"`
	UpdatedAt time.Time  `json:"updated_at" doc:"When the quest last changed"`
}

// Quest is a quest as the API shows it, with its description, and as an
// answer of revision_conflict shows it (commands.Entity.States).
type Quest struct {
	QuestSummary
	Description richtext.Doc `json:"description" doc:"The quest's description, which a player reads, a rich-text document (PRD FR-TEXT-01), which may show a global variable's and a runtime attribute's value, and mention a component. It belongs to no board, so a board's variable that it shows is a validation error, ref_dangling (PRD FR-DEP-03)."`
}

// QuestTask is a task of a quest as the API shows it, and as an answer of
// revision_conflict shows it.
type QuestTask struct {
	ID       string `json:"id" doc:"The task's ID"`
	QuestID  string `json:"quest_id" doc:"The ID of the task's quest, which is fixed once the task is created"`
	Order    string `json:"order" doc:"The task's place among its quest's: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, tsk_, compared by their bytes too (package orderkey)"`
	Key      string `json:"key" doc:"The task's key: an identifier of the expression language (PRD §5.8.1), unique among its quest's tasks that are not in the project's trash. A change of the task's name leaves it as it is."`
	Name     string `json:"name" doc:"The task's name, which a player reads, as Find the oar"`
	Optional bool   `json:"optional" doc:"Whether the quest completes itself without the task (PRD FR-QUEST-05)"`
	Rev      int64  `json:"rev" doc:"The task's revision, which every change of it increments, and which a change expects with expected_rev"`
	// DeletedAt is set while the task is in the project's trash: when it was
	// deleted, or, for one in the trash with its quest alone, when the quest
	// was, which only an answer of revision_conflict shows.
	DeletedAt *time.Time `json:"deleted_at,omitempty" doc:"When the task went to the project's trash, if it is there: when it was deleted, or, if it was not, but its quest is in the trash, with which it is in the trash too, when the quest was deleted"`
	CreatedAt time.Time  `json:"created_at" doc:"When the task was created"`
	UpdatedAt time.Time  `json:"updated_at" doc:"When the task last changed"`
}

// taskOf returns the task t as the API shows it.
func taskOf(t queries.QuestTask) QuestTask {
	return QuestTask{ID: ids.Encode(ids.QuestTask, t.ID.Bytes), QuestID: ids.Encode(ids.Quest, t.QuestID.Bytes),
		Order: t.Order, Key: t.Key, Name: t.Name, Optional: t.Optional, Rev: t.Rev, DeletedAt: timeOf(t.DeletedAt),
		CreatedAt: t.CreatedAt.Time, UpdatedAt: t.UpdatedAt.Time}
}

// summaryOf returns the quest u as the API lists it, with its tasks.
func summaryOf(u queries.Quest, tasks []QuestTask) QuestSummary {
	if tasks == nil {
		tasks = []QuestTask{}
	}
	return QuestSummary{ID: ids.Encode(ids.Quest, u.ID.Bytes), ProjectID: ids.Encode(ids.Project, u.ProjectID.Bytes),
		FolderID: encode(ids.Folder, u.FolderID), Order: u.Order, Key: u.Key, Name: u.Name,
		CompletesItself: u.CompletesItself, Tasks: tasks, Rev: u.Rev, DeletedAt: timeOf(u.DeletedAt),
		CreatedAt: u.CreatedAt.Time, UpdatedAt: u.UpdatedAt.Time}
}

// questsOf returns the quests rows as the API shows them, with their
// descriptions and their tasks that are not deleted themselves, which it
// reads in q's transaction, in the order of rows: for a quest in the trash,
// the tasks that are there with it, and come back with it.
func questsOf(ctx context.Context, q *queries.Queries, rows []queries.Quest) ([]Quest, error) {
	if len(rows) == 0 {
		return nil, nil
	}
	list := make([]pgtype.UUID, len(rows))
	for i, u := range rows {
		list[i] = u.ID
	}
	tasks, err := tasksOf(ctx, q, rows[0].WorkspaceID, rows[0].ProjectID, list)
	if err != nil {
		return nil, err
	}
	out := make([]Quest, len(rows))
	for i, u := range rows {
		doc, err := richtext.Parse(u.Description)
		if err != nil {
			return nil, fmt.Errorf("quest: the description of the quest %s: %w", ids.Encode(ids.Quest, u.ID.Bytes),
				err)
		}
		out[i] = Quest{QuestSummary: summaryOf(u, tasks[u.ID.Bytes]), Description: *doc}
		// The tasks of a quest in the trash are there with it, which each says,
		// as the state of a task of its own does (Register).
		if at := out[i].DeletedAt; at != nil {
			for j := range out[i].Tasks {
				out[i].Tasks[j].DeletedAt = at
			}
		}
	}
	return out, nil
}

// tasksOf returns the tasks that are not deleted themselves of the project's
// quests whose IDs are among quests, by their quests' UUIDs, each quest's in
// their order, read in q's transaction.
func tasksOf(ctx context.Context, q *queries.Queries, ws, project pgtype.UUID, quests []pgtype.UUID) (
	map[ids.UUID][]QuestTask, error) {
	out := map[ids.UUID][]QuestTask{}
	if len(quests) == 0 {
		return out, nil
	}
	rows, err := q.QuestTasks(ctx, queries.QuestTasksParams{WorkspaceID: ws, ProjectID: project, QuestIds: quests})
	if err != nil {
		return nil, fmt.Errorf("quest: read the quests' tasks: %w", err)
	}
	for _, row := range rows {
		t := row.QuestTask
		out[t.QuestID.Bytes] = append(out[t.QuestID.Bytes], taskOf(t))
	}
	return out, nil
}

// encode returns the ID of the entity of the kind k whose UUID is the column
// id, or "" if it is null.
func encode(k ids.Kind, id pgtype.UUID) string {
	if !id.Valid {
		return ""
	}
	return ids.Encode(k, id.Bytes)
}

// timeOf returns the time of the column t, or nil if it is null.
func timeOf(t pgtype.Timestamptz) *time.Time {
	if !t.Valid {
		return nil
	}
	return &t.Time
}

// nullUUID returns id as a uuid column, null if id is zero.
func nullUUID(id ids.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: id, Valid: id != (ids.UUID{})}
}

// DB runs a transaction of the application login, as *database.DB does, and
// one that reads as of one moment (InSnapshot), which the reads run in.
type DB interface {
	InTx(ctx context.Context, scope database.Scope, fn func(tx pgx.Tx) error) error
	InSnapshot(ctx context.Context, scope database.Scope, fn func(tx pgx.Tx) error) error
}

// Options configure a Service.
type Options struct {
	// Projects reads the projects, which authorises each read of their
	// quests. It is required.
	Projects *project.Service
}

// Service reads the quests of the projects.
type Service struct {
	db       DB
	projects *project.Service
}

// New returns a Service that reads the quests in db, with opts. It panics if
// opts.Projects is nil.
func New(db DB, opts Options) *Service {
	if opts.Projects == nil {
		panic("quest: a Service needs the projects' service that authorises its reads")
	}
	return &Service{db: db, projects: opts.Projects}
}

// read runs fn in a transaction of the workspace of the project projectID,
// once it has checked that the actor may read the project's content
// (project.Service.ReadSnapshot), which reads as of one moment, so that a
// batch that commits once the quests are read, as one that renames a quest
// and its tasks, is read whole or not at all. It returns the errors of
// project.Service.Get, as project.ErrNotFound for a project that does not
// exist, is in the trash, on which the actor's role is none, or that the
// actor's API token does not cover. The token's scopes are the route's to
// check.
func (s *Service) read(ctx context.Context, actor commands.Actor, projectID ids.UUID,
	fn func(q *queries.Queries, workspaceID pgtype.UUID) error) error {
	return s.projects.ReadSnapshot(ctx, s.db, actor, projectID, func(tx pgx.Tx, workspaceID ids.UUID) error {
		return fn(queries.New(tx), nullUUID(workspaceID))
	})
}

// Quests returns at most limit of the quests of the project projectID that
// are not in its trash, each with its tasks, in the order of their IDs: the
// first, if after is zero, or else those after the quest after. It returns
// the errors of project.Service.Get.
func (s *Service) Quests(ctx context.Context, actor commands.Actor, projectID, after ids.UUID, limit int) (
	[]QuestSummary, error) {
	out := []QuestSummary{}
	err := s.read(ctx, actor, projectID, func(q *queries.Queries, workspaceID pgtype.UUID) error {
		project := nullUUID(projectID)
		rows, err := q.Quests(ctx, queries.QuestsParams{WorkspaceID: workspaceID, ProjectID: project,
			After: nullUUID(after), MaxRows: int32(min(limit, 1<<20))})
		if err != nil {
			return fmt.Errorf("quest: list the quests: %w", err)
		}
		list := make([]pgtype.UUID, len(rows))
		for i, r := range rows {
			list[i] = r.ID
		}
		tasks, err := tasksOf(ctx, q, workspaceID, project, list)
		if err != nil {
			return err
		}
		for _, r := range rows {
			out = append(out, summaryOf(queries.Quest{ID: r.ID, ProjectID: project, FolderID: r.FolderID,
				Order: r.Order, Key: r.Key, Name: r.Name, CompletesItself: r.CompletesItself, Rev: r.Rev,
				CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt}, tasks[r.ID.Bytes]))
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// Quest returns the quest questID of the project projectID, with its
// description and its tasks, or ErrNotFound if the project has no such
// quest, or it is in the trash. It returns the errors of
// project.Service.Get first.
func (s *Service) Quest(ctx context.Context, actor commands.Actor, projectID, questID ids.UUID) (Quest, error) {
	var out Quest
	err := s.read(ctx, actor, projectID, func(q *queries.Queries, workspaceID pgtype.UUID) error {
		row, err := q.Quest(ctx, queries.QuestParams{WorkspaceID: workspaceID, ProjectID: nullUUID(projectID),
			ID: nullUUID(questID)})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrNotFound
		case err != nil:
			return fmt.Errorf("quest: read the quest: %w", err)
		}
		list, err := questsOf(ctx, q, []queries.Quest{queries.Quest(row.LiveQuest)})
		if err != nil {
			return err
		}
		out = list[0]
		return nil
	})
	return out, err
}
