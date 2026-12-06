package flow

import (
	"errors"
	"fmt"
	"maps"
	"slices"

	"github.com/CyberCute-Studio/storycreep/server/internal/expr"
	"github.com/CyberCute-Studio/storycreep/server/internal/published"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// ErrState is LoadState's error for a state that it does not load.
var ErrState = errors.New("flow: a state that this runtime does not load")

// The places that LoadState starts the flow at instead of at a state's
// cursor at a node where the flow can no longer rest (StateReport.Cursor),
// as Start starts it there: where that start moves the flow nowhere, as at
// an entry that is a jumper without a target, which it reports, the flow has
// not started.
const (
	// FallbackBoard is the entry node of the cursor's board.
	FallbackBoard = "board"
	// FallbackProject is the project's entry, where the snapshot does not
	// have the cursor's board, or the board has no entry node.
	FallbackProject = "project"
	// FallbackNone is no node: the snapshot has no entry either, and the
	// flow has not started once the state has loaded.
	FallbackNone = "none"
)

// StateReport is what LoadState could not keep of a state as it was saved,
// against another snapshot of the project, whose entities have changed since
// (PRD §8.5, FR-GODOT-07): each list sorted, as Go's sort orders strings,
// by their bytes, which is their code points' order. A runtime's value is
// named by its variable's ID, or by its component's ID and its attribute
// definition's, joined by a slash, as cmp_…/atr_…, and a visit count by its
// node's ID.
type StateReport struct {
	// Dropped are the values and the visit counts of the state that the
	// snapshot has no variable, runtime attribute, or node of, which
	// loading dropped: of a variable deleted since, of a component, or of an
	// attribute definition, or of one that is no longer runtime, and the
	// visit counts of a node deleted since, or of a jumper, which the flow
	// never enters.
	Dropped []string
	// Defaulted are the snapshot's values that the state holds none of, as
	// of a variable added since, which loading gave their values in the
	// snapshot.
	Defaulted []string
	// Retyped are the snapshot's values whose saved values their
	// declarations no longer read, as of a variable whose type changed or of
	// an enum whose options did, which loading gave their values in the
	// snapshot. A value that its declaration reads is kept, unreported: an
	// int for a float, which it converts, or 2.0 for an int, which it reads
	// as 2, since a state does not say the type that a value was saved of,
	// and a game may read its numbers back as floats (§5.8.9).
	Retyped []string
	// Cursor is where the flow was started instead of at the state's cursor,
	// at a node where it can no longer rest, FallbackBoard,
	// FallbackProject, or FallbackNone, or "" where the cursor loaded, or
	// the state has none.
	Cursor string
}

// SaveState returns the runtime's state as a save state (PRD §8.5), as
// save_state() does: the snapshot's project, its release's ID and version, or
// neither of a draft, its schemaVersion, the cursor, unless the flow has not
// started, the value of every variable and of every component's runtime
// attribute, and the visit count of every node that the flow has entered.
// Neither a halt nor the current choices are part of it: LoadState builds the
// choices again.
func (r *Runtime) SaveState() published.SaveState {
	m := &r.s.manifest
	st := published.SaveState{
		Attributes:    make(map[string]published.AttributeValues),
		ProjectID:     m.Project.ID,
		SchemaVersion: m.SchemaVersion,
		StateVersion:  published.StateVersion,
		Variables:     make(map[string]value.Value),
		Visits:        make(published.Visits),
	}
	if rel, ok := m.Snapshot.(*published.ReleaseSnapshot); ok {
		st.SnapshotID, st.SnapshotVersion = rel.ID, rel.Version
	}
	if r.current != "" {
		st.Cursor = &published.Cursor{BoardID: r.s.nodes[r.current].board, NodeID: r.current, Phase: r.phase}
	}
	for _, id := range r.s.variables {
		st.Variables[id] = jsonOf(r.vars[id], r.s.declared[id].Type)
	}
	for _, k := range r.s.attributes {
		if st.Attributes[k.component] == nil {
			st.Attributes[k.component] = make(published.AttributeValues)
		}
		st.Attributes[k.component][k.attribute] = jsonOf(r.attrs[k], r.attrs[k].Type)
	}
	for id, n := range r.visits {
		st.Visits[id] = published.Int(n)
	}
	return st
}

// LoadState sets the runtime's state to st, a state saved against the
// runtime's snapshot or another of its project, a release or a draft, as
// load_state() does (§5.8.5, §8.5): the values, the visit counts, and the
// cursor, without the on-exit of the node that was current, as no board
// entry, and without the visit count, the enter, or the on-enter of the
// cursor's node, whose choices it builds again when the cursor awaits one,
// from the conditions as they hold of st, and which it does not end when
// none holds. It clears a halt, and returns the events that it emits, as a
// call that moves the flow does (Runtime), [] for none, and what it could
// not keep of st as it was saved.
//
// What the snapshot has changed since st was saved, it reads by §8.5's
// rules, and reports (StateReport): each value of a variable or a runtime
// attribute of the snapshot that st holds, and that its declaration reads
// (§5.8.9, valueOf), is st's; each other is the snapshot's, defaulted where
// st holds none of it, and retyped where its declaration does not read
// st's; a value of st that the snapshot has no variable or runtime
// attribute of, and a visit count of a node that it does not have, or of a
// jumper, are dropped; and a cursor where the flow can no longer rest, at a
// node that is not of its board, at a jumper, or awaiting a choice at a
// branch, an ending, or an element that no connection leaves, gives way to
// a start, a board entry, as Start makes, once the values and the visit
// counts are set, at its board's entry node, or else at the project's
// entry, or else at no node. A state of the snapshot itself is read by the
// same rules, and so loses nothing.
//
// It refuses, and changes nothing, with an error that wraps ErrState, a
// state of another stateVersion, which published.Decode refuses too, of
// another project, unless AllowCrossProject is set, of a visit count below
// 1, or beyond published.MaxInt, at which the flow's counts stop, as a save
// state's schema bounds them, which a state built in Go need not be, or of a
// cursor in a phase that is neither awaiting_choice nor ended.
func (r *Runtime) LoadState(st published.SaveState) ([]Event, StateReport, error) {
	read, err := r.s.state(st, r.AllowCrossProject)
	if err != nil {
		return nil, StateReport{}, fmt.Errorf("%w: %w", ErrState, err)
	}
	events := r.call(true, func() {
		r.vars, r.attrs, r.visits = read.vars, read.attrs, read.visits
		r.current, r.phase, r.choices = "", "", nil
		switch c := st.Cursor; {
		case read.rests:
			// The flow comes to rest, of the cursor's phase, once its
			// choices are built.
			r.current = c.NodeID
			if c.Phase == published.PhaseAwaitingChoice {
				r.choices = r.hold(r.s.nodes[c.NodeID].ports[out])
			}
			r.phase = c.Phase
		case read.report.Cursor == FallbackBoard:
			if id, ok := r.resolve(c.BoardID, ""); ok {
				r.settle(id, true)
			}
		case read.report.Cursor == FallbackProject:
			if id, ok := r.resolve("", ""); ok {
				r.settle(id, true)
			}
		}
	})
	return events, read.report, nil
}

// readState is what LoadState sets of a state: the values and the visit
// counts, whether its cursor rests, and the report of what it could not
// keep, of its cursor too.
type readState struct {
	vars   map[string]expr.Value
	attrs  map[attributeKey]expr.Value
	visits map[string]int64
	rests  bool
	report StateReport
}

// state returns what LoadState sets of st, a state of the snapshot's
// project, or of another where crossProject is set, or why it loads none.
func (s *Snapshot) state(st published.SaveState, crossProject bool) (readState, error) {
	switch {
	case st.StateVersion != published.StateVersion:
		return readState{}, fmt.Errorf("its stateVersion is %d", st.StateVersion)
	case st.ProjectID != s.manifest.Project.ID && !crossProject:
		return readState{}, errors.New("it was saved against another project, which AllowCrossProject loads")
	}
	read := readState{vars: make(map[string]expr.Value), attrs: make(map[attributeKey]expr.Value),
		visits: make(map[string]int64)}
	rep := &read.report
	// pick returns the value of the key whose declaration types typ, an
	// enum's one of options: st's, raw, where st holds one and the type reads
	// it, or else def, the snapshot's, reported.
	pick := func(key string, raw value.Value, held bool, typ string, options []string, def expr.Value) expr.Value {
		if !held {
			rep.Defaulted = append(rep.Defaulted, key)
			return def
		}
		v, err := valueOf(raw, typ, options)
		if err != nil {
			rep.Retyped = append(rep.Retyped, key)
			return def
		}
		return v
	}
	for _, id := range s.variables {
		raw, held := st.Variables[id]
		read.vars[id] = pick(id, raw, held, s.declared[id].Type, nil, s.defaults[id])
	}
	for _, k := range s.attributes {
		raw, held := st.Attributes[k.component][k.attribute]
		read.attrs[k] = pick(k.String(), raw, held, s.declaredTypes[k], s.options[k], s.initial[k])
	}
	for id := range st.Variables {
		if s.declared[id] == nil {
			rep.Dropped = append(rep.Dropped, id)
		}
	}
	for c, values := range st.Attributes {
		for a := range values {
			if k := (attributeKey{c, a}); s.declaredTypes[k] == "" {
				rep.Dropped = append(rep.Dropped, k.String())
			}
		}
	}
	for _, id := range slices.Sorted(maps.Keys(st.Visits)) {
		count := st.Visits[id]
		if count < 1 || count > published.MaxInt {
			return readState{}, fmt.Errorf("its visit count of %s is below 1, or beyond %d", id,
				int64(published.MaxInt))
		}
		if n := s.nodes[id]; n == nil || isJumper(n) {
			rep.Dropped = append(rep.Dropped, id)
			continue
		}
		read.visits[id] = int64(count)
	}
	if c := st.Cursor; c != nil {
		if c.Phase != published.PhaseAwaitingChoice && c.Phase != published.PhaseEnded {
			return readState{}, fmt.Errorf("its cursor's phase is %q, neither %s nor %s", c.Phase,
				published.PhaseAwaitingChoice, published.PhaseEnded)
		}
		read.rests = s.rests(c)
		if !read.rests {
			switch b := s.boards[c.BoardID]; {
			case b != nil && b.info.EntryNodeID != "":
				rep.Cursor = FallbackBoard
			case s.entry != nil:
				rep.Cursor = FallbackProject
			default:
				rep.Cursor = FallbackNone
			}
		}
	}
	slices.Sort(rep.Dropped)
	slices.Sort(rep.Defaulted)
	slices.Sort(rep.Retyped)
	return read, nil
}

// rests reports whether the flow can rest at the cursor c, as the flow is at
// rest there (§5.8.5): at a node of its board that is no jumper, and,
// awaiting a choice, at an element that is no ending and that a connection
// leaves, as it passes through a branch, and ends at an ending and at a
// dead end.
func (s *Snapshot) rests(c *published.Cursor) bool {
	n := s.nodes[c.NodeID]
	if n == nil || n.board != c.BoardID || isJumper(n) {
		return false
	}
	if c.Phase == published.PhaseEnded {
		return true
	}
	e, ok := n.node.(*published.Element)
	return ok && !e.IsEnding && len(n.ports[out]) > 0
}

// isJumper reports whether n is a jumper.
func isJumper(n *node) bool {
	_, ok := n.node.(*published.Jumper)
	return ok
}

// String returns k as StateReport names a runtime attribute's value: its
// component's ID and its attribute definition's, joined by a slash.
func (k attributeKey) String() string {
	return k.component + "/" + k.attribute
}
