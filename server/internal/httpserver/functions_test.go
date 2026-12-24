package httpserver

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
)

// hasItem and giveItem are host functions that a test's project declares.
var (
	hasItem = project.HostFunction{Name: "has_item", Parameters: []project.HostFunctionParameter{
		{Name: "item", Type: "string"}}, Returns: "bool", Pure: true, Description: "Whether the player carries it."}
	giveItem = project.HostFunction{Name: "give_item", Parameters: []project.HostFunctionParameter{
		{Name: "item", Type: "string"}, {Name: "count", Type: "int"}}, Returns: "int"}
)

// declaring returns the ID of a new project that declares hasItem, by its
// owner.
func (f *rolesFixture) declaring(t *testing.T) string {
	t.Helper()
	p := f.project(t, "")
	sendBatch(t, f.s.main, f.as["owner"], p, wireCommand{Type: "project.add_function",
		Payload: map[string]any{"function": hasItem}})
	return p
}

// functionsOf returns the host functions that the project of the ID declares,
// as the API shows them to si.
func functionsOf(t *testing.T, s *server, si signedIn, id string) []project.HostFunction {
	t.Helper()
	var body struct {
		Functions []project.HostFunction `json:"functions"`
	}
	res := call(s.main, http.MethodGet, projectPath(id), nil, si.header(false))
	if res.status != http.StatusOK || json.Unmarshal(res.body, &body) != nil {
		t.Fatalf("read the project: %d %s", res.status, res.body)
	}
	return body.Functions
}

// TestHostFunctions checks how the API shows the host functions that a project
// declares, in the project's own answer, sorted by name, and with none no
// field of them; and how it answers a command that would declare one that no
// project may, by the code that says why, at the location of the payload's
// field: a name that another function has with 409 key_taken, one that is no
// identifier with 422 key_invalid, and a built-in's with 422
// validation_failed. A command that expects a revision of the project which it
// no longer has is answered with 409 revision_conflict and the project's
// state, its functions among it. The lists of a workspace's projects and of
// its trash show a project without them.
func TestHostFunctions(t *testing.T) {
	t.Parallel()
	s, _, owner, ws := inviteServer(t, "open", nil)
	p := createProject(t, s.main, owner, ws, "Harbour")
	functions := func() []project.HostFunction {
		t.Helper()
		return functionsOf(t, s, owner, p.ID)
	}
	same := func(got []project.HostFunction, want ...project.HostFunction) bool {
		return project.SameFunctions(got, want)
	}
	if got := functions(); got != nil {
		t.Errorf("a new project declares %+v, want none", got)
	}
	add := func(f project.HostFunction) wireCommand {
		return wireCommand{Type: "project.add_function", Payload: map[string]any{"function": f}}
	}
	sendBatch(t, s.main, owner, p.ID, add(hasItem), add(giveItem))
	if got := functions(); !same(got, giveItem, hasItem) {
		t.Errorf("the project declares %+v, want give_item and has_item", got)
	}

	named := func(name string) project.HostFunction {
		f := giveItem
		f.Name = name
		return f
	}
	param := giveItem
	param.Parameters = []project.HostFunctionParameter{{Name: "if", Type: "int"}}
	for _, c := range []struct {
		cmd    wireCommand
		status int
		code   api.Code
		at     string
	}{
		{add(hasItem), http.StatusConflict, api.CodeKeyTaken, "function.name"},
		{add(named("9lives")), http.StatusUnprocessableEntity, api.CodeKeyInvalid, "function.name"},
		{add(named("a_name_of_more_than_the_sixty_four_characters_that_an_identifier_has")),
			http.StatusUnprocessableEntity, api.CodeKeyInvalid, "function.name"},
		{add(param), http.StatusUnprocessableEntity, api.CodeKeyInvalid, "function.parameters[0].name"},
		{add(named("visits")), http.StatusUnprocessableEntity, api.CodeValidationFailed, "function.name"},
		{wireCommand{Type: "project.change_function", Payload: map[string]any{"name": "give_item",
			"function": hasItem}}, http.StatusConflict, api.CodeKeyTaken, "function.name"},
		{wireCommand{Type: "project.delete_function", Payload: map[string]any{"name": "roll"}},
			http.StatusUnprocessableEntity, api.CodeValidationFailed, "name"},
	} {
		res := call(s.main, http.MethodPost, commandsPath(p.ID), commandBatch(t, c.cmd), owner.header(true))
		if code, locs, _ := problemsOf(t, res); res.status != c.status || code != c.code ||
			!slices.Equal(locs, []string{"body.commands[0].payload." + c.at}) {
			t.Errorf("%s %+v: %d %s, want %d %s at its %s", c.cmd.Type, c.cmd.Payload, res.status, res.body, c.status,
				c.code, c.at)
		}
	}

	// A list of projects, which shows none of the functions, leaves them out.
	inList := func(what, path string) {
		t.Helper()
		res := call(s.main, http.MethodGet, path, nil, owner.header(false))
		var page struct {
			Items []map[string]any `json:"items"`
		}
		if res.status != http.StatusOK || json.Unmarshal(res.body, &page) != nil || len(page.Items) != 1 {
			t.Fatalf("%s: %d %s, want the project", what, res.status, res.body)
		}
		if f, ok := page.Items[0]["functions"]; ok || page.Items[0]["id"] != p.ID {
			t.Errorf("%s shows the project with the functions %v, want it without them", what, f)
		}
	}
	inList("the list of the workspace's projects", projectsPath(ws))

	stale := add(named("roll"))
	stale.ExpectedRev = map[string]int64{p.ID: 1}
	res := call(s.main, http.MethodPost, commandsPath(p.ID), commandBatch(t, stale), owner.header(true))
	wantCode(t, "a function declared over a change of the project", res, http.StatusConflict, api.CodeRevisionConflict)
	states, _ := res.details(t)["states"].(map[string]any)
	state, _ := states[p.ID].(map[string]any)
	if held, _ := state["functions"].([]any); len(held) != 2 {
		t.Errorf("the conflict's state of the project is %v, want its two functions", state)
	}
	if got := functions(); !same(got, giveItem, hasItem) {
		t.Errorf("after the refusals, the project declares %+v, want give_item and has_item", got)
	}
	if res := call(s.main, http.MethodDelete, projectPath(p.ID), nil, owner.header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("delete the project: %d %s", res.status, res.body)
	}
	inList("the list of the workspace's trash", trashPath(ws))
}
