package quest_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/board"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/component"
	"github.com/CyberCute-Studio/storycreep/server/internal/connection"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/isolationtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/ident"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/node"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/quest"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
	"github.com/CyberCute-Studio/storycreep/server/internal/usage"
	"github.com/CyberCute-Studio/storycreep/server/internal/variable"
)

func TestMain(m *testing.M) {
	os.Exit(dbtest.Run(m))
}

// fixture is a database of the test's own with a workspace whose owner is
// owner, a project of it, and the pipeline of the commands of its folders,
// its variables, its components, and its quests.
type fixture struct {
	d        *dbtest.Database
	db       *database.DB
	ws       ids.UUID
	owner    ids.UUID
	project  ids.UUID
	pipeline *commands.Pipeline
	projects *project.Service
	quests   *quest.Service
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	ctx := context.Background()
	d := dbtest.New(t)
	f := &fixture{d: d, db: d.Open(t), ws: ids.New()}
	admin := d.Admin(t)
	var err error
	if f.owner, err = isolationtest.NewUser(ctx, admin); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `INSERT INTO workspace (id, name, slug, plan_key) VALUES ($1, 'Harbour', $2,
		'unlimited')`, f.ws, "harbour-"+f.ws.String()); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `INSERT INTO membership (id, workspace_id, user_id, role) VALUES ($1, $2, $3,
		'owner')`, ids.New(), f.ws, f.owner); err != nil {
		t.Fatal(err)
	}
	reg := commands.NewRegistry()
	project.Register(reg)
	board.Register(reg)
	variable.Register(reg)
	component.Register(reg)
	quest.Register(reg)
	node.Register(reg)
	connection.Register(reg)
	ent := entitlements.New(entitlements.Options{Meter: usage.Meter{}})
	f.pipeline = commands.New(f.db, commands.Options{Registry: reg, Entitlements: ent})
	f.projects = project.New(f.db, project.Options{Entitlements: ent, Pipeline: f.pipeline, Seed: component.Seed})
	f.quests = quest.New(f.db, quest.Options{Projects: f.projects})
	p, err := f.projects.Create(ctx, f.owner, f.ws, project.Settings{Name: "Harbour"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	if f.project, err = ids.Decode(ids.Project, p.ID); err != nil {
		t.Fatal(err)
	}
	return f
}

// actor is the owner, as the actor of a batch.
func (f *fixture) actor() commands.Actor { return commands.Actor{UserID: f.owner} }

// cmd is a command of a batch: its type and its payload.
type cmd struct {
	typ     commands.Type
	payload map[string]any
}

// apply applies the commands to the fixture's project as one batch, as the
// owner.
func (f *fixture) apply(t *testing.T, cmds ...cmd) (commands.Result, error) {
	t.Helper()
	batch := make([]commands.Command, len(cmds))
	for i, c := range cmds {
		raw, err := json.Marshal(c.payload)
		if err != nil {
			t.Fatal(err)
		}
		batch[i] = commands.Command{ID: ids.New(), Type: c.typ, Payload: raw}
	}
	return f.pipeline.Apply(context.Background(), f.actor(), f.project, batch)
}

// must applies the commands as apply does, and fails the test unless they
// apply.
func (f *fixture) must(t *testing.T, cmds ...cmd) commands.Result {
	t.Helper()
	res, err := f.apply(t, cmds...)
	if err != nil {
		t.Fatalf("%v: %v", cmds, err)
	}
	return res
}

// undo applies the inverse of the batch res, which the operation log keeps,
// and returns the undo's own result.
func (f *fixture) undo(t *testing.T, res commands.Result) commands.Result {
	t.Helper()
	var steps []struct {
		Type    commands.Type   `json:"type"`
		Payload json.RawMessage `json:"payload"`
	}
	var inverse []byte
	if err := f.d.Admin(t).QueryRow(context.Background(),
		"SELECT inverse FROM operation WHERE project_id = $1 AND seq = $2", f.project, res.Seq).Scan(&inverse); err != nil ||
		json.Unmarshal(inverse, &steps) != nil || len(steps) == 0 {
		t.Fatalf("the inverse of %d, %s: %v", res.Seq, inverse, err)
	}
	batch := make([]commands.Command, len(steps))
	for i, st := range steps {
		batch[i] = commands.Command{ID: ids.New(), Type: st.Type, Payload: st.Payload}
	}
	out, err := f.pipeline.Apply(context.Background(), f.actor(), f.project, batch)
	if err != nil {
		t.Fatalf("the undo of %d, %s: %v", res.Seq, inverse, err)
	}
	return out
}

// state reads every quest, task, and folder of the fixture's project as the
// superuser, the deleted ones too if deleted is set, but for their revisions
// and timestamps: what a change and its undo must leave alike.
func (f *fixture) state(t *testing.T, deleted bool) string {
	t.Helper()
	var s string
	if err := f.d.Admin(t).QueryRow(context.Background(), `SELECT concat_ws(' / ',
		(SELECT string_agg(concat_ws('|', id, coalesce(folder_id::text, '-'), "order", key, name, description::text,
			completes_itself, deleted_at IS NOT NULL), ', ' ORDER BY id) FROM quest
			WHERE project_id = $1 AND ($2 OR deleted_at IS NULL)),
		(SELECT string_agg(concat_ws('|', id, quest_id, "order", key, name, optional, deleted_at IS NOT NULL), ', '
			ORDER BY id) FROM quest_task WHERE project_id = $1 AND ($2 OR deleted_at IS NULL)),
		(SELECT string_agg(concat_ws('|', id, kind, coalesce(parent_id::text, '-'), name, "order",
			deleted_at IS NOT NULL), ', ' ORDER BY id) FROM folder
			WHERE project_id = $1 AND ($2 OR deleted_at IS NULL)))`, f.project, deleted).Scan(&s); err != nil {
		t.Fatal(err)
	}
	return s
}

// The IDs of new entities.
func questID() string  { return ids.Encode(ids.Quest, ids.New()) }
func taskID() string   { return ids.Encode(ids.QuestTask, ids.New()) }
func folderID() string { return ids.Encode(ids.Folder, ids.New()) }

// with returns the payload p with the fields of more.
func with(p, more map[string]any) map[string]any {
	for k, v := range more {
		p[k] = v
	}
	return p
}

// newQuest returns the command that creates a quest named name, with more's
// fields, and its ID.
func newQuest(name string, more map[string]any) (cmd, string) {
	p := with(map[string]any{"id": questID(), "name": name}, more)
	return cmd{quest.Create, p}, p["id"].(string)
}

// newTask returns the command that adds a task named name to the quest, with
// more's fields, and its ID.
func newTask(questID, name string, more map[string]any) (cmd, string) {
	p := with(map[string]any{"id": taskID(), "quest_id": questID, "name": name}, more)
	return cmd{quest.CreateTask, p}, p["id"].(string)
}

// quest creates a quest named name with a task of each of the names, and
// returns its ID and theirs.
func (f *fixture) quest(t *testing.T, name string, tasks ...string) (string, []string) {
	t.Helper()
	c, id := newQuest(name, nil)
	cmds, made := []cmd{c}, []string(nil)
	for _, n := range tasks {
		k, kid := newTask(id, n, nil)
		cmds, made = append(cmds, k), append(made, kid)
	}
	f.must(t, cmds...)
	return id, made
}

// get returns the quest id of the fixture's project, or fails the test.
func (f *fixture) get(t *testing.T, id string) quest.Quest {
	t.Helper()
	u, err := f.read(t, id)
	if err != nil {
		t.Fatalf("the quest %s: %v", id, err)
	}
	return u
}

func (f *fixture) read(t *testing.T, id string) (quest.Quest, error) {
	t.Helper()
	u, err := ids.Decode(ids.Quest, id)
	if err != nil {
		t.Fatal(err)
	}
	return f.quests.Quest(context.Background(), f.actor(), f.project, u)
}

// list returns the quests of the fixture's project.
func (f *fixture) list(t *testing.T) []quest.QuestSummary {
	t.Helper()
	list, err := f.quests.Quests(context.Background(), f.actor(), f.project, ids.UUID{}, 1000)
	if err != nil {
		t.Fatal(err)
	}
	return list
}

// plain returns the plain text of the quest's description.
func plain(u quest.Quest) string { return u.Description.Derive(richtext.NoNames{}).Text }

// taskIDs returns the IDs of the tasks, in their order.
func taskIDs(tasks []quest.QuestTask) []string {
	out := []string{}
	for _, k := range tasks {
		out = append(out, k.ID)
	}
	return out
}

// refused returns the refusal of the batch that err refused, or fails the
// test if err is not one.
func refused(t *testing.T, err error) *commands.RefusedError {
	t.Helper()
	var r *commands.RefusedError
	if !errors.As(err, &r) {
		t.Fatalf("the batch was not refused by a command: %v", err)
	}
	return r
}

// TestKeys checks that the keys of quests and of tasks are identifiers,
// derived from their names unless a command gives one, and unique among the
// project's quests, and among a quest's tasks, that are not in the trash: a
// key that another has is refused with ident.ErrTaken, which the API answers
// with key_taken, while the key of a component or of a variable is taken, and
// so is the key of a task of another quest.
//
// Verifies: FR-QUEST-01/AC1
func TestKeys(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	var typeOf string
	if err := f.d.Admin(t).QueryRow(context.Background(), `SELECT id::text FROM component_type WHERE project_id = $1
		AND key = 'character'`, f.project).Scan(&typeOf); err != nil {
		t.Fatal(err)
	}
	typ, err := ids.ParseUUID(typeOf)
	if err != nil {
		t.Fatal(err)
	}
	f.must(t, cmd{component.Create, map[string]any{"id": ids.Encode(ids.Component, ids.New()),
		"component_type_id": ids.Encode(ids.ComponentType, typ), "name": "Elara", "key": "elara"}},
		cmd{variable.Create, map[string]any{"id": ids.Encode(ids.Variable, ids.New()), "key": "gold", "type": "int",
			"scope": "global"}})

	// Derived keys skip the reserved words and the keys that are taken.
	var quests []string
	for _, name := range []string{"The Ferryman's Debt", "The Ferryman's Debt", "Board", "Ἀθηνᾶ", "1st Mate"} {
		id, _ := f.quest(t, name)
		quests = append(quests, id)
	}
	first, tasks := f.quest(t, "Harbour", "Find the oar", "Find the oar", "Not", "Ἀθηνᾶ")
	var got []string
	for _, id := range quests {
		got = append(got, f.get(t, id).Key)
	}
	for _, k := range f.get(t, first).Tasks {
		got = append(got, k.Key)
	}
	want := []string{"the_ferryman_s_debt", "the_ferryman_s_debt_2", "board_2", "quest", "_1st_mate", "find_the_oar",
		"find_the_oar_2", "not_2", "task"}
	if !slices.Equal(got, want) {
		t.Errorf("the derived keys are %v, want %v", got, want)
	}

	// The keys of a component and of a variable, and one task's key in two
	// quests, are taken by nobody of theirs.
	second, _ := f.quest(t, "Second")
	c1, _ := newQuest("Elara", map[string]any{"key": "elara"})
	c2, _ := newQuest("Gold", map[string]any{"key": "gold"})
	c3, other := newTask(second, "Find the oar", map[string]any{"key": "find_the_oar"})
	c4, _ := newTask(second, "Elara", map[string]any{"key": "elara"})
	f.must(t, c1, c2, c3, c4)

	dupQuest, _ := newQuest("Other", map[string]any{"key": "the_ferryman_s_debt"})
	dupTask, _ := newTask(first, "Other", map[string]any{"key": "find_the_oar"})
	badQuest, _ := newQuest("Other", map[string]any{"key": "9lives"})
	badTask, _ := newTask(first, "Other", map[string]any{"key": "else"})
	before := f.state(t, true)
	for _, c := range []struct {
		cmd    cmd
		reason ident.Reason
	}{
		{dupQuest, ""},
		{dupTask, ""},
		{cmd{quest.SetKey, map[string]any{"id": quests[1], "key": "the_ferryman_s_debt"}}, ""},
		{cmd{quest.SetTaskKey, map[string]any{"id": tasks[1], "key": "find_the_oar"}}, ""},
		{badQuest, ident.Format},
		{badTask, ident.Reserved},
		{cmd{quest.SetKey, map[string]any{"id": quests[1], "key": "met-elara"}}, ident.Format},
		{cmd{quest.SetTaskKey, map[string]any{"id": tasks[1], "key": "global"}}, ident.Reserved},
	} {
		_, err := f.apply(t, c.cmd)
		r := refused(t, err)
		var invalid *ident.Error
		if r.Field != "key" || c.reason == "" && !errors.Is(r.Reason, ident.ErrTaken) ||
			c.reason != "" && (!errors.As(r.Reason, &invalid) || invalid.Reason != c.reason) {
			t.Errorf("%v was refused at %s for %v, want key, %q", c.cmd, r.Field, r.Reason, c.reason)
		}
	}
	if after := f.state(t, true); after != before {
		t.Errorf("the refused commands changed the quests: %s, want %s", after, before)
	}

	// A change of a key to the one that the entity has changes nothing, and a
	// rename leaves the key as it is.
	f.must(t, cmd{quest.SetKey, map[string]any{"id": quests[0], "key": "the_ferryman_s_debt"}},
		cmd{quest.Rename, map[string]any{"id": quests[0], "name": "A debt paid"}},
		cmd{quest.SetTaskKey, map[string]any{"id": tasks[0], "key": "find_the_oar"}},
		cmd{quest.RenameTask, map[string]any{"id": tasks[0], "name": "Find it"}})
	if u := f.get(t, quests[0]); u.Key != "the_ferryman_s_debt" || u.Name != "A debt paid" || u.Rev != 2 {
		t.Errorf("after the rename, the quest is %+v", u.QuestSummary)
	}
	if k := f.get(t, first).Tasks[0]; k.Key != "find_the_oar" || k.Name != "Find it" || k.Rev != 2 {
		t.Errorf("after the rename, the task is %+v", k)
	}

	// A deleted quest's key, and a deleted task's, is free, and its
	// restoration is refused at its ID once another has taken it.
	f.must(t, cmd{quest.Delete, map[string]any{"id": quests[0]}},
		cmd{quest.DeleteTask, map[string]any{"id": other}})
	c5, _ := newQuest("Other", map[string]any{"key": "the_ferryman_s_debt"})
	c6, _ := newTask(second, "Other", map[string]any{"key": "find_the_oar"})
	f.must(t, c5, c6)
	for typ, id := range map[commands.Type]string{quest.Restore: quests[0], quest.RestoreTask: other} {
		_, err := f.apply(t, cmd{typ, map[string]any{"id": id}})
		if r := refused(t, err); r.Field != "id" || !errors.Is(r.Reason, ident.ErrTaken) {
			t.Errorf("%s was refused at %s for %v, want the key's", typ, r.Field, r.Reason)
		}
	}
}

// paragraph is a rich text of one paragraph of the text.
func paragraph(text string) map[string]any {
	return map[string]any{"type": "doc", "content": []any{map[string]any{"type": "paragraph",
		"content": []any{map[string]any{"type": "text", "text": text}}}}}
}

// TestCommands checks that each command of a quest and of a task is one
// change that says what it says, that its undo leaves the quests, their
// tasks, and the folders as they were, the tasks' order included, and that
// the undo's undo leaves them as the command did; and that each reports the
// entity that it changed, once.
//
// Verifies: FR-QUEST-01/AC2
func TestCommands(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	outer, inner := folderID(), folderID()
	f.must(t, cmd{board.CreateFolder, map[string]any{"id": outer, "kind": "quest", "name": "Act I"}},
		cmd{board.CreateFolder, map[string]any{"id": inner, "kind": "quest", "name": "Harbour", "parent_id": outer}})
	id, tasks := f.quest(t, "The ferryman's debt", "Ask around", "Find the oar", "Pay")
	other, _ := f.quest(t, "Another")
	gone, _ := f.quest(t, "Gone", "Left")
	f.must(t, cmd{quest.Move, map[string]any{"id": gone, "folder_id": inner}})
	f.must(t, cmd{quest.Delete, map[string]any{"id": gone}}, cmd{board.DeleteFolder, map[string]any{"id": inner}},
		cmd{board.DeleteFolder, map[string]any{"id": outer}})
	f.must(t, cmd{board.RestoreFolder, map[string]any{"id": outer}},
		cmd{quest.DeleteTask, map[string]any{"id": tasks[2]}})
	create, made := newQuest("New", map[string]any{"description": paragraph("Ask the pilot."), "folder_id": outer,
		"completes_itself": false})
	addTask, madeTask := newTask(id, "New", map[string]any{"optional": true, "order": "1"})
	summary := func(get func(quest.Quest) any) func() any { return func() any { return get(f.get(t, id)) } }
	for _, c := range []struct {
		cmd     cmd
		changes []string
		read    func() any
		want    any
	}{
		{create, []string{made}, func() any {
			u := f.get(t, made)
			return []any{u.Name, u.Key, u.FolderID, u.CompletesItself, plain(u), len(u.Tasks), u.Rev}
		}, []any{"New", "new", outer, false, "Ask the pilot.", 0, int64(1)}},
		{cmd{quest.Rename, map[string]any{"id": id, "name": "A debt"}}, []string{id},
			summary(func(u quest.Quest) any { return u.Name + " " + u.Key }), "A debt the_ferryman_s_debt"},
		{cmd{quest.SetKey, map[string]any{"id": id, "key": "debt"}}, []string{id},
			summary(func(u quest.Quest) any { return u.Key }), "debt"},
		{cmd{quest.Describe, map[string]any{"id": id, "description": paragraph("He wants it back.")}}, []string{id},
			summary(func(u quest.Quest) any { return plain(u) }), "He wants it back."},
		{cmd{quest.SetCompletesItself, map[string]any{"id": id, "completes_itself": false}}, []string{id},
			summary(func(u quest.Quest) any { return u.CompletesItself }), false},
		{cmd{quest.Move, map[string]any{"id": id, "folder_id": outer, "order": "3"}}, []string{id},
			summary(func(u quest.Quest) any { return u.FolderID + " " + u.Order }), outer + " 3"},
		{cmd{quest.Delete, map[string]any{"id": id}}, []string{id}, func() any { return len(f.list(t)) }, 1},
		{cmd{quest.Restore, map[string]any{"id": gone}}, []string{gone, inner},
			func() any { return f.get(t, gone).FolderID }, inner},
		{addTask, []string{madeTask}, summary(func(u quest.Quest) any {
			return []any{taskIDs(u.Tasks), u.Tasks[0].Optional, u.Tasks[0].Key, u.Rev}
		}), nil},
		{cmd{quest.RenameTask, map[string]any{"id": tasks[0], "name": "Ask"}}, []string{tasks[0]},
			summary(func(u quest.Quest) any { return u.Tasks[0].Name + " " + u.Tasks[0].Key }), "Ask ask_around"},
		{cmd{quest.SetTaskKey, map[string]any{"id": tasks[0], "key": "ask"}}, []string{tasks[0]},
			summary(func(u quest.Quest) any { return u.Tasks[0].Key }), "ask"},
		{cmd{quest.SetTaskOptional, map[string]any{"id": tasks[0], "optional": true}}, []string{tasks[0]},
			summary(func(u quest.Quest) any { return u.Tasks[0].Optional }), true},
		// Without an order, a task goes after the quest's last.
		{cmd{quest.MoveTask, map[string]any{"id": tasks[0]}}, []string{tasks[0]},
			summary(func(u quest.Quest) any { return taskIDs(u.Tasks) }), []string{tasks[1], tasks[0]}},
		{cmd{quest.DeleteTask, map[string]any{"id": tasks[0]}}, []string{tasks[0]},
			summary(func(u quest.Quest) any { return taskIDs(u.Tasks) }), []string{tasks[1]}},
		{cmd{quest.RestoreTask, map[string]any{"id": tasks[2]}}, []string{tasks[2]},
			summary(func(u quest.Quest) any { return taskIDs(u.Tasks) }), tasks},
	} {
		all, live := f.state(t, true), f.state(t, false)
		res := f.must(t, c.cmd)
		var changes []string
		for _, r := range res.Revisions {
			changes = append(changes, ids.Encode(r.Kind, r.ID))
		}
		slices.Sort(changes)
		slices.Sort(c.changes)
		if !slices.Equal(changes, c.changes) {
			t.Errorf("%s changed %v, want %v", c.cmd.typ, changes, c.changes)
		}
		want := c.want
		if want == nil {
			want = []any{[]string{madeTask, tasks[0], tasks[1]}, true, "new", f.get(t, id).Rev}
		}
		if got := c.read(); fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("after %v, got %v, want %v", c.cmd, got, want)
		}
		done := f.state(t, true)
		undone := f.undo(t, res)
		if got := f.state(t, false); got != live {
			t.Errorf("the undo of %v leaves %s, want %s", c.cmd, got, live)
		}
		// What a command created, its undo leaves in the trash.
		if created := c.cmd.typ == quest.Create || c.cmd.typ == quest.CreateTask; !created {
			if got := f.state(t, true); got != all {
				t.Errorf("the undo of %v leaves %s, with the trash, want %s", c.cmd, got, all)
			}
		}
		redone := f.undo(t, undone)
		if got := f.state(t, true); got != done {
			t.Errorf("the redo of %v leaves %s, want %s", c.cmd, got, done)
		}
		f.undo(t, redone)
	}
	if got := f.get(t, other); got.Rev != 1 {
		t.Errorf("the commands of other quests changed %+v", got.QuestSummary)
	}
}

// TestTrashModel checks every command that deletes or restores a quest or one
// of its two tasks, from each state that the three can be in, against a
// model of them: a quest and a task are each deleted themselves or not, and a
// task is in the trash if it is, or if its quest is. Deleting what is
// deleted already, and restoring what is not, changes nothing. A quest in the
// trash keeps its tasks as they are, whose deletion and restoration is
// refused, so that restoring it brings back, in their order, those that its
// deletion took, and no task that was deleted before it (AC3). The undo of
// each leaves the state that it was in, and the undo's undo the state that it
// left, and each is one change of one entity.
//
// Verifies: FR-QUEST-01/AC3, FR-QUEST-01/AC2
func TestTrashModel(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	type state struct{ quest, first, second bool }
	// What the commands do, which say whether they apply, are refused, or
	// change nothing.
	type outcome int
	const (
		applies outcome = iota
		nothing
		refusal
	)
	trashQuest := func(to bool) func(state) (state, outcome) {
		return func(s state) (state, outcome) {
			if s.quest == to {
				return s, nothing
			}
			s.quest = to
			return s, applies
		}
	}
	trashTask := func(to, second bool) func(state) (state, outcome) {
		return func(s state) (state, outcome) {
			at := &s.first
			if second {
				at = &s.second
			}
			switch {
			// The deletion of a task that is deleted itself changes nothing,
			// wherever its quest is; any other change of a task of a quest in
			// the trash is refused.
			case to && *at:
				return s, nothing
			case s.quest:
				return s, refusal
			case *at == to:
				return s, nothing
			}
			*at = to
			return s, applies
		}
	}
	for bits := range 8 {
		from := state{bits&1 != 0, bits&2 != 0, bits&4 != 0}
		for n, step := range []struct {
			typ  commands.Type
			of   int
			then func(state) (state, outcome)
		}{
			{quest.Delete, 0, trashQuest(true)}, {quest.Restore, 0, trashQuest(false)},
			{quest.DeleteTask, 1, trashTask(true, false)}, {quest.RestoreTask, 1, trashTask(false, false)},
			{quest.DeleteTask, 2, trashTask(true, true)}, {quest.RestoreTask, 2, trashTask(false, true)},
		} {
			name := fmt.Sprintf("%+v, %s of %d", from, step.typ, step.of)
			id, tasks := f.quest(t, fmt.Sprintf("Quest %d %d", bits, n), "One", "Two")
			// The second before the first, so that their order is not that of
			// their IDs.
			f.must(t, cmd{quest.MoveTask, map[string]any{"id": tasks[0]}})
			entities := []string{id, tasks[0], tasks[1]}
			for i, c := range []struct {
				deleted bool
				id      string
				typ     commands.Type
			}{{from.first, tasks[0], quest.DeleteTask}, {from.second, tasks[1], quest.DeleteTask},
				{from.quest, id, quest.Delete}} {
				if c.deleted {
					if res := f.must(t, cmd{c.typ, map[string]any{"id": c.id}}); len(res.Revisions) != 1 {
						t.Fatalf("%s: the deletion %d changed %v", name, i, res.Revisions)
					}
				}
			}
			check := func(when string, s state) {
				t.Helper()
				want := []string{}
				if !s.second {
					want = append(want, tasks[1])
				}
				if !s.first {
					want = append(want, tasks[0])
				}
				u, err := f.read(t, id)
				switch {
				case s.quest && !errors.Is(err, quest.ErrNotFound):
					t.Errorf("%s, %s: the quest in the trash is %+v, %v", name, when, u, err)
				case !s.quest && (err != nil || !slices.Equal(taskIDs(u.Tasks), want)):
					t.Errorf("%s, %s: the quest's tasks are %v, %v, want %v", name, when, taskIDs(u.Tasks), err, want)
				}
				var got state
				if err := f.d.Admin(t).QueryRow(context.Background(), `SELECT
					(SELECT deleted_at IS NOT NULL FROM quest WHERE id = $1),
					(SELECT deleted_at IS NOT NULL FROM quest_task WHERE id = $2),
					(SELECT deleted_at IS NOT NULL FROM quest_task WHERE id = $3)`, decodeID(t, ids.Quest, id),
					decodeID(t, ids.QuestTask, tasks[0]), decodeID(t, ids.QuestTask, tasks[1])).Scan(&got.quest,
					&got.first, &got.second); err != nil {
					t.Fatal(err)
				}
				if got != s {
					t.Errorf("%s, %s: the rows are %+v, want %+v", name, when, got, s)
				}
			}
			check("before", from)
			to, want := step.then(from)
			res, err := f.apply(t, cmd{step.typ, map[string]any{"id": entities[step.of]}})
			if want == refusal {
				if r := refused(t, err); r.Field != "id" || r.Reason != nil {
					t.Errorf("%s was refused at %s for %v", name, r.Field, r.Reason)
				}
				check("after", from)
				continue
			}
			if err != nil {
				t.Errorf("%s: %v", name, err)
				continue
			}
			check("after", to)
			if want == nothing {
				if len(res.Revisions) != 0 {
					t.Errorf("%s changed %v, want nothing", name, res.Revisions)
				}
				continue
			}
			if len(res.Revisions) != 1 || ids.Encode(res.Revisions[0].Kind, res.Revisions[0].ID) != entities[step.of] {
				t.Errorf("%s changed %v, want %s alone", name, res.Revisions, entities[step.of])
			}
			undone := f.undo(t, res)
			check("undone", from)
			f.undo(t, undone)
			check("redone", to)
		}
	}
}

// decodeID returns the UUID of id, an ID of the kind, or fails the test.
func decodeID(t *testing.T, kind ids.Kind, id string) ids.UUID {
	t.Helper()
	u, err := ids.Decode(kind, id)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

// TestRevisionConflict checks what the answer of a batch against a stale
// revision shows of a quest and of a task (commands.Entity.States): a quest
// with its description and its tasks, and, once the quest is in the trash, when
// it went there, which each task that is there with it says too, in the quest's
// state as in its own, and without the task that was deleted before it.
func TestRevisionConflict(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, tasks := f.quest(t, "The ferryman's debt", "Ask around", "Find the oar", "Pay")
	f.must(t, cmd{quest.Describe, map[string]any{"id": id, "description": paragraph("He wants it back.")}},
		cmd{quest.DeleteTask, map[string]any{"id": tasks[0]}})
	// conflict reads into state what a command on the entity of the ID is
	// answered with, which expects a revision that it never had.
	conflict := func(typ commands.Type, kind ids.Kind, entity string, state any) {
		t.Helper()
		raw, _ := json.Marshal(map[string]any{"id": entity, "name": "New"})
		_, err := f.pipeline.Apply(context.Background(), f.actor(), f.project, []commands.Command{{ID: ids.New(),
			Type: typ, Payload: raw, ExpectedRev: map[commands.Ref]int64{{Kind: kind,
				ID: decodeID(t, kind, entity)}: 99}}})
		var refused *commands.RevisionConflictError
		if !errors.As(err, &refused) || len(refused.Conflicts) != 1 ||
			json.Unmarshal(refused.Conflicts[0].State, state) != nil {
			t.Fatalf("%s against a stale revision: %v", typ, err)
		}
	}
	var u quest.Quest
	var task quest.QuestTask
	conflict(quest.Rename, ids.Quest, id, &u)
	conflict(quest.RenameTask, ids.QuestTask, tasks[1], &task)
	if u.DeletedAt != nil || u.Rev != 2 || plain(u) != "He wants it back." || !slices.Equal(taskIDs(u.Tasks), tasks[1:]) ||
		u.Tasks[0].DeletedAt != nil || task.ID != tasks[1] || task.DeletedAt != nil {
		t.Errorf("the conflicts hold %+v and %+v, want the quest with the tasks %v", u, task, tasks[1:])
	}

	f.must(t, cmd{quest.Delete, map[string]any{"id": id}})
	u, task = quest.Quest{}, quest.QuestTask{}
	conflict(quest.Rename, ids.Quest, id, &u)
	conflict(quest.RenameTask, ids.QuestTask, tasks[1], &task)
	if u.DeletedAt == nil || !slices.Equal(taskIDs(u.Tasks), tasks[1:]) {
		t.Fatalf("the conflict of a quest in the trash holds %+v, want it there, with the tasks %v", u, tasks[1:])
	}
	for _, in := range append(u.Tasks, task) {
		if in.DeletedAt == nil || !in.DeletedAt.Equal(*u.DeletedAt) {
			t.Errorf("the task %s went to the trash at %v, want %v, as its quest did", in.ID, in.DeletedAt, u.DeletedAt)
		}
	}
}

// TestRefusals checks what else refuses a batch: a change of a quest or of a
// task that the project does not have, or that is in its trash; a task of
// such a quest; a folder that is not one of quests; an ID that another has;
// and a folder of quests that holds one.
func TestRefusals(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, tasks := f.quest(t, "The ferryman's debt", "Find the oar")
	trashed, trashedTasks := f.quest(t, "Gone", "Left")
	boards, quests := folderID(), folderID()
	held, _ := newQuest("Held", map[string]any{"folder_id": quests})
	f.must(t, cmd{quest.Delete, map[string]any{"id": trashed}},
		cmd{board.CreateFolder, map[string]any{"id": boards, "kind": "board", "name": "Boards"}},
		cmd{board.CreateFolder, map[string]any{"id": quests, "kind": "quest", "name": "Quests"}}, held)
	before := f.state(t, true)
	change := func(typ commands.Type, id string) cmd {
		p := map[string]any{"id": id}
		switch typ {
		case quest.Rename, quest.RenameTask:
			p["name"] = "Other"
		case quest.SetKey, quest.SetTaskKey:
			p["key"] = "other"
		case quest.Describe:
			p["description"] = paragraph("Other.")
		case quest.SetCompletesItself:
			p["completes_itself"] = false
		case quest.SetTaskOptional:
			p["optional"] = true
		}
		return cmd{typ, p}
	}
	type refusal struct {
		cmd    cmd
		field  string
		reason error
	}
	var cases []refusal
	for _, typ := range []commands.Type{quest.Rename, quest.SetKey, quest.Describe, quest.SetCompletesItself,
		quest.Move} {
		cases = append(cases, refusal{change(typ, trashed), "id", nil}, refusal{change(typ, questID()), "id", nil})
	}
	for _, typ := range []commands.Type{quest.Delete, quest.Restore} {
		cases = append(cases, refusal{change(typ, questID()), "id", nil})
	}
	for _, typ := range []commands.Type{quest.RenameTask, quest.SetTaskKey, quest.SetTaskOptional, quest.MoveTask,
		quest.DeleteTask, quest.RestoreTask} {
		cases = append(cases, refusal{change(typ, trashedTasks[0]), "id", nil},
			refusal{change(typ, taskID()), "id", nil})
	}
	inTrash, _ := newTask(trashed, "Other", nil)
	inNone, _ := newTask(questID(), "Other", nil)
	sameTask, _ := newTask(id, "Other", map[string]any{"id": tasks[0]})
	sameQuest, _ := newQuest("Other", map[string]any{"id": id})
	sameTrashed, _ := newQuest("Other", map[string]any{"id": trashed})
	wrongFolder, _ := newQuest("Other", map[string]any{"folder_id": boards})
	cases = append(cases, refusal{inTrash, "quest_id", nil}, refusal{inNone, "quest_id", nil},
		refusal{sameTask, "id", commands.ErrIDTaken}, refusal{sameQuest, "id", commands.ErrIDTaken},
		refusal{sameTrashed, "id", commands.ErrIDTaken}, refusal{wrongFolder, "folder_id", nil},
		refusal{cmd{quest.Move, map[string]any{"id": id, "folder_id": boards}}, "folder_id", nil},
		refusal{cmd{board.DeleteFolder, map[string]any{"id": quests}}, "id", board.ErrFolderNotEmpty})
	for _, c := range cases {
		_, err := f.apply(t, c.cmd)
		if r := refused(t, err); r.Field != c.field || !errors.Is(r.Reason, c.reason) {
			t.Errorf("%v was refused at %s for %v, want %s, %v", c.cmd, r.Field, r.Reason, c.field, c.reason)
		}
	}
	long := strings.Repeat("a", quest.MaxNameLength+1)
	for _, name := range []string{"", "  ", " Oar", "Oar\n", long} {
		q, _ := newQuest(name, nil)
		k, _ := newTask(id, name, nil)
		for _, c := range []cmd{q, k, {quest.Rename, map[string]any{"id": id, "name": name}},
			{quest.RenameTask, map[string]any{"id": tasks[0], "name": name}}} {
			_, err := f.apply(t, c)
			var invalid *commands.InvalidError
			if !errors.As(err, &invalid) || invalid.Problems[0].Field != "payload.name" {
				t.Errorf("%s with the name %q: %v, want it invalid at payload.name", c.typ, name, err)
			}
		}
	}
	if after := f.state(t, true); after != before {
		t.Errorf("the refused commands changed the quests: %s, want %s", after, before)
	}
}

// TestLimits checks that the 501st quest of a project and the 51st task of a
// quest are refused, by a create and by a restoration from the trash, with an
// error that names the limit, and that what is in the trash does not count.
//
// Verifies: FR-QUEST-01/AC5
func TestLimits(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, tasks := f.quest(t, "Full", "One", "Two")
	spare, _ := f.quest(t, "Spare")
	// In the trash, they count towards neither limit.
	f.must(t, cmd{quest.DeleteTask, map[string]any{"id": tasks[0]}}, cmd{quest.Delete, map[string]any{"id": spare}})
	var cmds []cmd
	for i := range quest.MaxTasks - 1 {
		c, _ := newTask(id, fmt.Sprintf("Task %d", i), nil)
		cmds = append(cmds, c)
	}
	for i := range quest.MaxQuests - 1 {
		c, _ := newQuest(fmt.Sprintf("Quest %d", i), nil)
		cmds = append(cmds, c)
	}
	for batch := range slices.Chunk(cmds, 100) {
		f.must(t, batch...)
	}
	list := f.list(t)
	if len(list) != quest.MaxQuests || len(f.get(t, id).Tasks) != quest.MaxTasks {
		t.Fatalf("the project has %d quests, and the quest %d tasks", len(list), len(f.get(t, id).Tasks))
	}
	before := f.state(t, true)
	oneQuest, _ := newQuest("One more", nil)
	oneTask, _ := newTask(id, "One more", nil)
	for _, c := range []struct {
		cmd   cmd
		field string
		limit int
	}{{oneQuest, "id", quest.MaxQuests}, {cmd{quest.Restore, map[string]any{"id": spare}}, "id", quest.MaxQuests},
		{oneTask, "quest_id", quest.MaxTasks},
		{cmd{quest.RestoreTask, map[string]any{"id": tasks[0]}}, "id", quest.MaxTasks}} {
		_, err := f.apply(t, c.cmd)
		r := refused(t, err)
		if r.Field != c.field || r.Reason != nil || !strings.Contains(r.Message, fmt.Sprint(c.limit)) {
			t.Errorf("%s was refused at %s with %q, want %s, naming %d", c.cmd.typ, r.Field, r.Message, c.field, c.limit)
		}
	}
	if after := f.state(t, true); after != before {
		t.Error("the refused commands changed the quests")
	}
	// Room for one again, in the same batch too.
	f.must(t, cmd{quest.DeleteTask, map[string]any{"id": tasks[1]}}, cmd{quest.RestoreTask, map[string]any{"id": tasks[0]}},
		cmd{quest.Delete, map[string]any{"id": list[len(list)-1].ID}}, cmd{quest.Restore, map[string]any{"id": spare}})
}

// TestReads checks the two reads: the list, a page at a time, in the order of
// the quests' IDs, each with its tasks in their order, and a quest's own read,
// with its description; and that a quest that is in the trash, or another
// project's, is in neither, and that someone without a role reads neither.
func TestReads(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	ctx := context.Background()
	if list := f.list(t); list == nil || len(list) != 0 {
		t.Errorf("the quests of a project without any are %#v, want an empty list", list)
	}
	var made []string
	after := ids.New()
	for i := range 3 {
		u := ids.NewAfter(after)
		after = u
		c, id := newQuest(fmt.Sprintf("Quest %d", i), map[string]any{"id": ids.Encode(ids.Quest, u),
			"description": paragraph(fmt.Sprintf("About %d.", i))})
		f.must(t, c)
		made = append(made, id)
	}
	late, lateID := newTask(made[1], "Late", map[string]any{"order": "8"})
	early, earlyID := newTask(made[1], "Early", map[string]any{"order": "2"})
	f.must(t, late, early)
	gone, _ := f.quest(t, "Gone")
	f.must(t, cmd{quest.Delete, map[string]any{"id": gone}})
	var got []string
	for cursor, done := (ids.UUID{}), false; !done; {
		page, err := f.quests.Quests(ctx, f.actor(), f.project, cursor, 2)
		if err != nil {
			t.Fatal(err)
		}
		for _, u := range page {
			got = append(got, u.ID)
			if want := []string{}; u.ID != made[1] && (u.Tasks == nil || !slices.Equal(taskIDs(u.Tasks), want)) {
				t.Errorf("the tasks of %s are %#v, want none", u.ID, u.Tasks)
			}
			cursor = decodeID(t, ids.Quest, u.ID)
		}
		done = len(page) < 2
	}
	if !slices.Equal(got, made) {
		t.Errorf("the quests are %v, want %v", got, made)
	}
	if tasks := taskIDs(f.get(t, made[1]).Tasks); !slices.Equal(tasks, []string{earlyID, lateID}) ||
		!slices.Equal(taskIDs(f.list(t)[1].Tasks), tasks) {
		t.Errorf("the tasks are %v, and the list's %v, want %v", tasks, f.list(t)[1].Tasks, []string{earlyID, lateID})
	}
	if text := plain(f.get(t, made[2])); text != "About 2." {
		t.Errorf("the description is %q", text)
	}
	if _, err := f.read(t, gone); !errors.Is(err, quest.ErrNotFound) {
		t.Errorf("a quest in the trash: %v, want ErrNotFound", err)
	}
	p, err := f.projects.Create(ctx, f.owner, f.ws, project.Settings{Name: "Other"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.quests.Quest(ctx, f.actor(), decodeID(t, ids.Project, p.ID), decodeID(t, ids.Quest,
		made[0])); !errors.Is(err, quest.ErrNotFound) {
		t.Errorf("another project's quest: %v, want ErrNotFound", err)
	}
	stranger, err := isolationtest.NewUser(ctx, f.d.Admin(t))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.quests.Quests(ctx, commands.Actor{UserID: stranger}, f.project, ids.UUID{}, 10); !errors.Is(err,
		project.ErrNotFound) {
		t.Errorf("a stranger's read of the quests: %v, want project.ErrNotFound", err)
	}
	if _, err := f.quests.Quest(ctx, commands.Actor{UserID: stranger}, f.project, decodeID(t, ids.Quest,
		made[0])); !errors.Is(err, project.ErrNotFound) {
		t.Errorf("a stranger's read of a quest: %v, want project.ErrNotFound", err)
	}
}
