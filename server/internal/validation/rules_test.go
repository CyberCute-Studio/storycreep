package validation

import (
	"maps"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/dependency"
	"github.com/CyberCute-Studio/storycreep/server/internal/expr"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// emptyLabel is the label of a connection without one, as the database
// writes it.
const emptyLabel = `{"type": "doc", "content": [{"type": "paragraph"}]}`

// world builds a model for the rules' fixtures, which starts as a clean
// project: the board main, whose entry node start, an element of
// narration with text, leads to end, an ending with text, and of which the
// rules find nothing.
type world struct {
	m          *model
	main       ids.UUID
	start, end ids.UUID
}

// newWorld returns a clean world.
func newWorld() *world {
	w := &world{m: &model{project: ids.New(), components: map[ids.UUID]ids.UUID{},
		attributes: map[ids.UUID]attribute{}}}
	w.main = w.board()
	w.start = w.element(w.main)
	w.end = w.element(w.main, func(n *node) { n.ending = true })
	w.entry(w.main, w.start)
	w.connect(w.start, w.end)
	return w
}

func (w *world) board() ids.UUID {
	id := ids.New()
	w.m.boards = append(w.m.boards, board{id: id})
	return id
}

// entry makes the node n the entry node of the board b.
func (w *world) entry(b, n ids.UUID) {
	for i := range w.m.boards {
		if w.m.boards[i].id == b {
			w.m.boards[i].entry = n
		}
	}
}

// node adds a node of the type to the board b, as set changes it.
func (w *world) node(b ids.UUID, typ string, set ...func(*node)) ids.UUID {
	n := node{id: ids.New(), board: b, typ: typ}
	if typ == element {
		n.kind = "narration"
	}
	for _, s := range set {
		s(&n)
	}
	w.m.nodes = append(w.m.nodes, n)
	return n.id
}

// element adds an element of narration with text to the board b, as set
// changes it.
func (w *world) element(b ids.UUID, set ...func(*node)) ids.UUID {
	return w.node(b, element, set...)
}

// jumper adds a jumper to the board b, whose target is the node target,
// which may be zero for none.
func (w *world) jumper(b, target ids.UUID) ids.UUID {
	return w.node(b, jumper, func(n *node) { n.targetNode = target })
}

// output adds an output to the branch n.
func (w *world) output(n ids.UUID) ids.UUID {
	o := output{id: ids.New(), node: n, board: w.boardOf(n)}
	w.m.outputs = append(w.m.outputs, o)
	return o.id
}

// connect adds a connection from the node from, by its out, to the node to,
// with an empty label.
func (w *world) connect(from, to ids.UUID) ids.UUID {
	return w.connectBy(from, ids.UUID{}, to, emptyLabel)
}

// connectBy adds a connection from the node from, by the port output, to
// the node to, with the label.
func (w *world) connectBy(from, output, to ids.UUID, label string) ids.UUID {
	c := connection{id: ids.New(), board: w.boardOf(from), from: from, output: output, to: to, label: label}
	w.m.connections = append(w.m.connections, c)
	return c.id
}

// condition gives the connection c the condition n, an AST that compiles,
// or, if n is nil, one that does not.
func (w *world) condition(c ids.UUID, n expr.Node) {
	w.m.expressions = append(w.m.expressions, expression{owner: ref{ids.Connection, c}, field: fieldCondition,
		valid: n != nil, condition: n, errorCode: map[bool]string{true: "", false: "unknown_identifier"}[n != nil]})
}

// variable adds a global variable, which a site reads, or writes, as read and
// written say.
func (w *world) variable(read, written bool) ids.UUID {
	v := variable{id: ids.New(), key: "trust", read: read, written: written}
	w.m.variables = append(w.m.variables, v)
	return v.id
}

func (w *world) boardOf(n ids.UUID) ids.UUID {
	for _, x := range w.m.nodes {
		if x.id == n {
			return x.board
		}
	}
	return ids.UUID{}
}

// found returns the entities of the findings of the code in w's model.
func (w *world) found(code Code) []ref {
	var out []ref
	for _, f := range check(w.m) {
		if f.code == code {
			out = append(out, f.entity)
		}
	}
	return out
}

// ruleCase is a rule's fixtures: a change of a clean world that the rule
// finds something in, the entity that it finds it of, and one that it finds
// nothing in, however near it is.
type ruleCase struct {
	positive func(w *world) ref
	negative func(w *world)
}

// ruleCases are the fixtures of each rule, by its code.
var ruleCases = map[Code]ruleCase{
	ExprInvalid: {
		positive: func(w *world) ref {
			c := w.connect(w.start, w.end)
			w.condition(c, nil)
			return ref{ids.Connection, c}
		},
		negative: func(w *world) { w.condition(w.connect(w.start, w.end), lit(true)) },
	},
	RefDangling: {
		positive: func(w *world) ref {
			w.m.texts = append(w.m.texts, textRef{owner: ref{ids.Node, w.start},
				use: dependency.Use{Kind: dependency.Variable, Target: ids.New(), Access: dependency.Read}})
			return ref{ids.Node, w.start}
		},
		negative: func(w *world) {
			v := w.variable(false, true)
			w.m.texts = append(w.m.texts, textRef{owner: ref{ids.Node, w.start},
				use: dependency.Use{Kind: dependency.Variable, Target: v, Access: dependency.Read}})
		},
	},
	JumperBroken: {
		positive: func(w *world) ref {
			j := w.jumper(w.main, ids.New())
			w.connect(w.start, j)
			return ref{ids.Node, j}
		},
		negative: func(w *world) { w.connect(w.start, w.jumper(w.main, w.end)) },
	},
	JumperInvalid: {
		positive: func(w *world) ref {
			last := w.jumper(w.main, w.end)
			first := w.jumper(w.main, last)
			w.connect(w.start, first)
			return ref{ids.Node, first}
		},
		negative: func(w *world) {
			last := w.jumper(w.main, w.end)
			w.connect(w.start, last)
			w.connect(w.start, w.jumper(w.main, w.end))
		},
	},
	BranchNoOutputs: {
		positive: func(w *world) ref {
			b := w.node(w.main, branch)
			w.connect(w.start, b)
			return ref{ids.Node, b}
		},
		negative: func(w *world) {
			b := w.node(w.main, branch)
			w.connect(w.start, b)
			w.connectBy(b, w.output(b), w.end, emptyLabel)
		},
	},
	PortUnconnected: {
		positive: func(w *world) ref {
			b := w.node(w.main, branch)
			w.connect(w.start, b)
			w.connectBy(b, w.output(b), w.end, emptyLabel)
			return ref{ids.BranchOutput, w.output(b)}
		},
		negative: func(w *world) {
			b := w.node(w.main, branch)
			w.connect(w.start, b)
			w.connectBy(b, w.output(b), w.end, emptyLabel)
			w.connectBy(b, w.output(b), w.end, emptyLabel)
		},
	},
	VarReadNeverWritten: {
		positive: func(w *world) ref { return ref{ids.Variable, w.variable(true, false)} },
		negative: func(w *world) { w.variable(true, true) },
	},
	VarWrittenNeverRead: {
		positive: func(w *world) ref { return ref{ids.Variable, w.variable(false, true)} },
		negative: func(w *world) { w.variable(true, true) },
	},
	NodeUnreachable: {
		positive: func(w *world) ref {
			// A root of a board with an entry node.
			island := w.element(w.main, func(n *node) { n.ending = true })
			return ref{ids.Node, island}
		},
		negative: func(w *world) {
			// A node that a jumper reaches, and the roots of a board
			// without an entry node, each of which is where the flow may
			// start.
			other := w.board()
			target := w.element(other, func(n *node) { n.ending = true })
			w.connect(w.start, w.jumper(w.main, target))
			w.element(other, func(n *node) { n.ending = true })
		},
	},
	NodeEmpty: {
		positive: func(w *world) ref {
			n := w.element(w.main, func(n *node) { n.textEmpty, n.ending = true, true })
			w.connect(w.start, n)
			return ref{ids.Node, n}
		},
		negative: func(w *world) {
			n := w.element(w.main, func(n *node) { n.textEmpty = true })
			w.connect(w.start, n)
			w.connect(n, w.end)
		},
	},
	ChoiceDuplicateLabel: {
		positive: func(w *world) ref {
			x := ref{kind: ids.Variable, id: w.variable(true, true)}
			first := w.connectBy(w.start, ids.UUID{}, w.end, `{"label": "Go"}`)
			w.condition(first, cmpVar(expr.OpGt, x, 1))
			second := w.connectBy(w.start, ids.UUID{}, w.end, `{"label": "Go"}`)
			w.condition(second, cmpVar(expr.OpGt, x, 2))
			return ref{ids.Connection, second}
		},
		negative: func(w *world) {
			// The same label and exclusive conditions, different labels, and
			// an ending's connections, which are no choices.
			x := ref{kind: ids.Variable, id: w.variable(true, true)}
			first := w.connectBy(w.start, ids.UUID{}, w.end, `{"label": "Go"}`)
			w.condition(first, cmpVar(expr.OpGt, x, 1))
			second := w.connectBy(w.start, ids.UUID{}, w.end, `{"label": "Go"}`)
			w.condition(second, &expr.Unary{Op: expr.OpNot, Operand: cmpVar(expr.OpGt, x, 1)})
			w.connectBy(w.start, ids.UUID{}, w.end, `{"label": "Stay"}`)
			w.connectBy(w.end, ids.UUID{}, w.start, `{"label": "Again"}`)
			w.connectBy(w.end, ids.UUID{}, w.start, `{"label": "Again"}`)
		},
	},
	DeadEnd: {
		positive: func(w *world) ref {
			n := w.element(w.main)
			w.connect(w.start, n)
			return ref{ids.Node, n}
		},
		negative: func(w *world) {
			n := w.element(w.main, func(n *node) { n.ending = true })
			w.connect(w.start, n)
			// A jumper is never a dead end, nor a branch an element.
			w.connect(w.start, w.jumper(w.main, w.end))
		},
	},
	SpeakerMissing: {
		positive: func(w *world) ref {
			n := w.element(w.main, func(n *node) { n.kind, n.ending = "dialogue", true })
			w.connect(w.start, n)
			return ref{ids.Node, n}
		},
		negative: func(w *world) {
			speaker := ids.New()
			w.m.components[speaker] = ids.New()
			n := w.element(w.main, func(n *node) { n.kind, n.speaker, n.ending = "dialogue", speaker, true })
			w.connect(w.start, n)
		},
	},
	BoardEntryMissing: {
		positive: func(w *world) ref {
			b := w.board()
			w.element(b, func(n *node) { n.ending = true })
			w.element(b, func(n *node) { n.ending = true })
			return ref{ids.Board, b}
		},
		negative: func(w *world) {
			b := w.board()
			a := w.element(b)
			w.connect(a, w.element(b, func(n *node) { n.ending = true }))
		},
	},
	ConnectionSelf: {
		positive: func(w *world) ref { return ref{ids.Connection, w.connect(w.start, w.start)} },
		negative: func(w *world) { w.connect(w.end, w.start) },
	},
	ConnectionParallel: {
		positive: func(w *world) ref {
			return ref{ids.Connection, w.connectBy(w.start, ids.UUID{}, w.end, `{"label": "Again"}`)}
		},
		negative: func(w *world) {
			other := w.element(w.main, func(n *node) { n.ending = true })
			w.connect(w.start, other)
		},
	},
}

// lit returns a literal of b.
func lit(b bool) *expr.Lit { return &expr.Lit{Type: value.Bool, Bool: b} }

// cmpVar returns the comparison of the variable x with the int n.
func cmpVar(op expr.BinaryOp, x ref, n int64) expr.Node {
	return &expr.Binary{Op: op, Left: &expr.Var{Ref: ids.Encode(ids.Variable, x.id)},
		Right: &expr.Lit{Type: value.Int, Int: n}}
}

// TestRules checks each rule against its fixtures: a change of a clean
// project that it finds something in, once, of the entity that the fixture
// names, and one that it finds nothing in. The clean project itself has no
// finding of any rule.
//
// Verifies: FR-DEP-03/AC1
func TestRules(t *testing.T) {
	if found := check(newWorld().m); len(found) != 0 {
		t.Fatalf("the clean world has the findings %v", found)
	}
	for _, r := range Rules() {
		c, ok := ruleCases[r.Code]
		if !ok {
			t.Errorf("%s has no fixtures in ruleCases", r.Code)
			continue
		}
		t.Run(string(r.Code)+"/positive", func(t *testing.T) {
			w := newWorld()
			want := c.positive(w)
			if got := w.found(r.Code); !slices.Equal(got, []ref{want}) {
				t.Errorf("%s finds %v, want %v", r.Code, got, want)
			}
		})
		t.Run(string(r.Code)+"/negative", func(t *testing.T) {
			w := newWorld()
			c.negative(w)
			if got := w.found(r.Code); len(got) != 0 {
				t.Errorf("%s finds %v, want nothing", r.Code, got)
			}
		})
	}
}

// TestCompared checks which connections' conditions the read of the draft
// decodes, as those that the rule of duplicate choices may compare: the
// choices of an element that share their label with another of its choices,
// and not a choice of another label, a choice of another element of the same
// label, a connection of a branch's output, or the connections of an ending
// or of a jumper, which are no choices, whatever their labels.
func TestCompared(t *testing.T) {
	w := newWorld()
	other := w.element(w.main, func(n *node) { n.ending = true })
	first := w.connectBy(w.start, ids.UUID{}, w.end, `{"label": "Go"}`)
	second := w.connectBy(w.start, ids.UUID{}, other, `{"label": "Go"}`)
	w.connectBy(w.start, ids.UUID{}, w.end, `{"label": "Stay"}`)
	w.connectBy(other, ids.UUID{}, w.end, `{"label": "Go"}`)
	b := w.node(w.main, branch)
	w.connectBy(b, w.output(b), w.end, `{"label": "Go"}`)
	w.connectBy(b, w.output(b), w.end, `{"label": "Go"}`)
	w.connectBy(w.end, ids.UUID{}, w.start, `{"label": "Again"}`)
	w.connectBy(w.end, ids.UUID{}, w.start, `{"label": "Again"}`)
	j := w.jumper(w.main, w.end)
	w.connect(j, w.start)
	w.connect(j, w.start)
	got := compared(w.m.nodes, w.m.connections)
	if want := map[ids.UUID]bool{first: true, second: true}; !maps.Equal(got, want) {
		t.Errorf("the compared connections are %v, want %v", got, want)
	}
}

// TestDanglingReferences checks that a reference to what is not outside the
// trash, or to an attribute that its component's type does not define, is
// found once for each thing that each field refers to, of a text, a speaker,
// a board's entry node, and the project's entry, and that one to what is
// there is not; and that a node's text or a connection's label that shows a
// variable of another board, or an attribute that is not runtime, which an
// expression of its board does not read, is found too, as is a quest's
// description that shows a variable of any board, or such an attribute, while
// a component's description, which no runtime shows, may show them.
//
// Verifies: FR-DEP-03/AC1, FR-TEXT-02/AC2
func TestDanglingReferences(t *testing.T) {
	w := newWorld()
	gone, there, typ := ids.New(), ids.New(), ids.New()
	w.m.components[there] = typ
	trust, bio, foreign := ids.New(), ids.New(), ids.New()
	w.m.attributes[trust] = attribute{typ: typ, runtime: true}
	w.m.attributes[bio] = attribute{typ: typ}
	w.m.attributes[foreign] = attribute{typ: ids.New(), runtime: true}
	other := w.board()
	// A variable of main, one of the other board, and a global one.
	own, alien, global := ids.New(), ids.New(), ids.New()
	w.m.variables = append(w.m.variables, variable{id: own, board: w.main, key: "tide", read: true, written: true},
		variable{id: alien, board: other, key: "fog", read: true, written: true},
		variable{id: global, key: "gold", read: true, written: true})
	text := func(owner ref, kind dependency.Kind, target, attribute ids.UUID) {
		w.m.texts = append(w.m.texts, textRef{owner: owner, use: dependency.Use{Kind: kind, Target: target,
			Attribute: attribute, Access: dependency.Read}})
	}
	label := w.connect(w.end, w.start)
	// The text of start shows a deleted variable twice, which is one
	// finding, a variable of the other board, and the variables of its own
	// board and the global one, and mentions a component that is there.
	text(ref{ids.Node, w.start}, dependency.Variable, gone, ids.UUID{})
	text(ref{ids.Node, w.start}, dependency.Variable, gone, ids.UUID{})
	text(ref{ids.Node, w.start}, dependency.Variable, alien, ids.UUID{})
	text(ref{ids.Node, w.start}, dependency.Variable, own, ids.UUID{})
	text(ref{ids.Node, w.start}, dependency.Variable, global, ids.UUID{})
	text(ref{ids.Node, w.start}, dependency.Component, there, ids.UUID{})
	// The label shows an attribute of a component that is there whose
	// definition is not, one whose definition is another type's, one whose
	// component is not, one that is not runtime, and one that is.
	text(ref{ids.Connection, label}, dependency.Attribute, there, ids.New())
	text(ref{ids.Connection, label}, dependency.Attribute, there, foreign)
	text(ref{ids.Connection, label}, dependency.Attribute, gone, trust)
	text(ref{ids.Connection, label}, dependency.Attribute, there, bio)
	text(ref{ids.Connection, label}, dependency.Attribute, there, trust)
	// A component's description mentions a deleted component, and shows a
	// variable of a board and an attribute that is not runtime.
	text(ref{ids.Component, there}, dependency.Component, gone, ids.UUID{})
	text(ref{ids.Component, there}, dependency.Variable, alien, ids.UUID{})
	text(ref{ids.Component, there}, dependency.Attribute, there, bio)
	// A quest's description, which a runtime shows, mentions a deleted
	// component and one that is there, and shows a board's variable, twice,
	// the global one, an attribute that is not runtime, and one that is.
	errand := ref{ids.Quest, ids.New()}
	text(errand, dependency.Component, gone, ids.UUID{})
	text(errand, dependency.Component, there, ids.UUID{})
	text(errand, dependency.Variable, own, ids.UUID{})
	text(errand, dependency.Variable, own, ids.UUID{})
	text(errand, dependency.Variable, global, ids.UUID{})
	text(errand, dependency.Attribute, there, bio)
	text(errand, dependency.Attribute, there, trust)
	w.m.nodes[1].kind, w.m.nodes[1].speaker = "dialogue", gone
	w.entry(other, gone)
	w.element(other, func(n *node) { n.ending = true })
	w.m.entry.board, w.m.entry.node = gone, w.start
	var got []string
	for _, f := range check(w.m) {
		if f.code == RefDangling {
			got = append(got, f.entity.kind.String()+"."+f.field+"→"+f.target.kind.String()+
				map[bool]string{true: "+attribute"}[f.attribute != ids.UUID{}]+" "+f.args["reason"].(string))
		}
	}
	slices.Sort(got)
	want := []string{"board.entry_node_id→node deleted", "component.description→component deleted",
		"connection.label→component+attribute deleted", "connection.label→component+attribute deleted",
		"connection.label→component+attribute deleted", "connection.label→component+attribute runtime",
		"node.speaker_component_id→component deleted", "node.text→variable deleted", "node.text→variable scope",
		"project.entry→board deleted", "quest.description→component deleted",
		"quest.description→component+attribute runtime", "quest.description→variable quest"}
	if !slices.Equal(got, want) {
		t.Errorf("the dangling references are %q, want %q", got, want)
	}
}

// TestReachability checks where the flow may start and how it goes on: at a
// board's entry node, or at every root of a board without one outside the
// trash, and at the project's entry node; by every connection, whatever its
// condition, but an ending's, where the flow ends, and a jumper's, which it
// leaves for the jumper's target at once; and from a jumper to its target.
//
// Verifies: FR-DEP-03/AC1
func TestReachability(t *testing.T) {
	w := newWorld()
	// A board whose entry node is in the trash: its roots are where the
	// flow may start.
	other := w.board()
	w.entry(other, ids.New())
	root := w.element(other)
	w.connect(root, w.element(other, func(n *node) { n.ending = true }))
	// A root of main, which has an entry node, reached only by the project's
	// entry, and one reached by a jumper of the other board.
	byEntry := w.element(w.main, func(n *node) { n.ending = true })
	w.m.entry.board, w.m.entry.node = w.main, byEntry
	byJumper := w.element(w.main, func(n *node) { n.ending = true })
	j := w.jumper(other, byJumper)
	w.connect(root, j)
	// A root of main that nothing reaches, which leads on to another.
	lost := w.element(w.main)
	after := w.element(w.main, func(n *node) { n.ending = true })
	w.connect(lost, after)
	// A node that only the ending end leads to, and one that only the
	// jumper does, neither of which the flow takes.
	beyond := w.element(w.main, func(n *node) { n.ending = true })
	w.connect(w.end, beyond)
	past := w.element(other, func(n *node) { n.ending = true })
	w.connect(j, past)
	got := w.found(NodeUnreachable)
	want := []ref{{ids.Node, lost}, {ids.Node, after}, {ids.Node, beyond}, {ids.Node, past}}
	if !slices.Equal(got, want) {
		t.Errorf("the unreachable nodes are %v, want %v", got, want)
	}
}

// TestCompareKinds checks that the order of a report tells apart two
// findings that differ by the kinds of their entities alone, as those of a
// branch's output and of a connection that leaves the branch do if a client
// chose their UUIDs to be the same, or by the kinds of what they name alone,
// as those of the project's entry do if its board and its node share a UUID:
// by the names of the kinds, whichever finding the rules found first, as the
// client's twin of the rules orders them (web/app/src/analysis/validation.ts).
func TestCompareKinds(t *testing.T) {
	shared, board, node := ids.New(), ids.New(), ids.New()
	output := finding{code: ExprInvalid, entity: ref{ids.BranchOutput, shared}, board: board, node: node,
		field: fieldCondition}
	connection := output
	connection.entity.kind = ids.Connection
	toBoard := finding{code: RefDangling, entity: ref{ids.Project, ids.New()}, field: fieldEntry,
		target: ref{ids.Board, shared}}
	toNode := toBoard
	toNode.target.kind = ids.Node
	for _, pair := range [][2]finding{{output, connection}, {toBoard, toNode}} {
		first, second := pair[0], pair[1]
		if compare(first, second) >= 0 || compare(second, first) <= 0 {
			t.Errorf("the finding of the %s that names %q does not come before that of the %s that names %q",
				kindName(first.entity), kindName(first.target), kindName(second.entity), kindName(second.target))
		}
	}
}

// TestMutable checks that a mute may silence exactly the warnings and the
// infos about each kind of entity, and that MuteOwners are the kinds that a
// warning or an info is about. httpserver's TestValidationMuteCodes checks
// that the database's check of a mute's code takes the same codes (migration
// 00028), and TestCodeEnums that the API's schemas list them.
func TestMutable(t *testing.T) {
	want := map[ids.Kind][]Code{
		ids.Node:         {NodeUnreachable, NodeEmpty, DeadEnd, SpeakerMissing},
		ids.Connection:   {ChoiceDuplicateLabel, ConnectionSelf, ConnectionParallel},
		ids.BranchOutput: {PortUnconnected},
		ids.Variable:     {VarReadNeverWritten, VarWrittenNeverRead},
		ids.Board:        {BoardEntryMissing},
	}
	for _, kind := range ids.Kinds() {
		got := Mutable(kind)
		if !slices.Equal(got, want[kind]) {
			t.Errorf("a mute of a %s may silence %v, want %v", kind, got, want[kind])
		}
		if len(got) > 0 != slices.Contains(MuteOwners(), kind) {
			t.Errorf("MuteOwners and Mutable disagree on %s", kind)
		}
	}
	for _, r := range Rules() {
		if r.Mutable() != (r.Severity != Error) {
			t.Errorf("%s is mutable %v, with its severity %s", r.Code, r.Mutable(), r.Severity)
		}
	}
}

// TestCodeEnums checks that the enum tags of the API's schemas list the
// rules' codes, in the order of the rules: a finding's code every code, and
// the code of validation.mute's and validation.unmute's payloads those that
// a mute may silence, of any kind of entity (Mutable).
func TestCodeEnums(t *testing.T) {
	var all, mutable, warnings []string
	for _, r := range Rules() {
		all = append(all, string(r.Code))
		if r.Mutable() {
			mutable = append(mutable, string(r.Code))
		}
		if r.Severity == Warning {
			warnings = append(warnings, string(r.Code))
		}
	}
	for _, tt := range []struct {
		schema reflect.Type
		want   []string
	}{
		{reflect.TypeFor[Finding](), all},
		{reflect.TypeFor[mutePayload](), mutable},
		{reflect.TypeFor[unmutePayload](), mutable},
		{reflect.TypeFor[Acknowledgement](), warnings},
	} {
		f, ok := tt.schema.FieldByName("Code")
		if !ok {
			t.Fatalf("%s has no field Code", tt.schema)
		}
		if got := strings.Split(f.Tag.Get("enum"), ","); !slices.Equal(got, tt.want) {
			t.Errorf("the enum of %s's code is %q, want %q", tt.schema, got, tt.want)
		}
	}
}
