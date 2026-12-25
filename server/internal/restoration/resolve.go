package restoration

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/authoring"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/orderkey"
	"github.com/CyberCute-Studio/storycreep/server/internal/published"
	"github.com/CyberCute-Studio/storycreep/server/internal/schemaversion"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// resolve returns what files, a snapshot's, hold of the draft d, and has the
// project, and d, have each entity of it: one that the project no longer has,
// as the trash was purged of it, is added to the trash, with its ID, from
// which the restoration restores it as it does any other. An ID that is no
// longer the entity's, as one that a client gave another entity once the
// trash was purged of it, or that an entity of another project has, is not
// taken from what has it (PRD §5.2): the entity is added with a new ID, which
// everything of the release that names it names it by. What it adds starts at
// a revision that no earlier entity of its ID had, so that an undo, or an edit
// made offline, from before the purge is refused, as for any change since,
// rather than applied to what is restored (FR-EDIT-08 AC4).
func (w *writer) resolve(ctx context.Context, d *draft, files schemaversion.Files) (*release, error) {
	r, err := readRelease(files)
	if err != nil {
		return nil, err
	}
	if err := r.checkLimits(); err != nil {
		return nil, err
	}
	fresh := renewals{}
	params := struct{ ws, project, by pgtype.UUID }{w.ws, w.project, w.by}
	// A change adds one to its entity's revision, which so never reaches the
	// milliseconds since 1970, nor, of one that was added so before, those of
	// now, unless the clock was set back since: it is another then all the
	// same, which is what an undo that expects one of them is refused for.
	rev := time.Now().UnixMilli()

	// The boards, the variables, and the components that it adds go after the
	// others of the top level, in the order of their IDs, since the format
	// holds neither their places nor their folders.
	last := map[string]string{}
	at := func(kind, folder, order string) {
		if folder == "" {
			last[kind] = max(last[kind], order)
		}
	}
	for _, e := range d.folders {
		at(e.was.Content.Kind, e.was.Content.Parent, e.was.Content.Order)
	}
	for _, e := range d.boards {
		at("board", e.was.Content.Folder, e.was.Content.Order)
	}
	for _, e := range d.variables {
		at("variable", e.was.Content.Folder, e.was.Content.Order)
	}
	for _, e := range d.components {
		at("component", e.was.Content.Folder, e.was.Content.Order)
	}
	next := func(kind string) string {
		// A place whose key can grow no longer is shared, as two siblings may
		// share one, and their IDs order them.
		if key, ok := orderkey.After(last[kind]); ok {
			last[kind] = key
		}
		return last[kind]
	}

	always := func(board, board) bool { return true }
	if err := add(ctx, d.boards, r.boards, ids.Board, fresh, always, func(b board) board {
		b.Order, b.EntryNode = next("board"), ""
		return b
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedBoards(ctx, queries.AddTrashedBoardsParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rev: rev, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.nodes, r.nodes, ids.Node, fresh, func(was, n node) bool {
		return was.Board == fresh.of(ids.Board, n.Board) && was.Type == n.Type
	}, func(n node) node {
		n.Board = fresh.of(ids.Board, n.Board)
		return n
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedNodes(ctx, queries.AddTrashedNodesParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rev: rev, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.outputs, r.outputs, ids.BranchOutput, fresh, func(was, o output) bool {
		return was.Node == fresh.of(ids.Node, o.Node)
	}, func(o output) output {
		o.Board, o.Node = fresh.of(ids.Board, o.Board), fresh.of(ids.Node, o.Node)
		if o.Kind != published.OutputElse {
			o.Order = orderkey.First
		}
		return o
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedOutputs(ctx, queries.AddTrashedOutputsParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rev: rev, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.connections, r.connections, ids.Connection, fresh, func(was, c connection) bool {
		return was.Board == fresh.of(ids.Board, c.Board)
	}, func(c connection) connection {
		c.Board, c.From, c.To = fresh.of(ids.Board, c.Board), fresh.of(ids.Node, c.From), fresh.of(ids.Node, c.To)
		c.FromOutput, c.Order = fresh.of(ids.BranchOutput, c.FromOutput), orderkey.First
		return c
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedConnections(ctx, queries.AddTrashedConnectionsParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rev: rev, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.variables, r.variables, ids.Variable, fresh, func(variable, variable) bool { return true },
		func(v variable) variable {
			v.Board, v.Order = fresh.of(ids.Board, v.Board), next("variable")
			return v
		}, func(rows []byte) ([]pgtype.UUID, error) {
			return w.q.AddTrashedVariables(ctx, queries.AddTrashedVariablesParams{WorkspaceID: params.ws,
				ProjectID: params.project, CreatedBy: params.by, Rev: rev, Rows: rows})
		}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.types, r.types, ids.ComponentType, fresh, func(componentType, componentType) bool {
		return true
	}, func(t componentType) componentType { return t }, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedComponentTypes(ctx, queries.AddTrashedComponentTypesParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rev: rev, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.attributes, r.attributes, ids.AttributeDef, fresh, func(was, a attribute) bool {
		return was.ComponentType == fresh.of(ids.ComponentType, a.ComponentType)
	}, func(a attribute) attribute {
		a.ComponentType, a.Order = fresh.of(ids.ComponentType, a.ComponentType), orderkey.First
		return a
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedAttributes(ctx, queries.AddTrashedAttributesParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rev: rev, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.components, r.components, ids.Component, fresh, func(was, c component) bool {
		return was.ComponentType == fresh.of(ids.ComponentType, c.ComponentType)
	}, func(c component) component {
		c.ComponentType, c.Order = fresh.of(ids.ComponentType, c.ComponentType), next("component")
		c.Values = map[string]value.Value{}
		return c
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedComponents(ctx, queries.AddTrashedComponentsParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rev: rev, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if len(fresh) == 0 {
		return r, nil
	}
	if files, err = authoring.RewriteRelease(files, func(kind ids.Kind, id ids.UUID) (ids.UUID, bool) {
		f, ok := fresh[entityID{kind, id.String()}]
		return column(f).Bytes, ok
	}); err != nil {
		return nil, fmt.Errorf("restoration: give the release's entities new IDs: %w", err)
	}
	return readRelease(files)
}

// entityID names an entity of the release by its kind and its UUID, as an
// entity of another kind may have the same UUID (PRD §5.2).
type entityID struct {
	kind ids.Kind
	id   string
}

// renewals are the new UUIDs of the entities of the release that are given
// ones, by those that the release has of them.
type renewals map[entityID]string

// of returns the UUID that the draft has the release's entity id of the kind
// by, or "" for "".
func (r renewals) of(kind ids.Kind, id string) string {
	if f, ok := r[entityID{kind, id}]; ok {
		return f
	}
	return id
}

// add adds to the project's trash, and to m, each entity of the kind that
// held, the release's, holds and that m does not have: m has none of its ID,
// or another one, as a node of another board, as fits says of the one that m
// has and the release's. blank returns the content that an entity is added
// with, which names what it is of by the ID that the draft has it by, as what
// was added before it, and insert adds rows of them and returns the UUIDs of
// those whose IDs nothing had. The others are given new IDs, which fresh
// keeps.
func add[C any](ctx context.Context, m entities[C], held map[string]C, kind ids.Kind, fresh renewals,
	fits func(was, held C) bool, blank func(C) C, insert func(rows []byte) ([]pgtype.UUID, error)) error {
	var missing []item[C]
	// from are the release's IDs of the entities added.
	from := map[string]string{}
	renew := func(id string) string {
		f := ids.New().String()
		fresh[entityID{kind, id}], from[f] = f, id
		return f
	}
	for _, id := range slices.Sorted(maps.Keys(held)) {
		e := m[id]
		if e != nil && fits(e.was.Content, held[id]) {
			continue
		}
		it := item[C]{ID: id, kept: kept[C]{Trashed: true, Content: blank(held[id])}}
		if e == nil {
			from[id] = id
		} else {
			it.ID = renew(id)
		}
		missing = append(missing, it)
	}
	for len(missing) > 0 {
		added := map[string]bool{}
		if err := inChunks(missing, func(rows []byte, _ []item[C]) error {
			done, err := insert(rows)
			if err != nil {
				return fmt.Errorf("restoration: add the release's %ss: %w", kind, err)
			}
			for _, u := range done {
				added[ids.UUID(u.Bytes).String()] = true
			}
			return ctx.Err()
		}); err != nil {
			return err
		}
		var taken []item[C]
		for _, it := range missing {
			if !added[it.ID] {
				it.ID = renew(from[it.ID])
				taken = append(taken, it)
				continue
			}
			m[it.ID] = &entity[C]{was: it.kept, is: it.kept, added: true}
		}
		missing = taken
	}
	return nil
}

// item is an entity as the writes of restoration.sql take it.
type item[C any] struct {
	ID string `json:"id"`
	kept[C]
}

// The most entities, and the most bytes of them, that one statement writes,
// but that it writes one at least, so that no parameter nears what PostgreSQL
// takes.
const (
	chunkRows  = 2000
	chunkBytes = 8 << 20
)

// inChunks calls write with items as JSON arrays, in their order, each of at
// most chunkRows of them and chunkBytes, with those of the array.
func inChunks[C any](items []item[C], write func(rows []byte, items []item[C]) error) error {
	for from := 0; from < len(items); {
		buf := []byte{'['}
		to := from
		for ; to < len(items) && to-from < chunkRows; to++ {
			data, err := json.Marshal(items[to])
			if err != nil {
				return fmt.Errorf("restoration: encode the entity %s: %w", items[to].ID, err)
			}
			if to > from {
				if len(buf)+len(data) > chunkBytes {
					break
				}
				buf = append(buf, ',')
			}
			buf = append(buf, data...)
		}
		if err := write(append(buf, ']'), items[from:to]); err != nil {
			return err
		}
		from = to
	}
	return nil
}
