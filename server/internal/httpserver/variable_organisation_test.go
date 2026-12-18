package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/dependency"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/variable"
)

// usageCountsPath returns the path of the usage counts of the project's
// variables, with the query's ? that allPages adds its parameters to.
func usageCountsPath(project string) string { return variablesPath(project) + "/usage-counts?" }

// usageCounts returns every variable's count of the project (allPages), by
// the variables' IDs, and fails the test unless they are in the order of
// their IDs.
func usageCounts(t *testing.T, w *usageWorld, limit int) map[string]dependency.UsageCount {
	t.Helper()
	list := allPages[dependency.UsageCount](t, w.s.main, w.owner, usageCountsPath(w.project), limit)
	if !slices.IsSortedFunc(list, func(a, b dependency.UsageCount) int {
		x, y := uuidOf(t, a.VariableID), uuidOf(t, b.VariableID)
		return bytes.Compare(x[:], y[:])
	}) {
		t.Errorf("the counts of %d a page are not in the order of the variables' IDs: %v", limit, list)
	}
	out := make(map[string]dependency.UsageCount, len(list))
	for _, c := range list {
		if _, ok := out[c.VariableID]; ok {
			t.Errorf("the counts of %d a page list %s twice", limit, c.VariableID)
		}
		out[c.VariableID] = c
	}
	return out
}

// TestVariableUsageCounts checks the usage counts of a project's variables,
// by which the variables' list sorts them (PRD FR-VAR-05): every variable
// that is not in the trash is counted, one that nothing uses with none of
// either, each with as many reads and writes as its usage lists hold, a
// script that updates it, as gold -= 2 does, among both, a text that shows
// it among its reads, a component's description among them too, and a
// script that does not compile among neither; a site that goes to the trash
// is no longer counted, nor is a variable that does; and the counts are the
// same page by page, whatever the size of a page.
func TestVariableUsageCounts(t *testing.T) {
	t.Parallel()
	w := newUsageWorld(t)
	h, o, p := w.s.main, w.owner, w.project
	unused, seen := newVariableID(), newVariableID()
	res := call(h, http.MethodPost, commandsPath(p), commandBatch(t,
		variableCommand("variable.create", map[string]any{"id": unused, "key": "unused", "type": "int",
			"scope": "global"}),
		variableCommand("variable.create", map[string]any{"id": seen, "key": "seen", "type": "bool",
			"scope": "board", "board_id": w.harbour}),
		wireCommand{Type: "node.create", Payload: map[string]any{"id": newNodeID(), "board_id": w.harbour,
			"type": "element", "title": "Notice", "position": map[string]int{"x": 0, "y": 0},
			"text": richText(textInline("Seen: "), valueInline(seen))}},
	), o.header(true))
	if res.status != http.StatusOK {
		t.Fatalf("add the variables: %d %s", res.status, res.body)
	}
	type count struct{ reads, writes int64 }
	want := map[string]count{w.metElara: {2, 1}, w.gold: {3, 2}, unused: {0, 0}, seen: {1, 0}}
	check := func(what string, want map[string]count) {
		t.Helper()
		var whole map[string]dependency.UsageCount
		for _, limit := range []int{1, 2, 200} {
			got := usageCounts(t, w, limit)
			if whole == nil {
				whole = got
			} else if !sameCounts(got, whole) {
				t.Errorf("%s: the counts of %d a page are %v, want those of one page, %v", what, limit, got, whole)
			}
		}
		if len(whole) != len(want) {
			t.Errorf("%s: %d variables are counted, want %d: %v", what, len(whole), len(want), whole)
		}
		for id, c := range want {
			got, ok := whole[id]
			if !ok || got.Reads != c.reads || got.Writes != c.writes {
				t.Errorf("%s: %s is counted as %+v, want %d reads and %d writes", what, id, got, c.reads, c.writes)
				continue
			}
			// The counts are what the variable's usage lists hold.
			reads := usages(t, h, o, variableUsagesPath(p, id, "read"), 50)
			writes := usages(t, h, o, variableUsagesPath(p, id, "write"), 50)
			if int64(len(reads)) != got.Reads || int64(len(writes)) != got.Writes {
				t.Errorf("%s: %s is counted as %+v, but its usage lists hold %d reads and %d writes", what, id, got,
					len(reads), len(writes))
			}
		}
	}
	check("the world", want)

	// Tower goes to the trash, with its scripts, which read and write
	// met_elara and gold; and unused goes to the trash too.
	res = call(h, http.MethodPost, commandsPath(p), commandBatch(t,
		wireCommand{Type: "node.delete", Payload: map[string]any{"id": w.tower}},
		variableCommand("variable.delete", map[string]any{"id": unused}),
	), o.header(true))
	if res.status != http.StatusOK {
		t.Fatalf("delete the tower and unused: %d %s", res.status, res.body)
	}
	check("once the tower and unused are in the trash", map[string]count{w.metElara: {2, 0}, w.gold: {2, 1},
		seen: {1, 0}})

	for _, tt := range []struct {
		name, path string
		status     int
		code       api.Code
	}{
		{"a project that the workspace lacks", usageCountsPath(ids.Encode(ids.Project, ids.New())), http.StatusNotFound,
			api.CodeNotFound},
		{"a cursor of another form", usageCountsPath(p) + "cursor=" + mustCursor(t, usageKey{
			Board: ids.New().String(), Node: ids.New().String(), Site: ids.New().String(),
			SiteType: dependency.SiteNodeText, Attribute: ids.UUID{}.String()}), http.StatusBadRequest,
			api.CodeInvalidCursor},
	} {
		t.Run(tt.name, func(t *testing.T) {
			wantCode(t, tt.name, call(h, http.MethodGet, tt.path, nil, o.header(false)), tt.status, tt.code)
		})
	}
}

// sameCounts reports whether a and b hold the same counts of the same variables.
func sameCounts(a, b map[string]dependency.UsageCount) bool {
	if len(a) != len(b) {
		return false
	}
	for id, c := range a {
		if d, ok := b[id]; !ok || c.Reads != d.Reads || c.Writes != d.Writes {
			return false
		}
	}
	return true
}

// TestMoveVariablesBetweenFolders checks that moving variables between
// folders, as the variables' list moves those that the user ticked, in one
// batch, with their descriptions changed in it too, changes their folders
// alone: each keeps its key and its ID, so that every expression and every
// text that names it names it still, as it did, with the same source, and
// its usages are what they were; the batch is one operation, whose undo puts
// each back in the folder and the place that it had, with its description.
//
// Verifies: FR-VAR-05/AC1
func TestMoveVariablesBetweenFolders(t *testing.T) {
	t.Parallel()
	w := newUsageWorld(t)
	h, o, p := w.s.main, w.owner, w.project
	quests, coins := newFolderID(), newFolderID()
	res := call(h, http.MethodPost, commandsPath(p), commandBatch(t,
		wireCommand{Type: "folder.create", Payload: map[string]any{"id": quests, "kind": "variable",
			"name": "Quests"}},
		wireCommand{Type: "folder.create", Payload: map[string]any{"id": coins, "kind": "variable",
			"name": "Coins"}},
		variableCommand("variable.move", map[string]any{"id": w.metElara, "folder_id": quests}),
	), o.header(true))
	if res.status != http.StatusOK {
		t.Fatalf("make the folders: %d %s", res.status, res.body)
	}
	get := func(id string) variable.Variable {
		t.Helper()
		res := call(h, http.MethodGet, variablePath(p, id), nil, o.header(false))
		var v variable.Variable
		if res.status != http.StatusOK || json.Unmarshal(res.body, &v) != nil {
			t.Fatalf("GET %s: %d %s", id, res.status, res.body)
		}
		return v
	}
	// What names the variables: the sources of the expressions, and each
	// variable's usages.
	sources := func() map[string]string {
		t.Helper()
		rows, err := w.admin.Query(context.Background(), `SELECT id::text, source FROM expression
			WHERE project_id = $1`, uuidOf(t, p))
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string]string{}
		for rows.Next() {
			var id, source string
			if err := rows.Scan(&id, &source); err != nil {
				t.Fatal(err)
			}
			out[id] = source
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		return out
	}
	used := func(id string) []string {
		t.Helper()
		return append(sites(usages(t, h, o, variableUsagesPath(p, id, "read"), 50)),
			sites(usages(t, h, o, variableUsagesPath(p, id, "write"), 50))...)
	}
	before := map[string]variable.Variable{w.metElara: get(w.metElara), w.gold: get(w.gold)}
	sourcesBefore := sources()
	usedBefore := map[string][]string{w.metElara: used(w.metElara), w.gold: used(w.gold)}

	res = call(h, http.MethodPost, commandsPath(p), commandBatch(t,
		wireCommand{Type: "variable.describe", Payload: map[string]any{"id": w.metElara,
			"description": "Whether the keeper has met Elara"},
			ExpectedRev: map[string]int64{w.metElara: before[w.metElara].Rev}},
		wireCommand{Type: "variable.move", Payload: map[string]any{"id": w.metElara, "folder_id": coins},
			ExpectedRev: map[string]int64{w.metElara: before[w.metElara].Rev}},
		wireCommand{Type: "variable.move", Payload: map[string]any{"id": w.gold, "folder_id": coins},
			ExpectedRev: map[string]int64{w.gold: before[w.gold].Rev}},
	), o.header(true))
	moved := resultFrom(t, res)
	for id, was := range before {
		v := get(id)
		if v.ID != was.ID || v.Key != was.Key || v.FolderID != coins {
			t.Errorf("%s moved to Coins is %+v, want its ID %s and its key %q in %s", was.Key, v, was.ID, was.Key,
				coins)
		}
		if got := used(id); !slices.Equal(got, usedBefore[id]) {
			t.Errorf("%s's usages once it moved are %v, want those of before, %v", was.Key, got, usedBefore[id])
		}
	}
	if got := sources(); !equalSources(got, sourcesBefore) {
		t.Errorf("the expressions' sources once the variables moved are %v, want those of before, %v", got,
			sourcesBefore)
	}
	wantDrift(t, w.admin, p)

	// The batch is one operation, whose undo puts both back as they were.
	undo := make([]wireCommand, len(moved.Undo))
	for i, c := range moved.Undo {
		undo[i] = wireCommand{Type: c.Type, Payload: c.Payload, ExpectedRev: c.ExpectedRev}
	}
	undone := resultFrom(t, call(h, http.MethodPost, commandsPath(p), commandBatch(t, undo...), o.header(true)))
	if undone.Seq != moved.Seq+1 {
		t.Errorf("the undo is at seq %d, want %d, after the batch's %d", undone.Seq, moved.Seq+1, moved.Seq)
	}
	for id, was := range before {
		v := get(id)
		if v.ID != was.ID || v.Key != was.Key || v.FolderID != was.FolderID || v.Order != was.Order ||
			v.Description != was.Description {
			t.Errorf("%s once the move is undone is %+v, want it as it was, %+v", was.Key, v, was)
		}
	}
}

// equalSources reports whether a and b hold the same source of each
// expression.
func equalSources(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for id, s := range a {
		if t, ok := b[id]; !ok || s != t {
			return false
		}
	}
	return true
}
