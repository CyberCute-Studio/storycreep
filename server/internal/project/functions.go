package project

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/expr"
	"github.com/CyberCute-Studio/storycreep/server/internal/ident"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

// The types of command of the host functions that a project declares (PRD
// FR-EXPR-05). A function is named by its name, which no other of the
// project's has, rather than by an ID, as the game registers it by its name
// alone, so that a change of its name is a change of what the project asks
// the game for: the expressions that call it by the name that it had no
// longer compile, which the validation reports, and none is rewritten.
const (
	// AddFunction declares a function, and DeleteFunction no longer declares
	// it. Each undoes the other.
	AddFunction    commands.Type = "project.add_function"
	DeleteFunction commands.Type = "project.delete_function"
	// ChangeFunction replaces a function's declaration, its name too.
	// Changing it back undoes it.
	ChangeFunction commands.Type = "project.change_function"
)

const (
	// MaxFunctions is the most host functions that a project declares.
	MaxFunctions = 200
	// MaxFunctionDescription is the most characters of a function's
	// description.
	MaxFunctionDescription = 500
)

// HostFunction is a host function that a project declares (FR-EXPR-05), as the
// API shows it, as the commands take it, and as the project's settings hold
// it.
type HostFunction struct {
	Name        string                  `json:"name" doc:"The function's name, by which expressions call it and the game registers it: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as has_item, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, that no other function of the project has, which is answered with 409 key_taken. The name of a built-in function (PRD §5.8.4), or node, is answered with 422 validation_failed."`
	Parameters  []HostFunctionParameter `json:"parameters" maxItems:"8" nullable:"false" doc:"The function's parameters, at most 8, in order, each of which every call gives a value"`
	Returns     string                  `json:"returns" enum:"bool,int,float,string" doc:"The type of what the function gives"`
	Pure        bool                    `json:"pure" doc:"Whether the function has no effect, and gives the same value for the same arguments until something in the game or the story changes, so that a condition may call it, and a script wherever it reads a value, but not as a statement. One that is not pure is called in scripts alone, as a value or as a statement, which drops what it gives."`
	Description string                  `json:"description,omitempty" maxLength:"500" doc:"What the function does, of at most 500 characters, without white space around it, and without control characters but line feeds and tabs. Without it, the function has no description."`
}

// HostFunctionParameter is a parameter of a host function.
type HostFunctionParameter struct {
	Name string `json:"name" doc:"The parameter's name, for readers alone: an identifier, as a function's name is, or the command is answered with 422 key_invalid, that no other parameter of the function has"`
	Type string `json:"type" enum:"bool,int,float,string" doc:"The type of the value that a call gives the parameter, an int widened for a float"`
}

// FunctionPayload is AddFunction's payload.
type FunctionPayload struct {
	Function HostFunction `json:"function" doc:"The function, which the project declares from then on: at most 200, or the command is answered with 422 validation_failed. Expressions may call it by its name, and those that called it before compile."`
}

// changeFunctionPayload is ChangeFunction's payload. Its schema bounds no
// name, as deleteFunctionPayload's does not, since a command's inverse, which
// names the function by the name that the command gives it, is held to it
// before the command applies and refuses a name that is too long.
type changeFunctionPayload struct {
	Name     string       `json:"name" doc:"The name of the function that changes, as the project declares it"`
	Function HostFunction `json:"function" doc:"The function as it is from then on, its name included. The expressions that call it are checked against it: one that calls it by a name that it no longer has, or otherwise than it now takes, does not compile, which the validation reports, and no expression is rewritten."`
}

// deleteFunctionPayload is DeleteFunction's payload.
type deleteFunctionPayload struct {
	Name string `json:"name" doc:"The name of the function that the project declares no more, though expressions call it: they do not compile then, which the validation reports"`
}

// registerFunctions registers in r the commands of the project's host
// functions, which need the role that its variables and its components do
// (§5.6), as they are declared for the expressions that its writers write,
// rather than that of its settings, which hold them.
func registerFunctions(r *commands.Registry) {
	op, sc := authz.ManageVariablesAndComponents, scope.ProjectWrite
	commands.Register(r, commands.Spec[FunctionPayload]{
		Type: AddFunction, Capability: op, Scope: sc, Touches: touches,
		Check:    func(p FunctionPayload) input.FieldErrors { return checkFunction(p.Function) },
		CheckNew: func(p FunctionPayload) input.FieldErrors { return checkNewFunction(p.Function, "") },
		Inverse: func(_ context.Context, _ *commands.Tx, p FunctionPayload) ([]commands.Step, error) {
			return []commands.Step{{Type: DeleteFunction, Payload: deleteFunctionPayload{Name: p.Function.Name}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p FunctionPayload) error {
			return applyFunctions(ctx, tx, func(fs []HostFunction) ([]HostFunction, error) {
				if len(fs) >= MaxFunctions {
					return nil, commands.Refuse("function", fmt.Sprintf("is one function more than the %d that a project "+
						"may declare", MaxFunctions), nil)
				}
				return withFunction(fs, p.Function)
			})
		},
	})

	commands.Register(r, commands.Spec[changeFunctionPayload]{
		Type: ChangeFunction, Capability: op, Scope: sc, Touches: touches,
		Check: func(p changeFunctionPayload) input.FieldErrors { return checkFunction(p.Function) },
		// The inverse writes back the stored function, whose description the
		// text rules may refuse, or whose name a later version of the language
		// may have a built-in of (commands.Spec.CheckNew), which the function
		// keeps as its other fields change.
		CheckNew: func(p changeFunctionPayload) input.FieldErrors { return checkNewFunction(p.Function, p.Name) },
		Inverse: func(ctx context.Context, tx *commands.Tx, p changeFunctionPayload) ([]commands.Step, error) {
			f, err := declared(ctx, tx, p.Name)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: ChangeFunction, Payload: changeFunctionPayload{Name: p.Function.Name,
				Function: f}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p changeFunctionPayload) error {
			return applyFunctions(ctx, tx, func(fs []HostFunction) ([]HostFunction, error) {
				i, err := functionAt(fs, p.Name)
				if err != nil {
					return nil, err
				}
				return withFunction(slices.Delete(fs, i, i+1), p.Function)
			})
		},
	})

	commands.Register(r, commands.Spec[deleteFunctionPayload]{
		Type: DeleteFunction, Capability: op, Scope: sc, Touches: touches,
		Inverse: func(ctx context.Context, tx *commands.Tx, p deleteFunctionPayload) ([]commands.Step, error) {
			f, err := declared(ctx, tx, p.Name)
			if err != nil {
				return nil, err
			}
			return []commands.Step{{Type: AddFunction, Payload: FunctionPayload{Function: f}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p deleteFunctionPayload) error {
			return applyFunctions(ctx, tx, func(fs []HostFunction) ([]HostFunction, error) {
				i, err := functionAt(fs, p.Name)
				if err != nil {
					return nil, err
				}
				return slices.Delete(fs, i, i+1), nil
			})
		},
	})
}

// checkFunction returns what is wrong with the function f that its schema
// cannot say, but for its names' spelling, which is refused as a variable's
// key is (withFunction): the name of a built-in that no project ever declared
// a function by (expr.MayBeDeclared), and two parameters of one name. Those
// without a name yet have none in common: each is refused as a name that is
// none, the first of them first.
func checkFunction(f HostFunction) input.FieldErrors {
	var errs input.FieldErrors
	if !expr.MayBeDeclared(f.Name) {
		errs = append(errs, builtinName)
	}
	named := map[string]bool{}
	for i, p := range f.Parameters {
		if p.Name != "" && named[p.Name] {
			errs = append(errs, input.FieldError{Field: fmt.Sprintf("function.parameters[%d].name", i),
				Message: "is the name of another parameter of the function"})
		}
		named[p.Name] = true
	}
	return errs
}

// builtinName is the problem of a function whose name is a built-in's.
var builtinName = input.FieldError{Field: "function.name",
	Message: "is the name of a built-in function of the expression language"}

// checkNewFunction returns what else is wrong with a function f that a
// command declares, instead of the one of the name was, or of none, of what a
// stored one may break: its name, unless it is was, which no later built-in of
// the language has either, as one that a project declared before the language
// had it may, and its description's characters.
func checkNewFunction(f HostFunction, was string) input.FieldErrors {
	errs := field("function.description", input.CheckTrimmedText(f.Description, MaxFunctionDescription))
	if f.Name != was && expr.MayBeDeclared(f.Name) && expr.IsBuiltin(f.Name) {
		errs = append(errs, builtinName)
	}
	return errs
}

// applyFunctions changes the functions that the batch's project declares to
// what change returns of them, sorted by their names, or refuses the batch
// with its error. change may change the list that it is given.
func applyFunctions(ctx context.Context, tx *commands.Tx, change func(fs []HostFunction) ([]HostFunction, error)) error {
	cur, err := read(ctx, tx)
	if err != nil {
		return err
	}
	set := decodeSettings(cur.Settings)
	if set.Functions, err = change(set.Functions); err != nil {
		return err
	}
	return writeSettings(ctx, tx, set)
}

// withFunction returns fs, sorted by name, with the function f, whose names
// it refuses if they are no identifiers, or f's own if another of fs has it.
func withFunction(fs []HostFunction, f HostFunction) ([]HostFunction, error) {
	var invalid *ident.Error
	if errors.As(ident.Check(f.Name), &invalid) {
		return nil, commands.Refuse("function.name", invalid.Problem(), invalid)
	}
	for i, p := range f.Parameters {
		if errors.As(ident.Check(p.Name), &invalid) {
			return nil, commands.Refuse(fmt.Sprintf("function.parameters[%d].name", i), invalid.Problem(), invalid)
		}
	}
	i, taken := slices.BinarySearchFunc(fs, f.Name, compareFunction)
	if taken {
		return nil, commands.Refuse("function.name", "is the name of another function of the project", ident.ErrTaken)
	}
	if f.Parameters == nil {
		f.Parameters = []HostFunctionParameter{}
	}
	return slices.Insert(fs, i, f), nil
}

// compareFunction orders functions by their names' bytes.
func compareFunction(f HostFunction, name string) int { return strings.Compare(f.Name, name) }

// functionAt returns the place in fs of the function of the name, or the
// refusal of a command that names it, if none has it.
func functionAt(fs []HostFunction, name string) (int, error) {
	i, ok := slices.BinarySearchFunc(fs, name, compareFunction)
	if !ok {
		return 0, commands.Refuse("name", "is not the name of a function of the project", nil)
	}
	return i, nil
}

// declared returns the function of the name that the batch's project
// declares, or the refusal of a command that names it, if it declares none.
func declared(ctx context.Context, tx *commands.Tx, name string) (HostFunction, error) {
	cur, err := read(ctx, tx)
	if err != nil {
		return HostFunction{}, err
	}
	fs := decodeSettings(cur.Settings).Functions
	i, err := functionAt(fs, name)
	if err != nil {
		return HostFunction{}, err
	}
	return fs[i], nil
}

// writeSettings changes the settings of the batch's project to set, and
// reports its change, if it is one.
func writeSettings(ctx context.Context, tx *commands.Tx, set settings) error {
	doc, err := json.Marshal(set)
	if err != nil {
		return fmt.Errorf("project: encode the settings: %w", err)
	}
	return changed(tx)(queries.New(tx).UpdateProjectSettings(ctx, queries.UpdateProjectSettingsParams{
		Settings: doc, UpdatedBy: nullUUID(tx.Actor().UserID), WorkspaceID: nullUUID(tx.WorkspaceID()),
		ID: nullUUID(tx.ProjectID())}))
}

// FunctionsOf returns the host functions that a project's settings, doc, as
// the database holds them, declare, sorted by name, none for none.
func FunctionsOf(doc []byte) []HostFunction {
	return decodeSettings(doc).Functions
}

// SameFunctions reports whether a and b, each sorted by name, declare the same
// host functions.
func SameFunctions(a, b []HostFunction) bool {
	return slices.EqualFunc(a, b, func(f, g HostFunction) bool {
		return f.Name == g.Name && f.Returns == g.Returns && f.Pure == g.Pure && f.Description == g.Description &&
			slices.Equal(f.Parameters, g.Parameters)
	})
}

// ExprFunctionsOf returns the host functions that a project's settings, doc,
// as the database holds them, declare, as its expressions call them.
func ExprFunctionsOf(doc []byte) []expr.Function {
	var out []expr.Function
	for _, f := range FunctionsOf(doc) {
		g := expr.Function{Name: f.Name, Returns: f.Returns, Pure: f.Pure}
		for _, p := range f.Parameters {
			g.Parameters = append(g.Parameters, expr.Parameter{Name: p.Name, Type: p.Type})
		}
		out = append(out, g)
	}
	return out
}
