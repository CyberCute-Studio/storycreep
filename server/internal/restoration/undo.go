package restoration

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"slices"

	boards "github.com/CyberCute-Studio/storycreep/server/internal/board"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ident"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/published"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// planUndo has d leave each entity that the command commandID, a restoration
// or the undo of one, changed as it was before that command, as the command
// kept it (writer.keep), and everything else as it is. What came since of the
// draft stays, where it can: a folder that something outside the trash is in,
// or a component type that a component outside the trash is of, is not put
// back in the trash, and what is of a board or a node that is goes with it, as
// it does when that is deleted; and an expression that the command did not
// change, as one that came since, keeps its source, so that one that names a
// variable or a component that goes back to the trash, or gets back the key
// that it had, no longer compiles, as after a deletion that an administrator
// forces, which every actor here is, or names what has the key by then. It
// refuses the batch where what the command changed can no longer be as it
// was: where the operation log was compacted past the command, or the trash
// purged of an entity, or where another entity was given a slug or a key that
// one outside the trash had, or a branch other outputs, so that it would have
// two elses, or an else alone (PRD FR-EDIT-04). A board in the trash gives way
// instead, and gets another slug. An undo that a client sends expects the
// revision of everything that the command changed (FR-EDIT-08), so that it
// overwrites no change since, which the pipeline checks before.
func (w *writer) planUndo(ctx context.Context, d *draft, commandID ids.UUID) error {
	rows, err := w.q.DraftRestoration(ctx, queries.DraftRestorationParams{WorkspaceID: w.ws, ProjectID: w.project,
		CommandID: nullUUID(commandID)})
	if err != nil {
		return fmt.Errorf("restoration: read what the restoration replaced: %w", err)
	}
	if len(rows) == 0 {
		return commands.Refuse(commandField, "is not the ID of a restoration of the project's draft, or of the undo "+
			"of one, that can be undone still: what each replaced is kept for as long as the operation log keeps it",
			nil)
	}
	set := map[string]bool{}
	trashed := map[string]bool{}
	for _, r := range rows {
		id := ids.UUID(r.EntityID.Bytes).String()
		// Of the kinds that a restoration changes, or the zero Kind, of none.
		var kind ids.Kind
		if i := slices.IndexFunc(touches, func(k ids.Kind) bool { return k.String() == r.EntityKind }); i >= 0 {
			kind = touches[i]
		}
		var err error
		switch kind {
		case ids.Project:
			var k kept[projectContent]
			err = json.Unmarshal(r.Content, &k)
			d.entryIs = k.Content.Entry
		case ids.Folder:
			// Its name, its place, and its parent are as they are now: a
			// restoration changes only whether it is in the trash.
			err = putBack(d.folders, id, kind, r.Content, func(c *folder, is folder) { *c = is })
			if err == nil && d.folders[id].is.Trashed {
				d.folders[id].is.Trashed = d.folders[id].was.Trashed
				trashed[id] = true
			}
		case ids.Board:
			err = putBack(d.boards, id, kind, r.Content, func(c *board, is board) {
				c.Folder, c.Order = is.Folder, is.Order
			})
		case ids.Node:
			err = putBack(d.nodes, id, kind, r.Content, nil)
		case ids.BranchOutput:
			err = putBack(d.outputs, id, kind, r.Content, nil)
		case ids.Connection:
			err = putBack(d.connections, id, kind, r.Content, nil)
		case ids.Variable:
			err = putBack(d.variables, id, kind, r.Content, func(c *variable, is variable) {
				c.Folder, c.Order = is.Folder, is.Order
			})
		case ids.ComponentType:
			err = putBack(d.types, id, kind, r.Content, nil)
		case ids.AttributeDef:
			err = putBack(d.attributes, id, kind, r.Content, nil)
		case ids.Component:
			set[id] = true
			err = putBack(d.components, id, kind, r.Content, func(c *component, is component) {
				c.Folder, c.Order = is.Folder, is.Order
				// A definition that came since has the values that it has,
				// and one that the trash was purged of has none.
				values := maps.Clone(is.Values)
				maps.Copy(values, c.Values)
				maps.DeleteFunc(values, func(a string, _ value.Value) bool { return d.attributes[a] == nil })
				c.Values = values
			})
		default:
			err = fmt.Errorf("restoration: a restoration replaced an entity of the kind %q, which none restores",
				r.EntityKind)
		}
		if err != nil {
			return err
		}
	}
	for _, c := range d.components {
		if t := d.types[c.is.Content.ComponentType]; !c.is.Trashed && t.is.Trashed {
			t.is.Trashed = false
		}
	}
	d.restoreFolders()
	d.trashFolders(trashed)
	d.settleKinds()
	d.freeSlugs()
	if err := d.checkEnds(); err != nil {
		return err
	}
	if err := d.checkNames(); err != nil {
		return err
	}
	d.settleValues(func(id string) bool { return set[id] })
	return nil
}

// putBack has m leave the entity id of the kind as raw, what a command kept
// of it, says it was, with what merge, unless it is nil, puts in that content
// of the entity as it is, which no restoration changes.
func putBack[C any](m entities[C], id string, kind ids.Kind, raw []byte, merge func(c *C, is C)) error {
	e := m[id]
	if e == nil {
		return purged(kind, id)
	}
	var k kept[C]
	if err := json.Unmarshal(raw, &k); err != nil {
		return fmt.Errorf("restoration: read what the restoration replaced of the %s %s: %w", kind, id, err)
	}
	if merge != nil {
		merge(&k.Content, e.is.Content)
	}
	e.is = k
	return nil
}

// purged refuses an undo that would restore the entity id of the kind, which
// the project no longer has.
func purged(kind ids.Kind, id string) error {
	return commands.Refuse(commandField, fmt.Sprintf("can no longer be undone: the project no longer has %s, which "+
		"its trash was purged of", encode(kind, id)), nil)
}

// trashFolders puts the folders list back in the trash, but for those that
// something outside the trash is in, itself or in a folder of theirs, as no
// folder that holds anything is deleted (package board).
func (d *draft) trashFolders(list map[string]bool) {
	holds := map[string]bool{}
	for _, e := range d.boards {
		if !e.is.Trashed {
			holds[e.is.Content.Folder] = true
		}
	}
	for _, e := range d.variables {
		if !e.is.Trashed && (e.is.Content.Scope == published.ScopeGlobal || d.boards.live(e.is.Content.Board)) {
			holds[e.is.Content.Folder] = true
		}
	}
	for _, e := range d.components {
		if !e.is.Trashed {
			holds[e.is.Content.Folder] = true
		}
	}
	// A folder that stays keeps those above it.
	for id, e := range d.folders {
		if e.is.Trashed || list[id] && !holds[id] {
			continue
		}
		for up := e; up != nil; up = d.folders[up.is.Content.Parent] {
			holds[up.is.Content.Parent] = true
		}
	}
	for id := range list {
		if !holds[id] {
			d.folders[id].is.Trashed = true
		}
	}
}

// settleKinds gives the conditional outputs of each branch of which the undo
// changes one the kinds of their places, the first the branch's if and the
// others its elseifs, as every change of a branch's outputs does (package
// node), since the branch may have others than it had.
func (d *draft) settleKinds() {
	byNode := map[string][]string{}
	changed := map[string]bool{}
	for id, o := range d.outputs {
		if o.changes() {
			changed[o.is.Content.Node] = true
		}
		if !o.is.Trashed && o.is.Content.Kind != published.OutputElse {
			byNode[o.is.Content.Node] = append(byNode[o.is.Content.Node], id)
		}
	}
	for n := range changed {
		list := byNode[n]
		slices.SortFunc(list, func(a, b string) int {
			return comparePlaces(d.outputs[a].is.Content.Order, a, d.outputs[b].is.Content.Order, b)
		})
		for i, id := range list {
			kind := published.OutputElseIf
			if i == 0 {
				kind = published.OutputIf
			}
			d.outputs[id].is.Content.Kind = kind
		}
	}
}

// checkEnds refuses the undo unless the project has the nodes and the output
// that each connection that it changes is to join, and the board that each
// variable that it changes is to be of: the purge of the trash takes those of
// a connection or a variable that is of others by now, and leaves it.
func (d *draft) checkEnds() error {
	for _, id := range d.variables.sorted((*entity[variable]).changes) {
		if b := d.variables[id].is.Content.Board; b != "" && d.boards[b] == nil {
			return purged(ids.Board, b)
		}
	}
	for _, id := range d.connections.sorted((*entity[connection]).changes) {
		c := d.connections[id].is.Content
		for _, n := range []string{c.From, c.To} {
			if d.nodes[n] == nil {
				return purged(ids.Node, n)
			}
		}
		if c.FromOutput != "" && d.outputs[c.FromOutput] == nil {
			return purged(ids.BranchOutput, c.FromOutput)
		}
	}
	return nil
}

// checkNames refuses the undo if it would give two boards one slug, two
// variables, component types, definitions of a type, or components outside
// the trash one key, or a branch two elses, as where one was given what
// another had since, or leave a branch an else and no conditional output, as
// where its last was deleted since, or the else added.
func (d *draft) checkNames() error {
	taken := func(what string, a, b string, reason error) error {
		return commands.Refuse(commandField, fmt.Sprintf("can no longer be undone: %s had the %s that %s has now", a,
			what, b), reason)
	}
	if a, b, ok := clash(d.boards, func(b board, _ bool) string { return b.Slug }); ok {
		return taken("slug", encode(ids.Board, a), encode(ids.Board, b), boards.ErrSlugTaken)
	}
	if a, b, ok := clash(d.variables, func(v variable, trashed bool) string {
		if trashed {
			return ""
		}
		return v.Board + " " + v.Key
	}); ok {
		return taken("key", encode(ids.Variable, a), encode(ids.Variable, b), ident.ErrTaken)
	}
	if a, b, ok := clash(d.types, func(t componentType, trashed bool) string {
		if trashed {
			return ""
		}
		return t.Key
	}); ok {
		return taken("key", encode(ids.ComponentType, a), encode(ids.ComponentType, b), ident.ErrTaken)
	}
	if a, b, ok := clash(d.attributes, func(a attribute, trashed bool) string {
		if trashed {
			return ""
		}
		return a.ComponentType + " " + a.Key
	}); ok {
		return taken("key", encode(ids.AttributeDef, a), encode(ids.AttributeDef, b), ident.ErrTaken)
	}
	if a, b, ok := clash(d.outputs, func(o output, trashed bool) string {
		if trashed || o.Kind != published.OutputElse {
			return ""
		}
		return o.Node
	}); ok {
		return commands.Refuse(commandField, fmt.Sprintf("can no longer be undone: %s was the else of a branch whose "+
			"else is %s now", encode(ids.BranchOutput, a), encode(ids.BranchOutput, b)), nil)
	}
	conditional := map[string]bool{}
	for _, o := range d.outputs {
		if !o.is.Trashed && o.is.Content.Kind != published.OutputElse {
			conditional[o.is.Content.Node] = true
		}
	}
	if alone := d.outputs.sorted(func(o *entity[output]) bool {
		return !o.is.Trashed && o.is.Content.Kind == published.OutputElse && !conditional[o.is.Content.Node]
	}); len(alone) > 0 {
		return commands.Refuse(commandField, fmt.Sprintf("can no longer be undone: it would leave the branch %s with "+
			"no conditional output, which its else, %s, comes after",
			encode(ids.Node, d.outputs[alone[0]].is.Content.Node), encode(ids.BranchOutput, alone[0])), nil)
	}
	if a, b, ok := clash(d.components, func(c component, trashed bool) string {
		if trashed {
			return ""
		}
		return c.Key
	}); ok {
		return taken("key", encode(ids.Component, a), encode(ids.Component, b), ident.ErrTaken)
	}
	return nil
}

// clash returns two entities of m that the restoration leaves with one name,
// as name says it, whatever is in the trash or, by its second argument, only
// what is not, or "" for none: the first is one that the restoration changes.
func clash[C any](m entities[C], name func(c C, trashed bool) string) (a, b string, ok bool) {
	has := map[string]string{}
	for _, id := range m.sorted(func(*entity[C]) bool { return true }) {
		n := name(m[id].is.Content, m[id].is.Trashed)
		if n == "" {
			continue
		}
		other, taken := has[n]
		if !taken {
			has[n] = id
			continue
		}
		if m[id].changes() {
			return id, other, true
		}
		return other, id, true
	}
	return "", "", false
}
