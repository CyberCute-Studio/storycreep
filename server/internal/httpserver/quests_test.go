package httpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/quest"
	"github.com/CyberCute-Studio/storycreep/server/internal/trash"
	"github.com/CyberCute-Studio/storycreep/server/internal/validation"
)

func questsPath(project string) string           { return projectPath(project) + "/quests" }
func questPath(project, q string) string         { return questsPath(project) + "/" + q }
func newQuestID() string                         { return ids.Encode(ids.Quest, ids.New()) }
func newQuestTaskID() string                     { return ids.Encode(ids.QuestTask, ids.New()) }
func questCommand(typ string, p any) wireCommand { return wireCommand{Type: typ, Payload: p} }

// quest adds a quest to the project, as the superuser, and returns its ID.
func (f *rolesFixture) quest(t *testing.T, project string) string {
	t.Helper()
	id := ids.New()
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO quest (id, workspace_id, project_id, "order", key,
		name) VALUES ($1, $2, $3, 'V', $4, 'The ferryman''s debt')`, id, decode(t, ids.Workspace, f.ws),
		decode(t, ids.Project, project), "debt_"+strings.ReplaceAll(id.String(), "-", "")); err != nil {
		t.Fatal(err)
	}
	return ids.Encode(ids.Quest, id)
}

// TestQuests checks the routes that read a project's quests: once its
// commands have made two, one of them with tasks and in a folder, the list
// has both, page by page, with their tasks in their order and without their
// descriptions, which a quest's own read returns; a quest and a task take the
// key of a component and a task's of another quest, but not another quest's,
// or another task's of the quest, which are refused with key_taken at the
// key; and a quest in the trash is not found, and is listed there, by its
// name, without its tasks, from where its command restores it with them.
//
// Verifies: FR-QUEST-01/AC1, FR-QUEST-01/AC3
func TestQuests(t *testing.T) {
	t.Parallel()
	s, _, owner, ws := inviteServer(t, "open", nil)
	p := createProject(t, s.main, owner, ws, "Harbour").ID
	folder, debt, other := newFolderID(), newQuestID(), newQuestID()
	oar, pay, gone := newQuestTaskID(), newQuestTaskID(), newQuestTaskID()
	cast := newComponentTypeID()
	sendBatch(t, s.main, owner, p,
		questCommand("folder.create", map[string]any{"id": folder, "kind": "quest", "name": "Act I"}),
		questCommand("component_type.create", map[string]any{"id": cast, "name": "Cast"}),
		questCommand("component.create", map[string]any{"id": newComponentID(), "component_type_id": cast,
			"name": "The ferryman's debt"}),
		questCommand("quest.create", map[string]any{"id": debt, "name": "The ferryman's debt", "folder_id": folder,
			"description": paragraph("He wants his oar back.")}),
		questCommand("quest_task.create", map[string]any{"id": pay, "quest_id": debt, "name": "Pay him", "order": "5",
			"optional": true}),
		questCommand("quest_task.create", map[string]any{"id": oar, "quest_id": debt, "name": "Find the oar",
			"order": "3"}),
		questCommand("quest_task.create", map[string]any{"id": gone, "quest_id": debt, "name": "Ask around",
			"order": "4"}),
		questCommand("quest.create", map[string]any{"id": other, "name": "Another", "completes_itself": false}),
		questCommand("quest_task.create", map[string]any{"id": newQuestTaskID(), "quest_id": other,
			"name": "Find the oar"}))
	sendBatch(t, s.main, owner, p, questCommand("quest_task.delete", map[string]any{"id": gone}))

	read := func(id string) quest.Quest {
		t.Helper()
		var q quest.Quest
		if res := call(s.main, http.MethodGet, questPath(p, id), nil, owner.header(false)); res.status != http.StatusOK ||
			json.Unmarshal(res.body, &q) != nil {
			t.Fatalf("read the quest %s: %d %s", id, res.status, res.body)
		}
		return q
	}
	want := []quest.QuestTask{{ID: oar, QuestID: debt, Key: "find_the_oar", Name: "Find the oar", Order: "3", Rev: 1},
		{ID: pay, QuestID: debt, Key: "pay_him", Name: "Pay him", Order: "5", Optional: true, Rev: 1}}
	// wanted reports whether the tasks are want, whenever they were made.
	wanted := func(tasks []quest.QuestTask) bool {
		got := slices.Clone(tasks)
		for i := range got {
			got[i].CreatedAt, got[i].UpdatedAt = time.Time{}, time.Time{}
		}
		return slices.Equal(got, want)
	}
	q := read(debt)
	if text, err := json.Marshal(q.Description); err != nil || q.Key != "the_ferryman_s_debt" || q.FolderID != folder ||
		!q.CompletesItself || q.Rev != 1 || !wanted(q.Tasks) ||
		!strings.Contains(string(text), "He wants his oar back.") {
		t.Errorf("the quest is %+v, want the tasks %+v", q, want)
	}
	listed := allPages[json.RawMessage](t, s.main, owner, questsPath(p)+"?", 1)
	var ofList []string
	for _, item := range listed {
		var got quest.QuestSummary
		if err := json.Unmarshal(item, &got); err != nil {
			t.Fatal(err)
		}
		ofList = append(ofList, got.ID)
		if got.ID == debt && !wanted(got.Tasks) || strings.Contains(string(item), "description") {
			t.Errorf("the list has the quest %s", item)
		}
	}
	slices.Sort(ofList)
	if all := []string{debt, other}; !slices.Equal(ofList, slices.Sorted(slices.Values(all))) {
		t.Errorf("the quests are %v, want %v", ofList, all)
	}

	// The keys that are taken.
	for _, c := range []wireCommand{
		questCommand("quest.create", map[string]any{"id": newQuestID(), "name": "Third", "key": "another"}),
		questCommand("quest.set_key", map[string]any{"id": debt, "key": "another"}),
		questCommand("quest_task.create", map[string]any{"id": newQuestTaskID(), "quest_id": debt, "name": "Third",
			"key": "pay_him"}),
		questCommand("quest_task.set_key", map[string]any{"id": oar, "key": "pay_him"}),
	} {
		res := call(s.main, http.MethodPost, commandsPath(p), commandBatch(t, c), owner.header(true))
		wantCode(t, c.Type+" of a key that is taken", res, http.StatusConflict, api.CodeKeyTaken)
		if _, locs, _ := problemsOf(t, res); !slices.Equal(locs, []string{"body.commands[0].payload.key"}) {
			t.Errorf("%s of a key that is taken is refused at %v, want its key", c.Type, locs)
		}
	}

	// The trash.
	sendBatch(t, s.main, owner, p, questCommand("quest.delete", map[string]any{"id": debt}))
	wantCode(t, "a quest in the trash", call(s.main, http.MethodGet, questPath(p, debt), nil, owner.header(false)),
		http.StatusNotFound, api.CodeNotFound)
	wantCode(t, "a task's ID as a quest's", call(s.main, http.MethodGet, questPath(p, oar), nil, owner.header(false)),
		http.StatusBadRequest, api.CodeInvalidID)
	wantCode(t, "a cursor of another list", call(s.main, http.MethodGet, questsPath(p)+"?cursor=nope", nil,
		owner.header(false)), http.StatusBadRequest, api.CodeInvalidCursor)
	items := allPages[trash.Item](t, s.main, owner, projectTrashPath(p)+"?", 10)
	if len(items) != 1 || items[0].Kind != "quest" || items[0].ID != debt || items[0].Name != "The ferryman's debt" {
		t.Errorf("the trash lists %+v, want the quest alone", items)
	}
	sendBatch(t, s.main, owner, p, questCommand("quest.restore", map[string]any{"id": debt}))
	if q := read(debt); !wanted(q.Tasks) || q.FolderID != folder || q.Rev != 3 {
		t.Errorf("the restored quest is %+v, want the tasks %+v", q, want)
	}
}

// TestQuestReferences checks what a quest's description does as it names the
// project's content: the usages of the variable and the attribute that it
// shows and of the component that it mentions list it, by its ID, while it is
// not in the trash; the deletion of each is refused while it does
// (FR-PROJ-06), and is not once the quest is deleted; and a description that
// shows a variable of a board, which a quest does not belong to, is a finding
// of the validation, with the quest as its entity, since a change of the
// variable's scope may leave any description so.
//
// Verifies: FR-DEP-01/AC2, FR-DEP-03/AC3
func TestQuestReferences(t *testing.T) {
	t.Parallel()
	w := newUsageWorld(t)
	h, o, p := w.s.main, w.owner, w.project
	errand, purse, nell := newQuestID(), ids.Encode(ids.Variable, ids.New()), newComponentID()
	sendBatch(t, h, o, p,
		questCommand("variable.create", map[string]any{"id": purse, "key": "purse", "type": "int", "scope": "global"}),
		questCommand("component.create", map[string]any{"id": nell, "component_type_id": w.cast, "name": "Nell"}),
		questCommand("quest.create", map[string]any{"id": errand, "name": "Errand", "description": richText(
			textInline("You have "), valueInline(purse), textInline(", "), mentionInline(nell), textInline(" has "),
			attributeInline(nell, w.mood))}))
	usagesOf := func(what, path string, want ...string) {
		t.Helper()
		w.wantSites(t, what, usages(t, h, o, path, 50), want...)
	}
	attribute := componentUsagesPath(p, nell, "read")
	usagesOf("purse's reads", variableUsagesPath(p, purse, "read"), "quest_description "+errand)
	usagesOf("Nell's mentions", componentUsagesPath(p, nell, "mention"), "quest_description "+errand)
	usagesOf("the reads of Nell's attributes", attribute, "quest_description "+errand+" "+w.mood)
	deletions := []wireCommand{questCommand("variable.delete", map[string]any{"id": purse}),
		questCommand("component.delete", map[string]any{"id": nell})}
	for i, c := range deletions {
		res := call(h, http.MethodPost, commandsPath(p), commandBatch(t, c), o.header(true))
		wantCode(t, c.Type+" of what a quest's description names", res, http.StatusConflict,
			[]api.Code{api.CodeVariableInUse, api.CodeComponentInUse}[i])
		if body := string(res.body); !strings.Contains(body, "quest_description") || !strings.Contains(body, errand) {
			t.Errorf("%s is refused without naming the quest: %s", c.Type, body)
		}
	}

	findings := func() []string {
		t.Helper()
		var r validation.Report
		if res := call(h, http.MethodGet, validationPath(p), nil, o.header(false)); res.status != http.StatusOK ||
			json.Unmarshal(res.body, &r) != nil {
			t.Fatalf("read the report: %d %s", res.status, res.body)
		}
		var out []string
		for _, f := range r.Findings {
			if f.EntityType == "quest" {
				out = append(out, fmt.Sprintf("%s %s %s %s: %s", f.Code, f.EntityID, f.Field, f.Target.ID, f.Message))
			}
		}
		return out
	}
	if got := findings(); len(got) != 0 {
		t.Errorf("the findings of the quest are %v, want none", got)
	}
	res := sendBatch(t, h, o, p, questCommand("variable.set_scope", map[string]any{"id": purse, "scope": "board",
		"board_id": w.harbour}))
	if got, want := findings(), []string{"ref_dangling " + errand + " description " + purse +
		": This shows a board's variable, which only that board can read, as a quest belongs to no board."}; !slices.Equal(got, want) {
		t.Errorf("once the variable is a board's, the findings of the quest are %v, want %v", got, want)
	}
	sendBatch(t, h, o, p, undoCommands(res.Undo)...)
	if got := findings(); len(got) != 0 {
		t.Errorf("once the variable is global again, the findings of the quest are %v, want none", got)
	}

	// A quest in the trash uses nothing.
	sendBatch(t, h, o, p, questCommand("quest.delete", map[string]any{"id": errand}))
	usagesOf("once the quest is deleted, purse's reads", variableUsagesPath(p, purse, "read"))
	usagesOf("once the quest is deleted, Nell's mentions", componentUsagesPath(p, nell, "mention"))
	usagesOf("once the quest is deleted, the reads of Nell's attributes", attribute)
	deleted := sendBatch(t, h, o, p, deletions...)
	if got := findings(); len(got) != 0 {
		t.Errorf("the findings of a quest in the trash are %v, want none", got)
	}
	sendBatch(t, h, o, p, undoCommands(deleted.Undo)...)
	sendBatch(t, h, o, p, questCommand("quest.restore", map[string]any{"id": errand}))
	usagesOf("once the quest is restored, purse's reads", variableUsagesPath(p, purse, "read"),
		"quest_description "+errand)
}

// TestQuestSearch checks that the search finds a quest by its name, its key,
// its description, and its tasks' names and keys, each as later batches
// leave them, without what its description shows and mentions; that it finds
// neither a quest in the trash nor by a task that is; and that the filter of
// its type keeps quests alone.
//
// Verifies: FR-PROJ-03/AC2
func TestQuestSearch(t *testing.T) {
	t.Parallel()
	w := newSearchWorld(t)
	h, o, p := w.s.main, w.owner, w.project
	debt, oar := newQuestID(), newQuestTaskID()
	sendBatch(t, h, o, p,
		questCommand("quest.create", map[string]any{"id": debt, "name": "The ferryman's debt", "key": "obol",
			"description": richText(textInline("Bring the lantern to "), mentionInline(w.elara), textInline("."))}),
		questCommand("quest_task.create", map[string]any{"id": oar, "quest_id": debt, "name": "Recover the paddle",
			"key": "oar_found"}))
	finds := func(when string, want bool, queries ...string) {
		t.Helper()
		for _, q := range queries {
			if got := slices.Contains(searchIDs(t, h, o, p, q, 50), debt); got != want {
				t.Errorf("%s, the search for %s finds the quest: %t, want %t", when, q, got, want)
			}
		}
		if drift := searchDrift(t, w.admin, p); len(drift) > 0 {
			t.Errorf("%s, the documents of search are not what the content holds: %q", when, drift)
		}
	}
	finds("once it is created", true, "ferryman", "obol", "bring the lantern", "paddle", "oar_found", "found")
	finds("once it is created", false, "elara")
	r := resultOf(t, searchPage(t, h, o, searchPath(p, "lantern", "limit", "50")).Items, debt)
	if r.Type != "quest" || r.BoardID != "" || r.NodeID != "" || marked(r.Title) != "The ferryman's debt" ||
		marked(r.Snippet) != "obol\nBring the [lantern] to  .\nRecover the paddle\noar_found" {
		t.Errorf("the quest's result is %+v, titled %q, with the snippet %q", r, marked(r.Title), marked(r.Snippet))
	}
	if got := searchIDs(t, h, o, p, "lantern", 50, "type", "quest"); !slices.Equal(got, []string{debt}) {
		t.Errorf("the search for lantern of quests finds %v, want %s alone", got, debt)
	}
	sendBatch(t, h, o, p, questCommand("quest.rename", map[string]any{"id": debt, "name": "A debt"}),
		questCommand("quest.set_key", map[string]any{"id": debt, "key": "drachma"}),
		questCommand("quest.describe", map[string]any{"id": debt, "description": paragraph("Cross the river.")}),
		questCommand("quest_task.rename", map[string]any{"id": oar, "name": "Find the scull"}),
		questCommand("quest_task.set_key", map[string]any{"id": oar, "key": "scull"}))
	finds("once it is changed", true, "debt", "drachma", "river", "find", "scull")
	finds("once it is changed", false, "ferryman", "obol", "lantern", "paddle", "oar_found")
	deleted := sendBatch(t, h, o, p, questCommand("quest_task.delete", map[string]any{"id": oar}))
	finds("once its task is deleted", false, "scull")
	sendBatch(t, h, o, p, undoCommands(deleted.Undo)...)
	finds("once its task is restored", true, "scull")
	sendBatch(t, h, o, p, questCommand("quest.delete", map[string]any{"id": debt}))
	finds("once it is deleted", false, "debt", "scull")
	sendBatch(t, h, o, p, questCommand("quest.restore", map[string]any{"id": debt}))
	finds("once it is restored", true, "debt", "scull")
}
