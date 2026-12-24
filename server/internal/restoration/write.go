package restoration

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/expression"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/published"
	"github.com/CyberCute-Studio/storycreep/server/internal/usage"
)

// writer writes what a restoration, or its undo, changes of the draft, as
// the changes of the command that applies.
type writer struct {
	tx              *commands.Tx
	q               *queries.Queries
	ws, project, by pgtype.UUID
}

func newWriter(tx *commands.Tx) *writer {
	return &writer{tx: tx, q: queries.New(tx), ws: nullUUID(tx.WorkspaceID()), project: nullUUID(tx.ProjectID()),
		by: nullUUID(tx.Actor().UserID)}
}

// nullUUID returns id as a uuid column, null if id is zero.
func nullUUID(id ids.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: id, Valid: id != (ids.UUID{})}
}

// projectContent is what a restoration may change of the project itself, as
// the project's settings hold it: its entry, and the host functions that it
// declares, sorted by name, which one that a server of before a project
// declared any kept does not hold, as the project declared none.
type projectContent struct {
	Entry     project.ProjectEntry   `json:"entry"`
	Functions []project.HostFunction `json:"functions,omitempty"`
}

// same reports whether c and o are the same content.
func (c projectContent) same(o projectContent) bool {
	return c.Entry == o.Entry && project.SameFunctions(c.Functions, o.Functions)
}

// write writes every change of d, reports each (commands.Tx.Changed), and
// keeps what it replaces, by the ID of the command that applies, for the
// command's undo (undo). What the changes leave to derive of the draft, as
// what its expressions compile to, the pipeline's derivations derive once the
// batch has applied, since they take a command of a type that they do not
// know to change everything of what it changes.
func (w *writer) write(ctx context.Context, d *draft) error {
	if err := w.dropGone(ctx, d); err != nil {
		return err
	}
	if err := w.keep(ctx, d); err != nil {
		return err
	}
	if err := w.freeNames(ctx, d); err != nil {
		return err
	}
	// What refers to another entity is written after it, as a node after its
	// speaker.
	if err := writeEntities(w, d.folders, ids.Folder, func(rows []byte) ([]queries.WriteDraftFoldersRow, error) {
		return w.q.WriteDraftFolders(ctx, queries.WriteDraftFoldersParams{UpdatedBy: w.by, WorkspaceID: w.ws,
			ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := writeEntities(w, d.boards, ids.Board, func(rows []byte) ([]queries.WriteDraftBoardsRow, error) {
		return w.q.WriteDraftBoards(ctx, queries.WriteDraftBoardsParams{UpdatedBy: w.by, WorkspaceID: w.ws,
			ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := writeEntities(w, d.types, ids.ComponentType, func(rows []byte) (
		[]queries.WriteDraftComponentTypesRow, error) {
		return w.q.WriteDraftComponentTypes(ctx, queries.WriteDraftComponentTypesParams{UpdatedBy: w.by,
			WorkspaceID: w.ws, ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := writeEntities(w, d.attributes, ids.AttributeDef, func(rows []byte) (
		[]queries.WriteDraftAttributesRow, error) {
		return w.q.WriteDraftAttributes(ctx, queries.WriteDraftAttributesParams{UpdatedBy: w.by, WorkspaceID: w.ws,
			ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := writeEntities(w, d.components, ids.Component, func(rows []byte) (
		[]queries.WriteDraftComponentsRow, error) {
		written, err := w.q.WriteDraftComponents(ctx, queries.WriteDraftComponentsParams{UpdatedBy: w.by,
			WorkspaceID: w.ws, ProjectID: w.project, Rows: rows})
		if err != nil {
			return nil, err
		}
		return written, w.q.WriteDraftValues(ctx, queries.WriteDraftValuesParams{WorkspaceID: w.ws,
			ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := writeEntities(w, d.nodes, ids.Node, func(rows []byte) ([]queries.WriteDraftNodesRow, error) {
		return w.q.WriteDraftNodes(ctx, queries.WriteDraftNodesParams{UpdatedBy: w.by, WorkspaceID: w.ws,
			ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := writeEntities(w, d.outputs, ids.BranchOutput, func(rows []byte) ([]queries.WriteDraftOutputsRow,
		error) {
		return w.q.WriteDraftOutputs(ctx, queries.WriteDraftOutputsParams{UpdatedBy: w.by, WorkspaceID: w.ws,
			ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := writeEntities(w, d.connections, ids.Connection, func(rows []byte) (
		[]queries.WriteDraftConnectionsRow, error) {
		return w.q.WriteDraftConnections(ctx, queries.WriteDraftConnectionsParams{UpdatedBy: w.by, WorkspaceID: w.ws,
			ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := writeEntities(w, d.variables, ids.Variable, func(rows []byte) ([]queries.WriteDraftVariablesRow,
		error) {
		return w.q.WriteDraftVariables(ctx, queries.WriteDraftVariablesParams{UpdatedBy: w.by, WorkspaceID: w.ws,
			ProjectID: w.project, Rows: rows})
	}); err != nil {
		return err
	}
	if err := w.writeExpressions(ctx, d); err != nil {
		return err
	}
	if !d.is.same(d.was) {
		content, err := json.Marshal(d.is)
		if err != nil {
			return fmt.Errorf("restoration: encode the project's content: %w", err)
		}
		rev, err := w.q.WriteDraftProject(ctx, queries.WriteDraftProjectParams{Content: content, UpdatedBy: w.by,
			WorkspaceID: w.ws, ID: w.project})
		if err != nil {
			return fmt.Errorf("restoration: write the project's content: %w", err)
		}
		if err := w.tx.Changed(ids.Project, w.tx.ProjectID(), rev); err != nil {
			return err
		}
	}
	boards, nodes := d.added()
	if err := w.tx.AddUsage(usage.Boards, boards); err != nil {
		return err
	}
	return w.tx.AddUsage(usage.Nodes, nodes)
}

// added returns how many more boards, and how many more nodes, are outside
// the trash once the restoration has written d than were before it, which the
// workspace's usage counts (FR-ENT-02).
func (d *draft) added() (boards, nodes int64) {
	of := func(live bool) int64 {
		if live {
			return 1
		}
		return 0
	}
	for _, b := range d.boards {
		boards += of(!b.is.Trashed) - of(!b.was.Trashed)
	}
	for _, n := range d.nodes {
		b := d.boards[n.is.Content.Board]
		nodes += of(!n.is.Trashed && !b.is.Trashed) - of(!n.was.Trashed && !b.was.Trashed)
	}
	return boards, nodes
}

// writeEntities writes the entities of m that change, with write, which
// returns their new revisions, and reports each change.
func writeEntities[C any, R revision](w *writer, m entities[C], kind ids.Kind,
	write func(rows []byte) ([]R, error)) error {
	return inChunks(m.changed(), func(rows []byte, items []item[C]) error {
		written, err := write(rows)
		if err != nil {
			return fmt.Errorf("restoration: write the %ss: %w", kind, err)
		}
		if len(written) != len(items) {
			return fmt.Errorf("restoration: writing %d %ss wrote %d", len(items), kind, len(written))
		}
		revs := make(map[string]int64, len(written))
		for _, r := range written {
			r := queries.WriteDraftBoardsRow(r)
			revs[ids.UUID(r.ID.Bytes).String()] = r.Rev
		}
		for _, it := range items {
			if err := w.tx.Changed(kind, column(it.ID).Bytes, revs[it.ID]); err != nil {
				return err
			}
		}
		return nil
	})
}

// revision is a row of a write of restoration.sql, which sqlc gives each
// write a type of, all alike.
type revision interface {
	queries.WriteDraftFoldersRow | queries.WriteDraftBoardsRow | queries.WriteDraftNodesRow |
		queries.WriteDraftOutputsRow | queries.WriteDraftConnectionsRow | queries.WriteDraftVariablesRow |
		queries.WriteDraftComponentTypesRow | queries.WriteDraftAttributesRow | queries.WriteDraftComponentsRow
}

// changed returns the entities of m that the restoration writes, as it is to
// leave them, in the order of their UUIDs.
func (m entities[C]) changed() []item[C] {
	list := m.sorted((*entity[C]).changes)
	out := make([]item[C], len(list))
	for i, id := range list {
		out[i] = item[C]{ID: id, kept: m[id].is}
	}
	return out
}

// writeExpressions writes the sources of the expressions of the nodes, the
// outputs, and the connections whose sources change, which the pipeline's
// derivation compiles.
func (w *writer) writeExpressions(ctx context.Context, d *draft) error {
	owner := func(kind ids.Kind, id, board string) expression.Owner {
		return expression.Owner{Kind: kind, ID: column(id), Board: column(board)}
	}
	var nodes, outputs, connections []expression.OwnerSources
	for _, it := range d.nodes.changed() {
		was, is := d.nodes[it.ID].was.Content, it.Content
		if d.nodes[it.ID].added || !same(was.OnEnter, is.OnEnter) || !same(was.OnExit, is.OnExit) {
			nodes = append(nodes, expression.OwnerSources{Owner: owner(ids.Node, it.ID, is.Board),
				Sources: map[expression.Field]*string{expression.OnEnter: is.OnEnter, expression.OnExit: is.OnExit}})
		}
	}
	for _, it := range d.outputs.changed() {
		was, is := d.outputs[it.ID].was.Content, it.Content
		if d.outputs[it.ID].added || !same(was.Condition, is.Condition) {
			outputs = append(outputs, expression.OwnerSources{Owner: owner(ids.BranchOutput, it.ID, is.Board),
				Sources: map[expression.Field]*string{expression.Condition: is.Condition}})
		}
	}
	for _, it := range d.connections.changed() {
		was, is := d.connections[it.ID].was.Content, it.Content
		if d.connections[it.ID].added || !same(was.Condition, is.Condition) || !same(was.OnTraverse, is.OnTraverse) {
			connections = append(connections, expression.OwnerSources{Owner: owner(ids.Connection, it.ID, is.Board),
				Sources: map[expression.Field]*string{expression.Condition: is.Condition,
					expression.OnTraverse: is.OnTraverse}})
		}
	}
	for _, k := range []struct {
		kind   ids.Kind
		owners []expression.OwnerSources
	}{{ids.Node, nodes}, {ids.BranchOutput, outputs}, {ids.Connection, connections}} {
		for owners := range slices.Chunk(k.owners, chunkRows) {
			if err := expression.SetAll(ctx, w.tx, k.kind, owners); err != nil {
				return err
			}
		}
	}
	return nil
}

// same reports whether two sources are the same, or both none.
func same(a, b *string) bool {
	return a == b || a != nil && b != nil && *a == *b
}

// freeNames takes what the restoration changes out of the way of itself: no
// two boards of a project may have one slug, nor two variables, component
// types, definitions of a type, or components outside the trash one key, at
// any moment, while the restoration may give one what another has, as where
// two swapped them. Each whose slug or key changes, or that goes to the
// trash, gives its own up first.
func (w *writer) freeNames(ctx context.Context, d *draft) error {
	if list := d.boards.sorted(func(e *entity[board]) bool {
		return e.was.Content.Slug != e.is.Content.Slug
	}); len(list) > 0 {
		if err := w.q.FreeBoardSlugs(ctx, queries.FreeBoardSlugsParams{WorkspaceID: w.ws, ProjectID: w.project,
			Ids: columns(list)}); err != nil {
			return fmt.Errorf("restoration: free the boards' slugs: %w", err)
		}
	}
	if list := d.variables.sorted(func(e *entity[variable]) bool {
		return !e.was.Trashed && (e.is.Trashed || e.was.Content.Key != e.is.Content.Key ||
			e.was.Content.Scope != e.is.Content.Scope || e.was.Content.Board != e.is.Content.Board)
	}); len(list) > 0 {
		if err := w.q.FreeVariableKeys(ctx, queries.FreeVariableKeysParams{WorkspaceID: w.ws, ProjectID: w.project,
			Ids: columns(list)}); err != nil {
			return fmt.Errorf("restoration: free the variables' keys: %w", err)
		}
	}
	if list := d.types.sorted(func(e *entity[componentType]) bool {
		return !e.was.Trashed && (e.is.Trashed || e.was.Content.Key != e.is.Content.Key)
	}); len(list) > 0 {
		if err := w.q.FreeComponentTypeKeys(ctx, queries.FreeComponentTypeKeysParams{WorkspaceID: w.ws,
			ProjectID: w.project, Ids: columns(list)}); err != nil {
			return fmt.Errorf("restoration: free the component types' keys: %w", err)
		}
	}
	if list := d.attributes.sorted(func(e *entity[attribute]) bool {
		return !e.was.Trashed && (e.is.Trashed || e.was.Content.Key != e.is.Content.Key)
	}); len(list) > 0 {
		if err := w.q.FreeAttributeKeys(ctx, queries.FreeAttributeKeysParams{WorkspaceID: w.ws, ProjectID: w.project,
			Ids: columns(list)}); err != nil {
			return fmt.Errorf("restoration: free the attribute definitions' keys: %w", err)
		}
	}
	if list := d.components.sorted(func(e *entity[component]) bool {
		return !e.was.Trashed && (e.is.Trashed || e.was.Content.Key != e.is.Content.Key)
	}); len(list) > 0 {
		if err := w.q.FreeComponentKeys(ctx, queries.FreeComponentKeysParams{WorkspaceID: w.ws, ProjectID: w.project,
			Ids: columns(list)}); err != nil {
			return fmt.Errorf("restoration: free the components' keys: %w", err)
		}
	}
	return nil
}

// dropGone leaves out of what the restoration writes the covers and the
// images that the project no longer has, and the speakers that the trash was
// purged of, as the purge leaves them out of what refers to them.
func (w *writer) dropGone(ctx context.Context, d *draft) error {
	var assets []string
	for _, e := range d.nodes {
		if e.changes() && e.is.Content.Cover != "" {
			assets = append(assets, e.is.Content.Cover)
		}
	}
	for _, e := range d.components {
		if e.changes() && e.is.Content.Image != "" {
			assets = append(assets, e.is.Content.Image)
		}
	}
	has := map[string]bool{}
	if len(assets) > 0 {
		slices.Sort(assets)
		rows, err := w.q.DraftAssets(ctx, queries.DraftAssetsParams{WorkspaceID: w.ws, ProjectID: w.project,
			Ids: columns(slices.Compact(assets))})
		if err != nil {
			return fmt.Errorf("restoration: read the project's assets: %w", err)
		}
		for _, u := range rows {
			has[ids.UUID(u.Bytes).String()] = true
		}
	}
	for _, e := range d.nodes {
		if !e.changes() {
			continue
		}
		if !has[e.is.Content.Cover] {
			e.is.Content.Cover = ""
		}
		if d.components[e.is.Content.Speaker] == nil {
			e.is.Content.Speaker = ""
		}
	}
	for _, e := range d.components {
		if e.changes() && !has[e.is.Content.Image] {
			e.is.Content.Image = ""
		}
	}
	return nil
}

// keep keeps what the restoration replaces of each entity that it changes,
// for its undo, by the ID of the command that applies: whether it was in the
// trash, and its content. An entity that the restoration adds is kept as one
// that was in the trash with the content that it is given, where the undo
// leaves it, as the undo of a creation does, for the redo to restore; but one
// that is of another that the restoration adds, as a node of a board, is not,
// so that it is in the trash with that alone, and comes back with it. One
// that is of what the project had in its trash is kept, so that what comes
// back from there once the restoration is undone is what went there. A board
// that the restoration adds is kept with a slug that no board had before it,
// since the undo gives each of those back its own.
func (w *writer) keep(ctx context.Context, d *draft) error {
	if !d.is.same(d.was) {
		if err := keepAll(ctx, w, ids.Project, []item[projectContent]{{ID: w.tx.ProjectID().String(),
			kept: kept[projectContent]{Content: d.was}}}); err != nil {
			return err
		}
	}
	if err := keepEntities(ctx, w, ids.Folder, d.folders, func(f folder) (folder, bool) {
		return f, true
	}); err != nil {
		return err
	}
	slugs := map[string]bool{}
	for _, e := range d.boards {
		if !e.added {
			slugs[e.was.Content.Slug] = true
		}
	}
	if err := keepEntities(ctx, w, ids.Board, d.boards, func(b board) (board, bool) {
		b.Slug = freeSlug(b.Slug, slugs)
		slugs[b.Slug] = true
		return b, true
	}); err != nil {
		return err
	}
	if err := keepEntities(ctx, w, ids.Node, d.nodes, func(n node) (node, bool) {
		return n, !d.boards[n.Board].added
	}); err != nil {
		return err
	}
	if err := keepEntities(ctx, w, ids.BranchOutput, d.outputs, func(o output) (output, bool) {
		return o, !d.nodes[o.Node].added
	}); err != nil {
		return err
	}
	if err := keepEntities(ctx, w, ids.Connection, d.connections, func(c connection) (connection, bool) {
		return c, !d.nodes[c.From].added && !d.nodes[c.To].added &&
			(c.FromOutput == "" || !d.outputs[c.FromOutput].added)
	}); err != nil {
		return err
	}
	if err := keepEntities(ctx, w, ids.Variable, d.variables, func(v variable) (variable, bool) {
		return v, v.Scope == published.ScopeGlobal || !d.boards[v.Board].added
	}); err != nil {
		return err
	}
	if err := keepEntities(ctx, w, ids.ComponentType, d.types, func(t componentType) (componentType, bool) {
		return t, true
	}); err != nil {
		return err
	}
	if err := keepEntities(ctx, w, ids.AttributeDef, d.attributes, func(a attribute) (attribute, bool) {
		return a, !d.types[a.ComponentType].added
	}); err != nil {
		return err
	}
	return keepEntities(ctx, w, ids.Component, d.components, func(c component) (component, bool) { return c, true })
}

// keepEntities keeps what the restoration replaces of the entities of m, as
// keep says. trashed returns, of the content that the restoration adds an
// entity with, the one that the undo leaves it with in the trash, and whether
// it was there by itself, rather than with what it is of.
func keepEntities[C any](ctx context.Context, w *writer, kind ids.Kind, m entities[C],
	trashed func(C) (C, bool)) error {
	var items []item[C]
	for _, it := range m.changed() {
		if e := m[it.ID]; !e.added {
			// One that has a new revision alone has nothing to undo.
			if !reflect.DeepEqual(e.was, e.is) {
				items = append(items, item[C]{ID: it.ID, kept: e.was})
			}
		} else if c, ok := trashed(it.Content); ok {
			items = append(items, item[C]{ID: it.ID, kept: kept[C]{Trashed: true, Content: c}})
		}
	}
	return keepAll(ctx, w, kind, items)
}

// keepAll keeps items, of the kind, as what the command that applies
// replaced.
func keepAll[C any](ctx context.Context, w *writer, kind ids.Kind, items []item[C]) error {
	return inChunks(items, func(rows []byte, _ []item[C]) error {
		if err := w.q.InsertDraftRestoration(ctx, queries.InsertDraftRestorationParams{WorkspaceID: w.ws,
			ProjectID: w.project, CommandID: nullUUID(w.tx.CommandID()), EntityKind: kind.String(),
			Rows: rows}); err != nil {
			return fmt.Errorf("restoration: keep what the restoration replaces: %w", err)
		}
		return nil
	})
}
