package restoration

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"unicode/utf8"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	components "github.com/CyberCute-Studio/storycreep/server/internal/component"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/published"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
	"github.com/CyberCute-Studio/storycreep/server/internal/schemaversion"
	"github.com/CyberCute-Studio/storycreep/server/internal/serializer"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// release is what a snapshot's files hold of the draft: each entity, by its
// UUID, with its content but for what the published format does not hold of
// it, its folder and its place among the boards, the variables, or the
// components, which are "" here. The places of what the format orders, a
// branch's outputs, a port's connections, and a type's definitions, are in
// the lists of siblings, each in its order.
type release struct {
	entryBoard, entryNode string
	functions             []project.HostFunction
	boards                map[string]board
	nodes                 map[string]node
	outputs               map[string]output
	connections           map[string]connection
	variables             map[string]variable
	types                 map[string]componentType
	attributes            map[string]attribute
	components            map[string]component
	// outputOrder, connectionOrder, and attributeOrder are the siblings that
	// have an order, each list in its order.
	outputOrder, connectionOrder, attributeOrder [][]string
}

// noText is an empty rich-text document, as the server stores one.
var noText = json.RawMessage(`{"content":[{"type":"paragraph"}],"type":"doc"}`)

// holdsNUL reports whether a string of the JSON document data holds a NUL
// character, which JSON writes as an escape alone, and which neither a text
// column nor a jsonb one takes.
func holdsNUL(data []byte) bool {
	for i := 0; i < len(data); i++ {
		if data[i] != '\\' {
			continue
		}
		// What a backslash escapes, as another backslash, escapes nothing.
		i++
		if bytes.HasPrefix(data[i:], []byte("u0000")) {
			return true
		}
	}
	return false
}

// readRelease returns what files, a snapshot's at the version of package
// published's types, hold of the draft.
func readRelease(files schemaversion.Files) (*release, error) {
	r := &release{boards: map[string]board{}, nodes: map[string]node{}, outputs: map[string]output{},
		connections: map[string]connection{}, variables: map[string]variable{}, types: map[string]componentType{},
		attributes: map[string]attribute{}, components: map[string]component{}}
	decode := func(path string, v any) error {
		data, ok := files[path]
		if !ok {
			return fmt.Errorf("restoration: the release has no file %s", path)
		}
		if err := published.Decode(data, v); err != nil {
			return fmt.Errorf("restoration: read the release's %s: %w", path, err)
		}
		return nil
	}
	// The format's IDs are checked as they are read, and the first that is
	// none fails the whole: a build, and an import, validate a snapshot's
	// files before they store them.
	var failed error
	id := func(s string) string {
		u, err := uuidOf(s)
		if err != nil && failed == nil {
			failed = err
		}
		return u
	}
	doc := func(segs richtext.Segments) json.RawMessage {
		data, err := document(segs)
		if err != nil && failed == nil {
			failed = err
		}
		return data
	}

	var settings published.Settings
	if err := decode(published.SettingsPath, &settings); err != nil {
		return nil, err
	}
	if e := settings.Entry; e != nil {
		r.entryBoard, r.entryNode = id(e.BoardID), id(e.NodeID)
	}
	r.functions = serializer.ProjectFunctions(settings.Functions)
	var m published.Manifest
	if err := decode(published.ManifestPath, &m); err != nil {
		return nil, err
	}
	for _, b := range m.Boards {
		var f published.Board
		if err := decode(b.File, &f); err != nil {
			return nil, err
		}
		boardID := id(b.ID)
		r.boards[boardID] = board{Name: b.Name, Slug: b.Slug, EntryNode: id(b.EntryNodeID)}
		for _, n := range f.Nodes {
			if err := r.addNode(boardID, n, id, doc); err != nil {
				return nil, err
			}
		}
		// A port's connections, in the order that the format gives them.
		byPort := map[[2]string][]published.Connection{}
		var ports [][2]string
		for _, c := range f.Connections {
			port := [2]string{c.From, c.FromPort}
			if byPort[port] == nil {
				ports = append(ports, port)
			}
			byPort[port] = append(byPort[port], c)
			out := connection{Board: boardID, From: id(c.From), To: id(c.To), Label: noText}
			if c.FromPort != portOut {
				out.FromOutput = id(c.FromPort)
			}
			if c.Label != nil {
				out.Label = doc(c.Label.Segments)
			}
			if c.Condition != nil && c.Condition.Source != "" {
				out.Condition = &c.Condition.Source
			}
			if c.OnTraverse != nil && c.OnTraverse.Source != "" {
				out.OnTraverse = &c.OnTraverse.Source
			}
			r.connections[id(c.ID)] = out
		}
		for _, port := range ports {
			list := byPort[port]
			slices.SortStableFunc(list, func(a, b published.Connection) int { return int(a.Order - b.Order) })
			siblings := make([]string, len(list))
			for i, c := range list {
				siblings[i] = id(c.ID)
			}
			r.connectionOrder = append(r.connectionOrder, siblings)
		}
	}

	var variables published.Variables
	if err := decode(published.VariablesPath, &variables); err != nil {
		return nil, err
	}
	for _, v := range variables.Variables {
		r.variables[id(v.ID)] = variable{Scope: v.Scope, Board: id(v.BoardID), Key: v.Key, Type: v.Type,
			Default: v.Default, Description: v.Description, ResetOnEnter: v.ResetOnEnter}
	}

	var types published.ComponentTypes
	if err := decode(published.ComponentTypesPath, &types); err != nil {
		return nil, err
	}
	for _, t := range types.ComponentTypes {
		typeID := id(t.ID)
		r.types[typeID] = componentType{Key: t.Key, Name: t.Name}
		siblings := make([]string, len(t.Attributes))
		for i, a := range t.Attributes {
			siblings[i] = id(a.ID)
			options := []string{}
			if a.Type == value.Enum {
				options = append(options, a.Options...)
			}
			r.attributes[siblings[i]] = attribute{ComponentType: typeID, Key: a.Key, Name: a.Name, Type: a.Type,
				Options: options, Default: a.Default, Runtime: a.Runtime}
		}
		r.attributeOrder = append(r.attributeOrder, siblings)
	}
	var components published.Components
	if err := decode(published.ComponentsPath, &components); err != nil {
		return nil, err
	}
	for _, c := range components.Components {
		values := make(map[string]value.Value, len(c.Attributes))
		for a, v := range c.Attributes {
			values[id(a)] = v
		}
		r.components[id(c.ID)] = component{ComponentType: id(c.ComponentTypeID), Key: c.Key, Name: c.Name,
			Image: id(c.Image), Values: values}
	}
	return r, failed
}

// portOut is an element's one port, as the published format names it.
const portOut = "out"

// addNode adds the node n of the board boardID, and a branch's outputs, whose
// IDs id reads, and whose text doc makes a document of.
func (r *release) addNode(boardID string, n published.Node, id func(string) string,
	doc func(richtext.Segments) json.RawMessage) error {
	script := func(s *published.Script) *string {
		if s == nil || s.Source == "" {
			return nil
		}
		return &s.Source
	}
	switch n := n.(type) {
	case *published.Element:
		out := node{Board: boardID, Type: published.NodeElement, Kind: n.Kind, Title: n.Title, Text: noText,
			Speaker: id(n.Speaker), Cover: id(n.Cover), Tags: append([]string{}, n.Tags...),
			X: hundredths(n.Position.X), Y: hundredths(n.Position.Y), IsEnding: n.IsEnding, OnEnter: script(n.OnEnter),
			OnExit: script(n.OnExit)}
		if n.Text != nil {
			out.Text = doc(n.Text.Segments)
		}
		r.nodes[id(n.ID)] = out
	case *published.Branch:
		nodeID := id(n.ID)
		r.nodes[nodeID] = node{Board: boardID, Type: published.NodeBranch, Title: n.Title, Text: json.RawMessage("null"),
			Tags: []string{}, X: hundredths(n.Position.X), Y: hundredths(n.Position.Y), OnEnter: script(n.OnEnter),
			OnExit: script(n.OnExit)}
		list := slices.Clone(n.Outputs)
		slices.SortStableFunc(list, func(a, b published.BranchOutput) int { return int(a.Order - b.Order) })
		var siblings []string
		for _, o := range list {
			out := output{Board: boardID, Node: nodeID, Kind: o.Kind}
			if o.Kind != published.OutputElse {
				// An output's condition is always there, though its source may
				// be empty.
				source := ""
				if o.Condition != nil {
					source = o.Condition.Source
				}
				out.Condition = &source
				siblings = append(siblings, id(o.ID))
			}
			r.outputs[id(o.ID)] = out
		}
		r.outputOrder = append(r.outputOrder, siblings)
	case *published.Jumper:
		out := node{Board: boardID, Type: published.NodeJumper, Title: n.Title, Text: json.RawMessage("null"),
			Tags: []string{}, X: hundredths(n.Position.X), Y: hundredths(n.Position.Y)}
		if n.Target != nil {
			out.TargetBoard, out.TargetNode = id(n.Target.BoardID), id(n.Target.NodeID)
		}
		r.nodes[id(n.ID)] = out
	default:
		return fmt.Errorf("restoration: the release has a node of a type that the format does not have, %T", n)
	}
	return nil
}

// hundredths returns a coordinate of the published format in hundredths of a
// unit, as the draft keeps it (FR-EDIT-02 AC4).
func hundredths(v float64) int64 {
	return int64(math.Round(v * 100))
}

// checkLimits refuses a release that is past a limit of the draft's that its
// commands alone hold, and neither the published format nor the database: how
// many host functions a project declares, how long the description of one is,
// and how many attribute definitions a component type has. The definitions
// are those that the type is left with, as the restoration puts the draft's
// others in the trash (trashOthers). A description is held to its length
// alone, as an import holds it, since a text rule may be newer than it.
func (r *release) checkLimits() error {
	if n := len(r.functions); n > project.MaxFunctions {
		return commands.Refuse("snapshot_id", fmt.Sprintf("is a snapshot that declares %d host functions, more than "+
			"the %d that a project may declare", n, project.MaxFunctions), nil)
	}
	for _, f := range r.functions {
		if utf8.RuneCountInString(f.Description) > project.MaxFunctionDescription {
			return commands.Refuse("snapshot_id", fmt.Sprintf("is a snapshot whose host function %s has a description "+
				"of more than %d characters", f.Name, project.MaxFunctionDescription), nil)
		}
	}
	definitions := map[string]int{}
	for _, siblings := range r.attributeOrder {
		for _, id := range siblings {
			t := r.attributes[id].ComponentType
			if definitions[t]++; definitions[t] > components.MaxAttributes {
				return commands.Refuse("snapshot_id", fmt.Sprintf("is a snapshot whose component type %s has more than "+
					"the %d attribute definitions that a type may have", r.types[t].Key, components.MaxAttributes), nil)
			}
		}
	}
	return nil
}

// errText is the error of a text of the release that the draft may not hold.
var errText = errors.New("restoration: a text of the release is none that the draft may hold")

// document returns the document of a text of the release, as the server
// stores it, of its segments, or fails with errText for segments that no
// document of the draft derives, as of a text that is too long, which the
// published format does not bound.
func document(segs richtext.Segments) (json.RawMessage, error) {
	doc, err := richtext.FromSegments(segs)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errText, err)
	}
	if doc == nil {
		return noText, nil
	}
	data, err := json.Marshal(*doc)
	if err != nil {
		return nil, fmt.Errorf("restoration: encode a text of the release: %w", err)
	}
	return data, nil
}

// textOf returns the document that the draft is to hold for text, a text of
// the release, where it holds stored: stored itself where the published
// format holds the same of both, since it does not hold how a document splits
// a run of its text, nor a mark on a line break (richtext.FromSegments), so
// that a text that the diff shows no change of stays as its author left it.
func textOf(stored, text json.RawMessage) (json.RawMessage, error) {
	if len(stored) == 0 || bytes.Equal(stored, []byte("null")) || bytes.Equal(text, []byte("null")) {
		return text, nil
	}
	doc, err := richtext.Parse(stored)
	if err != nil {
		return nil, fmt.Errorf("restoration: read a text of the draft: %w", err)
	}
	same, err := document(doc.Segments(richtext.NoNames{}))
	if err != nil {
		return nil, err
	}
	if bytes.Equal(same, text) {
		return stored, nil
	}
	return text, nil
}
