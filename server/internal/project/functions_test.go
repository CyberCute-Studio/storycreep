package project_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/ident"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
)

// batch applies one command of the type typ and the payload to the project
// id, as the owner.
func (f *fixture) batch(t *testing.T, id string, typ commands.Type, payload any) (commands.Result, error) {
	t.Helper()
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return f.pipeline.Apply(context.Background(), f.actor(), decode(t, id), []commands.Command{{ID: ids.New(),
		Type: typ, Payload: raw}})
}

// functions returns the host functions that the project id declares, as the
// API shows them.
func (f *fixture) functions(t *testing.T, id string) []project.HostFunction {
	t.Helper()
	p, err := f.svc.Get(context.Background(), f.actor(), decode(t, id))
	if err != nil {
		t.Fatal(err)
	}
	return p.Functions
}

// hostFunction returns a function of the name that takes parameters of the
// types, named a, b, and so on, and gives a value of the type returns.
func hostFunction(name, returns string, types ...string) project.HostFunction {
	f := project.HostFunction{Name: name, Parameters: []project.HostFunctionParameter{}, Returns: returns}
	for i, typ := range types {
		f.Parameters = append(f.Parameters, project.HostFunctionParameter{Name: string(rune('a' + i)), Type: typ})
	}
	return f
}

// TestFunctions checks the commands that declare a project's host functions,
// change them, and declare them no more: the project lists them, as they were
// declared, in the order of their names' bytes, whatever order they came in; a
// change replaces a declaration whole, its name too; and the undo of each
// gives back what the project declared. The rest of the project's settings
// stay as they are, and a change of those keeps its functions.
func TestFunctions(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.create(t, "Harbour").ID
	if got := f.functions(t, id); got != nil {
		t.Errorf("a new project declares %+v, want none", got)
	}
	has := hostFunction("has_item", "bool", "string", "int")
	has.Pure, has.Description = true, "Whether the player carries it.\nOf the inventory."
	roll, weather := hostFunction("Roll", "int"), hostFunction("weather", "string")
	seqs := []int64{}
	var states []string
	apply := func(typ commands.Type, payload any, want ...project.HostFunction) {
		t.Helper()
		states = append(states, f.state(t, id))
		res, err := f.batch(t, id, typ, payload)
		if err != nil {
			t.Fatalf("%s %+v: %v", typ, payload, err)
		}
		if len(res.Revisions) != 1 || res.Revisions[0].Kind != ids.Project {
			t.Errorf("%s changed %+v, want the project", typ, res.Revisions)
		}
		if got := f.functions(t, id); !reflect.DeepEqual(got, want) {
			t.Errorf("after %s, the project declares %+v, want %+v", typ, got, want)
		}
		seqs = append(seqs, res.Seq)
	}
	type fields = map[string]any
	apply(project.AddFunction, fields{"function": weather}, weather)
	apply(project.AddFunction, fields{"function": has}, has, weather)
	// Upper case before lower case, as the names are compared by their bytes,
	// and as another name than roll.
	apply(project.AddFunction, fields{"function": roll}, roll, has, weather)
	apply(project.UpdateSettings, fields{"default_locale": "en"}, roll, has, weather)
	carries := hostFunction("carries", "int", "float")
	apply(project.ChangeFunction, fields{"name": "has_item", "function": carries}, roll, carries, weather)
	carries.Description = "How many."
	apply(project.ChangeFunction, fields{"name": "carries", "function": carries}, roll, carries, weather)
	apply(project.DeleteFunction, fields{"name": "Roll"}, carries, weather)

	// A change to what the function is already changes nothing.
	if res, err := f.batch(t, id, project.ChangeFunction, fields{"name": "carries", "function": carries}); err != nil ||
		len(res.Revisions) != 0 {
		t.Errorf("a change of a function to itself changed %+v, %v", res.Revisions, err)
	}
	for i := len(seqs) - 1; i >= 0; i-- {
		if _, err := f.pipeline.Apply(context.Background(), f.actor(), decode(t, id),
			f.inverse(t, id, seqs[i])); err != nil {
			t.Fatalf("the undo of the batch %d: %v", i, err)
		}
		if got := f.state(t, id); got != states[i] {
			t.Errorf("after the undo of the batch %d, the project is %s, want %s", i, got, states[i])
		}
	}
}

// TestFunctionRefusals checks what declaring a host function, changing one,
// and declaring one no more refuse, and at which field: a name that is no
// identifier, or a reserved word, or that another function has, with their
// reasons, by which the API answers key_invalid and key_taken; a built-in's
// name, or node's; two parameters of one name; a type that the language does
// not have; more parameters, or a longer description, than a function may
// have; a function that the project does not declare; and one more than a
// project may declare. The names are compared case by case.
func TestFunctionRefusals(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.create(t, "Harbour").ID
	type fields = map[string]any
	for _, name := range []string{"has_item", "roll"} {
		if _, err := f.batch(t, id, project.AddFunction, fields{"function": hostFunction(name, "bool")}); err != nil {
			t.Fatal(err)
		}
	}
	before := f.state(t, id)
	named := func(names ...string) project.HostFunction {
		g := hostFunction("give_item", "bool")
		for _, n := range names {
			g.Parameters = append(g.Parameters, project.HostFunctionParameter{Name: n, Type: "int"})
		}
		return g
	}
	described := func(text string) project.HostFunction {
		g := hostFunction("give_item", "bool")
		g.Description = text
		return g
	}
	for _, c := range []struct {
		what   string
		f      project.HostFunction
		field  string
		reason error
	}{
		{"a name of a letter that is not ASCII", hostFunction("počasí", "bool"), "function.name", &ident.Error{}},
		{"an empty name", hostFunction("", "bool"), "function.name", &ident.Error{}},
		{"a reserved word", hostFunction("board", "bool"), "function.name", &ident.Error{}},
		{"a name past its length", hostFunction(strings.Repeat("a", 65), "bool"), "function.name", &ident.Error{}},
		{"a parameter's name that is none", named("a b"), "function.parameters[0].name", &ident.Error{}},
		{"another's name", hostFunction("roll", "bool"), "function.name", ident.ErrTaken},
		{"a built-in's name", hostFunction("visited", "bool"), "function.name", nil},
		{"the name of a reference to a node", hostFunction("node", "bool"), "function.name", nil},
		{"two parameters of one name", named("a", "b", "a"), "function.parameters[2].name", nil},
		{"two parameters without a name", named("", ""), "function.parameters[0].name", &ident.Error{}},
		{"nine parameters", named("a", "b", "c", "d", "e", "f", "g", "h", "i"), "function.parameters", nil},
		{"no such type of what it gives", hostFunction("give_item", "enum"), "function.returns", nil},
		{"no such type of a parameter", hostFunction("give_item", "bool", "any"), "function.parameters[0].type", nil},
		{"a description past its length", described(strings.Repeat("ř", 501)), "function.description", nil},
		{"a description with white space around it", described(" A."), "function.description", nil},
		{"a description with a control character", described("A\u0007."), "function.description", nil},
	} {
		for _, b := range []struct {
			typ     commands.Type
			payload fields
		}{
			{project.AddFunction, fields{"function": c.f}},
			{project.ChangeFunction, fields{"name": "has_item", "function": c.f}},
		} {
			_, err := f.batch(t, id, b.typ, b.payload)
			var refused *commands.RefusedError
			var invalid *commands.InvalidError
			var name *ident.Error
			switch {
			case errors.As(err, &refused):
				if refused.Field != c.field || errors.As(refused.Reason, &name) != errors.As(c.reason, &name) ||
					errors.Is(refused.Reason, ident.ErrTaken) != errors.Is(c.reason, ident.ErrTaken) {
					t.Errorf("%s of %s is refused at %s for %v, want at %s for %v", b.typ, c.what, refused.Field,
						refused.Reason, c.field, c.reason)
				}
			case errors.As(err, &invalid):
				if c.reason != nil || !slices.ContainsFunc(invalid.Problems, func(p commands.Problem) bool {
					return p.Field == "payload."+c.field
				}) {
					t.Errorf("%s of %s is not valid: %v, want a problem at %s for %v", b.typ, c.what, err, c.field,
						c.reason)
				}
			default:
				t.Errorf("%s of %s: %v, want it refused at %s", b.typ, c.what, err, c.field)
			}
		}
	}
	for _, c := range []struct {
		typ     commands.Type
		payload fields
	}{
		{project.ChangeFunction, fields{"name": "Roll", "function": hostFunction("dice", "int")}},
		{project.DeleteFunction, fields{"name": "Roll"}},
	} {
		_, err := f.batch(t, id, c.typ, c.payload)
		var refused *commands.RefusedError
		if !errors.As(err, &refused) || refused.Field != "name" || refused.Reason != nil {
			t.Errorf("%s of a function that the project does not declare: %v", c.typ, err)
		}
	}
	if got := f.state(t, id); got != before {
		t.Errorf("after the refusals, the project is %s, want %s", got, before)
	}

	// As many as a project may declare, and one more.
	many := make([]project.HostFunction, project.MaxFunctions)
	for i := range many {
		many[i] = hostFunction(fmt.Sprintf("f%03d", i), "int")
	}
	doc, err := json.Marshal(many)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.d.Admin(t).Exec(context.Background(), `UPDATE project SET
		settings = settings || jsonb_build_object('functions', $2::jsonb) WHERE id = $1`, decode(t, id), doc); err != nil {
		t.Fatal(err)
	}
	var refused *commands.RefusedError
	if _, err := f.batch(t, id, project.AddFunction, fields{"function": hostFunction("one_more", "int")}); !errors.As(err,
		&refused) || refused.Field != "function" {
		t.Errorf("a function more than a project may declare: %v", err)
	}
	if _, err := f.batch(t, id, project.ChangeFunction, fields{"name": "f000",
		"function": hostFunction("one_more", "int")}); err != nil {
		t.Errorf("a change of a function of a project that declares as many as it may: %v", err)
	}
}
