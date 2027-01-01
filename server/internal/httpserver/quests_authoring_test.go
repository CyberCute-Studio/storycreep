package httpserver

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/authoring"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/orderkey"
	"github.com/CyberCute-Studio/storycreep/server/internal/quest"
)

// questsFile and foldersFile are the files of an archive that hold its quests
// and their folders.
const questsFile, foldersFile = "draft/quests.json", "draft/folders.json"

// questOutline returns the project's quests as a reader lists them, by their
// orders, each as its name, its key, its folder's name, whether it completes
// itself, and its tasks, in their order: what an export and an import, and a
// duplication, have to keep, whatever its IDs.
func questOutline(t *testing.T, h http.Handler, si signedIn, project string) []string {
	t.Helper()
	folders := map[string]string{"": "-"}
	for _, f := range allPages[struct {
		ID, Name string
	}](t, h, si, foldersPath(project)+"?kind=quest", 50) {
		folders[f.ID] = f.Name
	}
	list := allPages[quest.QuestSummary](t, h, si, questsPath(project)+"?", 50)
	slices.SortFunc(list, func(a, b quest.QuestSummary) int { return strings.Compare(a.Order, b.Order) })
	out := make([]string, len(list))
	for i, q := range list {
		out[i] = fmt.Sprintf("%s (%s) in %s, %t:", q.Name, q.Key, folders[q.FolderID], q.CompletesItself)
		for _, k := range q.Tasks {
			out[i] += fmt.Sprintf(" %s (%s) %t;", k.Name, k.Key, k.Optional)
		}
	}
	return out
}

// TestQuestsInAnArchive checks that an export of a project holds its quests,
// with their tasks, in their order, and their folders, and not those in the
// trash; that, imported into an empty instance, which keeps the IDs, it
// exports as the same quests and folders, byte for byte, and, imported into
// its own, which does not, as the same but for the IDs, each reference of a
// description among them, and so does a duplicate of the project; and that an
// archive whose quests pass a project's limit is refused by the name of their
// section, and writes nothing.
//
// Verifies: FR-QUEST-01/AC4, FR-QUEST-01/AC5, FR-DATA-01/AC1, FR-PROJ-01/AC1
func TestQuestsInAnArchive(t *testing.T) {
	t.Parallel()
	s, d, owner, ws := inviteServer(t, "open", nil)
	openMaintenance(t, s, d)
	startWorkers(t, s, d)
	h := s.main
	p := createProject(t, h, owner, ws, "Harbour").ID
	act, scene, empty := newFolderID(), newFolderID(), newFolderID()
	gold, cast, elara := ids.Encode(ids.Variable, ids.New()), newComponentTypeID(), newComponentID()
	debt, light, gone := newQuestID(), newQuestID(), newQuestID()
	lost := newQuestTaskID()
	task := func(id, of, name, order string, optional bool) wireCommand {
		return questCommand("quest_task.create", map[string]any{"id": id, "quest_id": of, "name": name, "order": order,
			"optional": optional})
	}
	folder := func(id, name, parent string) wireCommand {
		return questCommand("folder.create", map[string]any{"id": id, "kind": "quest", "name": name, "parent_id": parent})
	}
	sendBatch(t, h, owner, p, folder(act, "Act I", ""), folder(scene, "The quay", act), folder(empty, "Act II", ""),
		questCommand("variable.create", map[string]any{"id": gold, "key": "gold", "type": "int", "scope": "global"}),
		questCommand("component_type.create", map[string]any{"id": cast, "name": "Cast"}),
		questCommand("component.create", map[string]any{"id": elara, "component_type_id": cast, "name": "Elara"}),
		questCommand("quest.create", map[string]any{"id": debt, "name": "The ferryman's debt", "key": "debt",
			"folder_id": scene, "order": "7", "description": richText(mentionInline(elara), textInline(" wants "),
				valueInline(gold), textInline(" gold."))}),
		questCommand("quest.create", map[string]any{"id": light, "name": "Keep the light", "completes_itself": false,
			"order": "3"}),
		questCommand("quest.create", map[string]any{"id": gone, "name": "Cut"}),
		// Their orders are not those of their IDs.
		task(newQuestTaskID(), debt, "Pay him", "9", false), task(newQuestTaskID(), debt, "Find the oar", "2", false),
		task(newQuestTaskID(), debt, "Ask the pilot", "5", true), task(lost, debt, "Steal a boat", "4", false),
		task(newQuestTaskID(), gone, "Cut with its quest", "4", false))
	sendBatch(t, h, owner, p, questCommand("quest_task.delete", map[string]any{"id": lost}),
		questCommand("quest.delete", map[string]any{"id": gone}))
	outline := []string{"Keep the light (keep_the_light) in -, false:",
		"The ferryman's debt (debt) in The quay, true: Find the oar (find_the_oar) false; " +
			"Ask the pilot (ask_the_pilot) true; Pay him (pay_him) false;"}
	if got := questOutline(t, h, owner, p); !slices.Equal(got, outline) {
		t.Fatalf("the project's quests are %q, want %q", got, outline)
	}

	files := exportOf(t, s, owner, p)
	m := validateArchive(t, files)
	if !slices.ContainsFunc(m.Sections, func(sec authoring.ManifestSection) bool {
		return sec.Name == "quests" && sec.Path == questsFile && sec.Items == 2
	}) {
		t.Errorf("the manifest lists the sections %+v, want the 2 quests", m.Sections)
	}
	for _, id := range []string{gone, lost} {
		if strings.Contains(string(files[questsFile]), id) {
			t.Errorf("the archive holds %s, which is in the trash: %s", id, files[questsFile])
		}
	}

	// An empty instance keeps the IDs.
	s2, d2, owner2, ws2 := inviteServer(t, "open", nil)
	openMaintenance(t, s2, d2)
	startWorkers(t, s2, d2)
	moved := mustImport(t, s2, owner2, ws2, zipOf(t, files), "")
	if moved.Report.Policy != authoring.PolicyPreserve || moved.ProjectID != p || moved.Report.Quests != 2 {
		t.Fatalf("the import into an empty instance reports %+v", moved.Report)
	}
	there := exportOf(t, s2, owner2, p)
	for _, name := range []string{questsFile, foldersFile} {
		if !sameJSON(t, files[name], there[name]) {
			t.Errorf("the empty instance holds %s as %s, want %s", name, there[name], files[name])
		}
	}
	if got := questOutline(t, s2.main, owner2, p); !slices.Equal(got, outline) {
		t.Errorf("the empty instance lists the quests %q, want %q", got, outline)
	}

	// The project's own instance gives the quests IDs of their own, and so
	// does a duplicate.
	again := mustImport(t, s, owner, ws, zipOf(t, files), "")
	copied := projectFrom(t, duplicate(t, h, owner, p, "Its copy"), http.StatusCreated)
	for what, id := range map[string]string{"the project imported again": again.ProjectID, "the copy": copied.ID} {
		after := exportOf(t, s, owner, id)
		for _, name := range []string{questsFile, foldersFile} {
			if a, b := semantics(t, files[name]), semantics(t, after[name]); !slices.Equal(a, b) {
				t.Errorf("%s holds %s as %v, want %v", what, name, b, a)
			}
		}
		if shared := sharedIDs(files, after); len(shared) > 0 {
			t.Errorf("%s shares IDs with the project: %v", what, shared)
		}
		if problems := sameReferences(t, files, after); len(problems) > 0 {
			t.Errorf("%s does not refer to what the project does: %v", what, problems)
		}
		if got := questOutline(t, h, owner, id); !slices.Equal(got, outline) {
			t.Errorf("%s lists the quests %q, want %q", what, got, outline)
		}
		if drift := indexDrift(t, d.Admin(t), id); len(drift) > 0 {
			t.Errorf("the index of what %s names is not what its content names: %q", what, drift)
		}
		if drift := searchDrift(t, d.Admin(t), id); len(drift) > 0 {
			t.Errorf("the documents of search of %s are not what its content holds: %q", what, drift)
		}
	}

	// One quest more than a project may have, and one task more than a quest.
	projects := projectCount(t, s, owner, ws)
	made := func(n int, tasks func(i int) int) []authoring.Quest {
		out := make([]authoring.Quest, n)
		orders := orderkey.Spread(max(n, quest.MaxTasks+1))
		for i := range out {
			out[i] = authoring.Quest{ID: newQuestID(), Order: orders[i], Key: fmt.Sprintf("quest_%d", i), Name: "Quest",
				Description: authoring.Text(paragraph("Go.")), Tasks: make([]authoring.QuestTask, tasks(i))}
			for j := range out[i].Tasks {
				out[i].Tasks[j] = authoring.QuestTask{ID: newQuestTaskID(), Order: orders[j], Key: fmt.Sprintf("task_%d", j),
					Name: "Task"}
			}
		}
		slices.SortFunc(out, func(a, b authoring.Quest) int { return strings.Compare(a.ID, b.ID) })
		return out
	}
	for what, quests := range map[string][]authoring.Quest{
		"one quest more than a project may have": made(quest.MaxQuests+1, func(int) int { return 0 }),
		"one task more than a quest may have":    made(1, func(int) int { return quest.MaxTasks + 1 }),
	} {
		data, err := json.Marshal(authoring.Items[authoring.Quest]{Items: quests})
		if err != nil {
			t.Fatal(err)
		}
		resealSection(t, files, questsFile, data, len(quests))
		if got := failedImport(t, s, owner, ws, zipOf(t, files)); got.Code != authoring.FailContentInvalid ||
			got.Section != "quests" {
			t.Errorf("the import of %s fails as %+v, want content_invalid of the section quests", what, got)
		}
	}
	if n := projectCount(t, s, owner, ws); n != projects {
		t.Errorf("the refused imports left %d projects, want %d", n, projects)
	}
}

// TestQuestsLeftOutOfAnArchive checks that the archive of a project without a
// quest and without a folder of quests does not list the section of the
// quests, so that a server of before the quests, which refuses a section that
// it does not know by its name (TestImportSyntheticSection), imports it; that
// this server imports it as a project without quests; and that the archive of
// a project with a folder of quests alone, whose kind such a server does not
// know, lists the section.
//
// Verifies: FR-DATA-01/AC12
func TestQuestsLeftOutOfAnArchive(t *testing.T) {
	t.Parallel()
	s, d, owner, ws := inviteServer(t, "open", nil)
	openMaintenance(t, s, d)
	startWorkers(t, s, d)
	p := createProject(t, s.main, owner, ws, "Harbour").ID
	lists := func(files map[string][]byte) bool {
		m := validateArchive(t, files)
		listed := slices.ContainsFunc(m.Sections, func(sec authoring.ManifestSection) bool { return sec.Name == "quests" })
		if _, held := files[questsFile]; held != listed {
			t.Errorf("the archive holds %s: %t, and its manifest lists the section: %t", questsFile, held, listed)
		}
		return listed
	}
	files := exportOf(t, s, owner, p)
	if lists(files) || strings.Contains(string(files[authoring.ManifestPath]), "quest") {
		t.Errorf("the archive of a project without quests names them: %s", files[authoring.ManifestPath])
	}
	got := mustImport(t, s, owner, ws, zipOf(t, files), "")
	if outline := questOutline(t, s.main, owner, got.ProjectID); got.Report.Quests != 0 || len(outline) != 0 {
		t.Errorf("the import of an archive without quests reports %d, and lists %v", got.Report.Quests, outline)
	}
	folder := newFolderID()
	sendBatch(t, s.main, owner, p, questCommand("folder.create", map[string]any{"id": folder, "kind": "quest",
		"name": "Act I"}))
	if files = exportOf(t, s, owner, p); !lists(files) {
		t.Errorf("the archive of a project with a folder of quests does not list them: %s",
			files[authoring.ManifestPath])
	}
	sendBatch(t, s.main, owner, p, questCommand("folder.delete", map[string]any{"id": folder}))
	if lists(exportOf(t, s, owner, p)) {
		t.Error("the archive of a project whose folder of quests is in the trash lists the quests")
	}
}
