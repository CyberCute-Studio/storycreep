package restoration

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/expression"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// The contents of the draft's entities: what a restoration may change of
// each, as the queries of restoration.sql read and write it, with the IDs of
// what an entity is of, and with the places and the folders that the
// restoration reads but leaves as they are. An ID is a UUID in its lowercase
// hyphenated form, as PostgreSQL writes it, and "" is none. A new field that
// the published format holds joins its content here, its read and its write
// there, and the plan of a restoration (plan.go), which
// TestRestoreGivesTheRelease checks.

type folder struct {
	Kind   string `json:"kind"`
	Parent string `json:"parent"`
	Order  string `json:"order"`
}

type board struct {
	Folder    string `json:"folder"`
	Order     string `json:"order"`
	Name      string `json:"name"`
	Slug      string `json:"slug"`
	EntryNode string `json:"entry_node"`
}

type node struct {
	Board string          `json:"board"`
	Type  string          `json:"type"`
	Kind  string          `json:"kind"`
	Title string          `json:"title"`
	Text  json.RawMessage `json:"text"`
	// Speaker and Cover are "" for none.
	Speaker string   `json:"speaker"`
	Cover   string   `json:"cover"`
	Tags    []string `json:"tags"`
	// X and Y are in hundredths of a unit, as serializer.Node's are.
	X           int64  `json:"x"`
	Y           int64  `json:"y"`
	IsEnding    bool   `json:"is_ending"`
	TargetBoard string `json:"target_board"`
	TargetNode  string `json:"target_node"`
	// OnEnter and OnExit are the sources of the node's scripts, nil for none,
	// as every expression's source here is.
	OnEnter *string `json:"on_enter,omitempty"`
	OnExit  *string `json:"on_exit,omitempty"`
}

type output struct {
	Board string `json:"board"`
	Node  string `json:"node"`
	Kind  string `json:"kind"`
	// Order is "" for a branch's else.
	Order     string  `json:"order"`
	Condition *string `json:"condition,omitempty"`
}

type connection struct {
	Board      string          `json:"board"`
	From       string          `json:"from"`
	FromOutput string          `json:"from_output"`
	To         string          `json:"to"`
	Order      string          `json:"order"`
	Label      json.RawMessage `json:"label"`
	Condition  *string         `json:"condition,omitempty"`
	OnTraverse *string         `json:"on_traverse,omitempty"`
}

type variable struct {
	Folder       string      `json:"folder"`
	Order        string      `json:"order"`
	Scope        string      `json:"scope"`
	Board        string      `json:"board"`
	Key          string      `json:"key"`
	Type         string      `json:"type"`
	Default      value.Value `json:"default"`
	Description  string      `json:"description"`
	ResetOnEnter bool        `json:"reset_on_enter"`
}

type componentType struct {
	Key  string `json:"key"`
	Name string `json:"name"`
}

type attribute struct {
	ComponentType string      `json:"component_type"`
	Order         string      `json:"order"`
	Key           string      `json:"key"`
	Name          string      `json:"name"`
	Type          string      `json:"type"`
	Options       []string    `json:"options"`
	Default       value.Value `json:"default"`
	Runtime       bool        `json:"runtime"`
}

type component struct {
	ComponentType string `json:"component_type"`
	Folder        string `json:"folder"`
	Order         string `json:"order"`
	Key           string `json:"key"`
	Name          string `json:"name"`
	Image         string `json:"image"`
	// Values are the component's values, by the UUIDs of the definitions
	// that they are of, which may be in the trash.
	Values map[string]value.Value `json:"values"`
}

// kept is what a restoration may change of an entity: whether it is in the
// trash itself, as its own deletion puts it, rather than with the board, the
// node, or the output that it is of, and its content.
type kept[C any] struct {
	Trashed bool `json:"trashed"`
	Content C    `json:"content"`
}

// entity is an entity of the draft: as it is, and as the restoration is to
// leave it, which starts as it is.
type entity[C any] struct {
	was, is kept[C]
	// added says that the restoration added the entity, which the project no
	// longer had, to the trash, to restore it from there.
	added bool
	// touched says that the entity has a new revision though the restoration
	// leaves it as it was, as a component whose type's definitions change.
	touched bool
}

// changes reports whether the restoration writes the entity.
func (e *entity[C]) changes() bool {
	return e.touched || !reflect.DeepEqual(e.was, e.is)
}

// entities are the draft's entities of a kind, by their UUIDs.
type entities[C any] map[string]*entity[C]

// live reports whether the restoration leaves the entity id, if the project
// has it, out of the trash itself.
func (m entities[C]) live(id string) bool {
	e := m[id]
	return e != nil && !e.is.Trashed
}

// sorted returns the UUIDs of the entities that f holds of, in order.
func (m entities[C]) sorted(f func(*entity[C]) bool) []string {
	var out []string
	for id, e := range m {
		if f(e) {
			out = append(out, id)
		}
	}
	slices.Sort(out)
	return out
}

// draft is a project's draft, with everything of its trash: what a
// restoration reads, and what it is to leave.
type draft struct {
	entry       project.ProjectEntry
	entryIs     project.ProjectEntry
	folders     entities[folder]
	boards      entities[board]
	nodes       entities[node]
	outputs     entities[output]
	connections entities[connection]
	variables   entities[variable]
	types       entities[componentType]
	attributes  entities[attribute]
	components  entities[component]
}

// nodeLive reports whether the restoration leaves the node id outside the
// trash, as live_node says it: neither deleted itself, nor of a board that
// is.
func (d *draft) nodeLive(id string) bool {
	return d.nodes.live(id) && d.boards.live(d.nodes[id].is.Content.Board)
}

// outputLive reports whether the restoration leaves the output id outside
// the trash.
func (d *draft) outputLive(id string) bool {
	return d.outputs.live(id) && d.nodeLive(d.outputs[id].is.Content.Node)
}

// connectionHeld reports whether the restoration leaves what the connection
// c is of, its board and its ends, outside the trash.
func (d *draft) connectionHeld(c connection) bool {
	return d.nodeLive(c.From) && d.nodeLive(c.To) && (c.FromOutput == "" || d.outputLive(c.FromOutput))
}

// read reads the draft of the batch's project.
func read(ctx context.Context, q *queries.Queries, ws, projectID pgtype.UUID) (*draft, error) {
	d := &draft{}
	row, err := q.ProjectAny(ctx, queries.ProjectAnyParams{WorkspaceID: ws, ID: projectID})
	if err != nil {
		return nil, fmt.Errorf("restoration: read the project: %w", err)
	}
	var settings struct {
		Entry project.ProjectEntry `json:"entry"`
	}
	if err := json.Unmarshal(row.Project.Settings, &settings); err != nil {
		return nil, fmt.Errorf("restoration: read the project's settings: %w", err)
	}
	d.entry, d.entryIs = settings.Entry, settings.Entry
	folders, err := q.DraftFolders(ctx, queries.DraftFoldersParams{WorkspaceID: ws, ProjectID: projectID})
	if d.folders, err = decodeRows[folder](folders, err, ids.Folder); err != nil {
		return nil, err
	}
	boards, err := q.DraftBoards(ctx, queries.DraftBoardsParams{WorkspaceID: ws, ProjectID: projectID})
	if d.boards, err = decodeRows[board](boards, err, ids.Board); err != nil {
		return nil, err
	}
	nodes, err := q.DraftNodes(ctx, queries.DraftNodesParams{WorkspaceID: ws, ProjectID: projectID})
	if d.nodes, err = decodeRows[node](nodes, err, ids.Node); err != nil {
		return nil, err
	}
	outputs, err := q.DraftOutputs(ctx, queries.DraftOutputsParams{WorkspaceID: ws, ProjectID: projectID})
	if d.outputs, err = decodeRows[output](outputs, err, ids.BranchOutput); err != nil {
		return nil, err
	}
	connections, err := q.DraftConnections(ctx, queries.DraftConnectionsParams{WorkspaceID: ws, ProjectID: projectID})
	if d.connections, err = decodeRows[connection](connections, err, ids.Connection); err != nil {
		return nil, err
	}
	variables, err := q.DraftVariables(ctx, queries.DraftVariablesParams{WorkspaceID: ws, ProjectID: projectID})
	if d.variables, err = decodeRows[variable](variables, err, ids.Variable); err != nil {
		return nil, err
	}
	types, err := q.DraftComponentTypes(ctx, queries.DraftComponentTypesParams{WorkspaceID: ws, ProjectID: projectID})
	if d.types, err = decodeRows[componentType](types, err, ids.ComponentType); err != nil {
		return nil, err
	}
	attributes, err := q.DraftAttributes(ctx, queries.DraftAttributesParams{WorkspaceID: ws, ProjectID: projectID})
	if d.attributes, err = decodeRows[attribute](attributes, err, ids.AttributeDef); err != nil {
		return nil, err
	}
	components, err := q.DraftComponents(ctx, queries.DraftComponentsParams{WorkspaceID: ws, ProjectID: projectID})
	if d.components, err = decodeRows[component](components, err, ids.Component); err != nil {
		return nil, err
	}
	return d, d.readExpressions(ctx, q, ws, projectID)
}

// row is a row of a read of restoration.sql, which sqlc gives each read a
// type of, all alike.
type row interface {
	queries.DraftFoldersRow | queries.DraftBoardsRow | queries.DraftNodesRow | queries.DraftOutputsRow |
		queries.DraftConnectionsRow | queries.DraftVariablesRow | queries.DraftComponentTypesRow |
		queries.DraftAttributesRow | queries.DraftComponentsRow
}

// decodeRows returns the entities of the kind of rows, which a read returned
// with err.
func decodeRows[C any, R row](rows []R, err error, kind ids.Kind) (entities[C], error) {
	if err != nil {
		return nil, fmt.Errorf("restoration: read the project's %ss: %w", kind, err)
	}
	m := make(entities[C], len(rows))
	for _, r := range rows {
		r := queries.DraftBoardsRow(r)
		e := &entity[C]{was: kept[C]{Trashed: r.Trashed}}
		if err := json.Unmarshal(r.Content, &e.was.Content); err != nil {
			return nil, fmt.Errorf("restoration: read the %s %s: %w", kind, ids.UUID(r.ID.Bytes), err)
		}
		e.is = e.was
		m[ids.UUID(r.ID.Bytes).String()] = e
	}
	return m, nil
}

// readExpressions reads the sources of the expressions of the draft's nodes,
// outputs, and connections.
func (d *draft) readExpressions(ctx context.Context, q *queries.Queries, ws, projectID pgtype.UUID) error {
	rows, err := q.DraftExpressions(ctx, queries.DraftExpressionsParams{WorkspaceID: ws, ProjectID: projectID})
	if err != nil {
		return fmt.Errorf("restoration: read the project's expressions: %w", err)
	}
	for _, r := range rows {
		source, field, set := r.Source, expression.Field(r.Field), false
		switch {
		case r.NodeID.Valid:
			if e := d.nodes[ids.UUID(r.NodeID.Bytes).String()]; e != nil {
				set = put(e, &source, field, map[expression.Field]func(*node) **string{
					expression.OnEnter: func(n *node) **string { return &n.OnEnter },
					expression.OnExit:  func(n *node) **string { return &n.OnExit }})
			}
		case r.ConnectionID.Valid:
			if e := d.connections[ids.UUID(r.ConnectionID.Bytes).String()]; e != nil {
				set = put(e, &source, field, map[expression.Field]func(*connection) **string{
					expression.Condition:  func(c *connection) **string { return &c.Condition },
					expression.OnTraverse: func(c *connection) **string { return &c.OnTraverse }})
			}
		case r.BranchOutputID.Valid:
			if e := d.outputs[ids.UUID(r.BranchOutputID.Bytes).String()]; e != nil {
				set = put(e, &source, field, map[expression.Field]func(*output) **string{
					expression.Condition: func(o *output) **string { return &o.Condition }})
			}
		}
		if !set {
			return fmt.Errorf("restoration: an expression of the field %s has the owner %s%s%s, which has no such field",
				r.Field, r.NodeID, r.ConnectionID, r.BranchOutputID)
		}
	}
	return nil
}

// put has the entity e be, and have been, one whose expression of the field
// has the source, and reports whether fields, the fields of its kind that hold
// an expression, has the field.
func put[C any](e *entity[C], source *string, field expression.Field, fields map[expression.Field]func(*C) **string) bool {
	at, ok := fields[field]
	if ok {
		*at(&e.was.Content), *at(&e.is.Content) = source, source
	}
	return ok
}

// uuidOf returns the UUID of id, an ID of the published format, in the form
// that the contents hold it in, or "" for "".
func uuidOf(id string) (string, error) {
	if id == "" {
		return "", nil
	}
	_, u, err := ids.DecodeAny(id)
	if err != nil {
		return "", fmt.Errorf("restoration: read the ID %q of the release: %w", id, err)
	}
	return u.String(), nil
}

// column returns the UUID id, as a column.
func column(id string) pgtype.UUID {
	u, err := ids.ParseUUID(id)
	return pgtype.UUID{Bytes: u, Valid: err == nil}
}

// columns returns the UUIDs list, as columns.
func columns(list []string) []pgtype.UUID {
	out := make([]pgtype.UUID, len(list))
	for i, id := range list {
		out[i] = column(id)
	}
	return out
}

// comparePlaces orders two siblings by the keys of their places, a and b,
// and those of the same key by their UUIDs, as every reader of them does.
func comparePlaces(a, aID, b, bID string) int {
	if c := strings.Compare(a, b); c != 0 {
		return c
	}
	return strings.Compare(aID, bID)
}
