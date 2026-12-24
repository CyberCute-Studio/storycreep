package restoration

import (
	"fmt"
	"maps"
	"slices"

	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/orderkey"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/published"
	"github.com/CyberCute-Studio/storycreep/server/internal/slug"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// plan has d leave what r holds, each of whose entities d has, in the trash
// or not (resolve): each entity of r out of the trash, with what r holds of
// it, and with what the published format does not hold, as a node's colour,
// its size, and its board's folder, as d has it; and everything else that a
// release of d would hold in the trash, as deleting it puts it there, what
// it holds, or what it is of, with it, so that restoring it from the trash
// brings that back. It leaves alone what no release holds, and no diff of the
// draft shows: the folders, but those in the trash that an entity of r comes
// back into, and a component type that no component is of, unless a type of r
// needs its key. An expression in the trash, or that goes there, keeps its
// source, which a rename would rewrite (package expression), so that, once it
// is restored from there, it names what has the key by then, or does not
// compile.
func (d *draft) plan(r *release) error {
	for id, b := range r.boards {
		e := d.boards[id]
		c := e.is.Content
		c.Name, c.Slug, c.EntryNode = b.Name, b.Slug, b.EntryNode
		e.is = kept[board]{Content: c}
	}
	for id, n := range r.nodes {
		e := d.nodes[id]
		text, err := textOf(e.is.Content.Text, n.Text)
		if err != nil {
			return err
		}
		n.Text = text
		if len(n.Tags) == 0 {
			// A branch and a jumper may have tags, which the format does not
			// hold.
			if n.Type != published.NodeElement {
				n.Tags = e.is.Content.Tags
			}
		}
		e.is = kept[node]{Content: n}
	}
	for id, o := range r.outputs {
		e := d.outputs[id]
		if o.Kind != published.OutputElse {
			o.Order = e.is.Content.Order
		}
		e.is = kept[output]{Content: o}
	}
	for id, n := range r.connections {
		e := d.connections[id]
		label, err := textOf(e.is.Content.Label, n.Label)
		if err != nil {
			return err
		}
		n.Label, n.Order = label, e.is.Content.Order
		e.is = kept[connection]{Content: n}
	}
	for id, v := range r.variables {
		e := d.variables[id]
		c := e.is.Content
		v.Folder, v.Order = c.Folder, c.Order
		v.Default = sameOr(c.Default, v.Default, v.Type)
		e.is = kept[variable]{Content: v}
	}
	// The types that a release of the draft as it is would hold, those that a
	// component is of.
	publishes := map[string]bool{}
	for _, c := range d.components {
		if !c.was.Trashed {
			publishes[c.was.Content.ComponentType] = true
		}
	}
	for id, t := range r.types {
		d.types[id].is = kept[componentType]{Content: t}
	}
	for id, a := range r.attributes {
		e := d.attributes[id]
		a.Order, a.Default = e.is.Content.Order, sameOr(e.is.Content.Default, a.Default, a.Type, a.Options...)
		e.is = kept[attribute]{Content: a}
	}
	for id, c := range r.components {
		e := d.components[id]
		was := e.is.Content
		c.Folder, c.Order = was.Folder, was.Order
		values := maps.Clone(was.Values)
		for a, v := range c.Values {
			values[a] = sameOr(values[a], v, r.attributes[a].Type, r.attributes[a].Options...)
		}
		c.Values = values
		e.is = kept[component]{Content: c}
	}

	d.placeOutputs(r)
	d.trashOthers(r, publishes)
	d.freeSlugs()
	d.restoreFolders()
	d.settleValues(func(id string) bool { _, ok := r.components[id]; return ok })
	d.planEntry(r)
	d.is.Functions = r.functions
	return nil
}

// sameOr returns the value stored if v, a value of the type typ in its
// canonical form, is the same value, however the database writes the one that
// it stores, as a number without its exponent, or else v.
func sameOr(stored, v value.Value, typ string, options ...string) value.Value {
	if stored.IsZero() {
		return v
	}
	if read, problem := stored.Read(typ, value.Checks{}, options...); problem == "" && read.Equal(v) {
		return stored
	}
	return v
}

// placeOutputs gives the outputs, the connections, and the definitions of r
// places in the orders that r has them in: those that they have, if they are
// in that order there, or else new ones, spread anew.
func (d *draft) placeOutputs(r *release) {
	place(d.outputs, r.outputOrder, func(o *output) *string { return &o.Order })
	place(d.connections, r.connectionOrder, func(c *connection) *string { return &c.Order })
	place(d.attributes, r.attributeOrder, func(a *attribute) *string { return &a.Order })
}

// place gives the entities of each list of siblings, which is in their order,
// places in that order, as placeOutputs says, whose keys order returns. An
// entity that the restoration added has yet to have a place.
func place[C any](m entities[C], siblings [][]string, order func(*C) *string) {
	for _, list := range siblings {
		inOrder := true
		for i, id := range list {
			key := *order(&m[id].is.Content)
			if key == "" || m[id].added || i > 0 &&
				comparePlaces(*order(&m[list[i-1]].is.Content), list[i-1], key, id) >= 0 {
				inOrder = false
				break
			}
		}
		if inOrder {
			continue
		}
		for i, key := range orderkey.Spread(len(list)) {
			*order(&m[list[i]].is.Content) = key
		}
	}
}

// trashOthers puts in the trash everything that r does not hold and that a
// release of the draft would, once what r holds is out of the trash: what is
// not deleted itself, and is of nothing that is in the trash, as plan says.
// publishes are the component types that a component of the draft as it was
// is of.
func (d *draft) trashOthers(r *release, publishes map[string]bool) {
	trash(d.boards, r.boards, func(string, board) bool { return true })
	trash(d.nodes, r.nodes, func(_ string, n node) bool { return d.boards.live(n.Board) })
	trash(d.outputs, r.outputs, func(_ string, o output) bool { return d.nodeLive(o.Node) })
	trash(d.connections, r.connections, func(_ string, c connection) bool { return d.connectionHeld(c) })
	trash(d.variables, r.variables, func(_ string, v variable) bool {
		return v.Scope == published.ScopeGlobal || d.boards.live(v.Board)
	})
	trash(d.components, r.components, func(string, component) bool { return true })
	keys := map[string]bool{}
	for _, t := range r.types {
		keys[t.Key] = true
	}
	trash(d.types, r.types, func(id string, t componentType) bool { return publishes[id] || keys[t.Key] })
	trash(d.attributes, r.attributes, func(_ string, a attribute) bool {
		_, ok := r.types[a.ComponentType]
		return ok
	})
}

// trash puts in the trash the entities of m that are not deleted, that held,
// the release's, lacks, and that is holds of.
func trash[C any](m entities[C], held map[string]C, is func(id string, c C) bool) {
	for id, e := range m {
		if _, ok := held[id]; !ok && !e.is.Trashed && is(id, e.is.Content) {
			e.is.Trashed = true
		}
	}
}

// freeSlugs gives the boards in the trash whose slugs boards outside it have
// new ones, as a board that is created with a name that another has gets one
// (package board), since no two boards of a project have one slug, in the
// trash or not.
func (d *draft) freeSlugs() {
	used := map[string]bool{}
	for _, b := range d.boards {
		if !b.is.Trashed {
			used[b.is.Content.Slug] = true
		}
	}
	others := d.boards.sorted(func(e *entity[board]) bool { return e.is.Trashed })
	var taken []string
	for _, id := range others {
		if s := d.boards[id].is.Content.Slug; used[s] {
			taken = append(taken, id)
		} else {
			used[s] = true
		}
	}
	for _, id := range taken {
		c := &d.boards[id].is.Content
		c.Slug = freeSlug(c.Slug, used)
		used[c.Slug] = true
	}
}

// freeSlug returns the slug base, or, if used has it, the first after it that
// used does not, as a board that is created with a name that another has gets.
func freeSlug(base string, used map[string]bool) string {
	s := base
	for n := 2; used[s]; n++ {
		s = slug.WithSuffix(base, fmt.Sprintf("-%d", n))
	}
	return s
}

// restoreFolders takes out of the trash the folders that what is out of the
// trash is in, a folder among them, as one that a redo restores, and every
// folder above those, as restoring one entity does (board.RestoreFolders), so
// that none outside the trash is in one that is there.
func (d *draft) restoreFolders() {
	restore := func(id string) {
		for f := d.folders[id]; f != nil; f = d.folders[f.is.Content.Parent] {
			f.is.Trashed = false
		}
	}
	for _, e := range d.folders {
		if !e.is.Trashed {
			restore(e.is.Content.Parent)
		}
	}
	for _, e := range d.boards {
		if !e.is.Trashed {
			restore(e.is.Content.Folder)
		}
	}
	for _, e := range d.variables {
		if !e.is.Trashed && (e.is.Content.Scope == published.ScopeGlobal || d.boards.live(e.is.Content.Board)) {
			restore(e.is.Content.Folder)
		}
	}
	for _, e := range d.components {
		if !e.is.Trashed {
			restore(e.is.Content.Folder)
		}
	}
}

// settleValues gives each component that the restoration sets the values of,
// which set says, and each of a type whose definitions change what their
// values are, those in the trash included, a value of each definition of its
// type, as every component has one of each definition outside the trash, and
// one of the definition's type of each that it has: its value as it is where the
// restoration sets it, which set says of the component, or where its
// definition has the type and the options that the value was set of; what
// value.Convert makes of it where the definition's type or options change, as
// a retype converts the values of the components in the trash too; and else
// the definition's default. It gives the components of a type whose
// definitions change what their values are a new revision, as a change of the
// type's definitions does.
func (d *draft) settleValues(set func(id string) bool) {
	byType := map[string][]string{}
	changed := map[string]bool{}
	for id, a := range d.attributes {
		was, is := a.was, a.is
		byType[is.Content.ComponentType] = append(byType[is.Content.ComponentType], id)
		if was.Trashed != is.Trashed || retyped(was.Content, is.Content) {
			changed[is.Content.ComponentType] = true
		}
	}
	for id, c := range d.components {
		if !set(id) && !changed[c.is.Content.ComponentType] {
			continue
		}
		var values map[string]value.Value
		give := func(a string, v value.Value) {
			if values == nil {
				values = maps.Clone(c.is.Content.Values)
				if values == nil {
					values = map[string]value.Value{}
				}
			}
			values[a] = v
		}
		for _, a := range byType[c.is.Content.ComponentType] {
			def := d.attributes[a]
			was, is := def.was.Content, def.is.Content
			v, ok := c.is.Content.Values[a]
			_, held := c.was.Content.Values[a]
			switch {
			case !ok && def.is.Trashed:
			case !ok:
				give(a, is.Default)
			case set(id) && valid(v, is):
			case held && retyped(was, is):
				converted, ok := value.Convert(c.was.Content.Values[a], was.Type, was.Options, is.Type, is.Options)
				if !ok {
					converted = is.Default
				}
				give(a, sameOr(v, converted, is.Type, is.Options...))
			case !valid(v, is):
				give(a, is.Default)
			}
		}
		if values != nil {
			c.is.Content.Values = values
		}
		if changed[c.is.Content.ComponentType] {
			c.touched = true
		}
	}
}

// retyped reports whether a definition that was was and is is holds values of
// another type, or of other options.
func retyped(was, is attribute) bool {
	return was.Type != is.Type || !slices.Equal(was.Options, is.Options)
}

// valid reports whether v is a value of the definition a.
func valid(v value.Value, a attribute) bool {
	_, problem := v.Read(a.Type, value.Checks{}, a.Options...)
	return problem == ""
}

// planEntry has the project's entry be r's, unless it is already, as an entry
// that names its board alone, and so its board's entry node, may be.
func (d *draft) planEntry(r *release) {
	boardID, nodeID := d.resolvedEntry()
	if boardID == r.entryBoard && nodeID == r.entryNode {
		return
	}
	d.is.Entry = project.ProjectEntry{}
	if r.entryNode != "" {
		d.is.Entry = project.ProjectEntry{BoardID: encode(ids.Board, r.entryBoard),
			NodeID: encode(ids.Node, r.entryNode)}
	}
}

// resolvedEntry returns the board and the node that the project's entry, as
// it is, starts the flow at once the restoration has left the boards as it
// does, as the serializer reads it (§6.5), or neither.
func (d *draft) resolvedEntry() (boardID, nodeID string) {
	e := d.is.Entry
	if e.NodeID != "" {
		n, err := uuidOf(e.NodeID)
		if err != nil || !d.nodeLive(n) {
			return "", ""
		}
		on := d.nodes[n].is.Content.Board
		if e.BoardID != "" {
			if b, err := uuidOf(e.BoardID); err != nil || b != on {
				return "", ""
			}
		}
		return on, n
	}
	b, err := uuidOf(e.BoardID)
	if err != nil || !d.boards.live(b) {
		return "", ""
	}
	if n := d.boards[b].is.Content.EntryNode; d.nodeLive(n) && d.nodes[n].is.Content.Board == b {
		return b, n
	}
	return "", ""
}

// encode returns the public ID of the UUID id, of the kind, or "" for "".
func encode(kind ids.Kind, id string) string {
	u, err := ids.ParseUUID(id)
	if err != nil {
		return ""
	}
	return ids.Encode(kind, u)
}
