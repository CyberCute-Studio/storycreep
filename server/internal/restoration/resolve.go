package restoration

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"slices"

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
// everything of the release that names it names it by.
func (w *writer) resolve(ctx context.Context, d *draft, files schemaversion.Files) (*release, error) {
	r, err := readRelease(files)
	if err != nil {
		return nil, err
	}
	fresh := map[string]string{}
	of := func(id string) string {
		if f, ok := fresh[id]; ok {
			return f
		}
		return id
	}
	params := struct{ ws, project, by pgtype.UUID }{w.ws, w.project, w.by}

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
			ProjectID: params.project, CreatedBy: params.by, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.nodes, r.nodes, ids.Node, fresh, func(was, n node) bool {
		return was.Board == n.Board && was.Type == n.Type
	}, func(n node) node {
		n.Board = of(n.Board)
		return n
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedNodes(ctx, queries.AddTrashedNodesParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.outputs, r.outputs, ids.BranchOutput, fresh, func(was, o output) bool {
		return was.Node == o.Node
	}, func(o output) output {
		o.Board, o.Node = of(o.Board), of(o.Node)
		if o.Kind != published.OutputElse {
			o.Order = orderkey.First
		}
		return o
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedOutputs(ctx, queries.AddTrashedOutputsParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.connections, r.connections, ids.Connection, fresh, func(was, c connection) bool {
		return was.Board == c.Board
	}, func(c connection) connection {
		c.Board, c.From, c.FromOutput, c.To = of(c.Board), of(c.From), of(c.FromOutput), of(c.To)
		c.Order = orderkey.First
		return c
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedConnections(ctx, queries.AddTrashedConnectionsParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.variables, r.variables, ids.Variable, fresh, func(variable, variable) bool { return true },
		func(v variable) variable {
			v.Board, v.Order = of(v.Board), next("variable")
			return v
		}, func(rows []byte) ([]pgtype.UUID, error) {
			return w.q.AddTrashedVariables(ctx, queries.AddTrashedVariablesParams{WorkspaceID: params.ws,
				ProjectID: params.project, CreatedBy: params.by, Rows: rows})
		}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.types, r.types, ids.ComponentType, fresh, func(componentType, componentType) bool {
		return true
	}, func(t componentType) componentType { return t }, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedComponentTypes(ctx, queries.AddTrashedComponentTypesParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.attributes, r.attributes, ids.AttributeDef, fresh, func(was, a attribute) bool {
		return was.ComponentType == a.ComponentType
	}, func(a attribute) attribute {
		a.ComponentType, a.Order = of(a.ComponentType), orderkey.First
		return a
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedAttributes(ctx, queries.AddTrashedAttributesParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if err := add(ctx, d.components, r.components, ids.Component, fresh, func(was, c component) bool {
		return was.ComponentType == c.ComponentType
	}, func(c component) component {
		c.ComponentType, c.Order, c.Values = of(c.ComponentType), next("component"), map[string]value.Value{}
		return c
	}, func(rows []byte) ([]pgtype.UUID, error) {
		return w.q.AddTrashedComponents(ctx, queries.AddTrashedComponentsParams{WorkspaceID: params.ws,
			ProjectID: params.project, CreatedBy: params.by, Rows: rows})
	}); err != nil {
		return nil, err
	}
	if len(fresh) == 0 {
		return r, nil
	}
	table := make(map[ids.UUID]ids.UUID, len(fresh))
	for id, f := range fresh {
		table[column(id).Bytes] = column(f).Bytes
	}
	if files, err = authoring.RewriteRelease(files, table); err != nil {
		return nil, fmt.Errorf("restoration: give the release's entities new IDs: %w", err)
	}
	return readRelease(files)
}

// add adds to the project's trash, and to m, the entities of the kind that
// held, the release's, holds and that m lacks, or has another of its ID,
// which fits says of the one that it has and the release's, whose IDs of what
// they are of are those of m, as of the entities that it adds first. blank
// returns the content that an entity is added with, and insert adds rows of
// them and returns the UUIDs of those whose IDs nothing had. The others are
// given new IDs, which fresh keeps by the release's.
func add[C any](ctx context.Context, m entities[C], held map[string]C, kind ids.Kind, fresh map[string]string,
	fits func(was, held C) bool, blank func(C) C, insert func(rows []byte) ([]pgtype.UUID, error)) error {
	var missing []item[C]
	// from are the release's IDs of the entities added.
	from := map[string]string{}
	renew := func(id string) string {
		f := ids.New().String()
		fresh[id], from[f] = f, id
		return f
	}
	for _, id := range slices.Sorted(maps.Keys(held)) {
		e, c := m[id], blank(held[id])
		switch {
		case e == nil:
			from[id] = id
			missing = append(missing, item[C]{ID: id, kept: kept[C]{Trashed: true, Content: c}})
		case !fits(e.was.Content, c):
			missing = append(missing, item[C]{ID: renew(id), kept: kept[C]{Trashed: true, Content: c}})
		}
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
