package search

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/dependency"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// Name is the name of the derivation that writes the documents of what a
// batch changed (commands.Derivation).
const Name = "search_entries"

// Register registers in r the derivation that writes, once every command of
// a batch has applied, the documents of the entities that the batch may have
// changed the document of: each node, connection, variable, component,
// comment, and quest that a command of the batch changed, each component of a
// type that a definition that a command changed is of, as deleting a
// definition, which changes neither its type nor the components, takes their
// values of it out of their documents, and each quest that a task that a
// command changed is of, whose document holds the task's name and key; but
// for the changes that commands of neutral types alone made, or, of a node or
// a connection, those of neutral and rewriting types alone. It changes no
// entity's revision, as the index is no part of what the API shows of one.
// Register it after expression.Register, whose derivation's changes of the
// owners of expressions it passes over.
func Register(r *commands.Registry) {
	commands.RegisterDerivation(r, commands.Derivation{Name: Name, Derive: derive})
}

// neutral are the types of command that change a node, a connection, a
// variable, a component, a comment, an attribute definition, a quest, or a
// quest's task, but nothing that a document holds (NewDocument): a move, a
// deletion to the trash or a restoration, which the search reads of the
// entities themselves, a change of a field that no document holds, as a
// variable's default, a definition's key, or a thread's resolution, and the
// mutes of the validation's findings, with the name of the derivation that
// compiles expressions (expression.Name, which this package does not import),
// which changes their owners' revisions alone. A definition's move is
// neutral, since a component's document holds its values in the order of
// their definitions' IDs, not of their places, and so does a quest's hold its
// tasks. derive passes over a change that these alone made, so that moving a
// selection of 2,000 nodes reads none of them. A type that is not here is
// taken to change documents, so that a new type of command indexes too much,
// never too little, until it is added here. TestNeutral checks that each is a
// registered type, or the derivation's name.
var neutral = []commands.Type{
	"expression",
	"node.move", "node.delete", "node.restore", "node.delete_many", "node.restore_many", "board.set_entry_node",
	"annotation.move",
	"branch_output.create",
	"connection.reconnect", "connection.reorder", "connection.delete", "connection.restore",
	"variable.set_default", "variable.retype", "variable.set_scope", "variable.set_reset_on_enter",
	"variable.move", "variable.delete", "variable.restore",
	"component.set_image", "component.move", "component.delete", "component.restore",
	"attribute.rename", "attribute.set_key", "attribute.set_default", "attribute.set_runtime", "attribute.move",
	"validation.mute", "validation.unmute",
	"comment.delete", "comment.restore", "comment.resolve", "comment.unresolve",
	"quest.set_completes_itself", "quest.move", "quest.delete", "quest.restore",
	"quest_task.set_optional", "quest_task.move",
}

// neutralTypes holds the types of neutral, which derive looks the type of
// each command of a change up in.
var neutralTypes = func() map[commands.Type]bool {
	m := make(map[commands.Type]bool, len(neutral))
	for _, t := range neutral {
		m[t] = true
	}
	return m
}()

// rewriting are the types of command that change a node or a connection
// only as they rewrite the sources of its expressions, which no document
// holds: a variable's rename and a component's change of key, which change
// their own entity's document all the same, so they are not neutral. derive
// passes over a change of a node or a connection that commands of these
// types and of neutral ones alone made, so that a rename that rewrites 2,000
// nodes' scripts reads none of them. They are package dependency's list, by
// which package expression's derivation passes over such changes of a node
// too (dependency.SourceRewrites).
var rewriting = dependency.SourceRewrites

// derive writes the documents of the entities of changed whose documents
// the batch's commands may have changed, as Register says.
func derive(ctx context.Context, tx *commands.Tx, changed []commands.Change) error {
	var sel selection
	for _, c := range changed {
		rewritten := c.Kind == ids.Node || c.Kind == ids.Connection
		if slices.ContainsFunc(c.By, func(t commands.Type) bool {
			return !neutralTypes[t] && (!rewritten || !slices.Contains(rewriting, t))
		}) {
			sel.add(c.Kind, c.ID)
		}
	}
	if sel.empty() {
		return nil
	}
	_, err := index(ctx, queries.New(tx), tx.WorkspaceID(), tx.ProjectID(), sel)
	return err
}

// IndexComments writes, in q's transaction, the documents of the comments of
// list of the project, for what adds comments outside any command, as an
// import does, whose comments the derivation does not see.
func IndexComments(ctx context.Context, q *queries.Queries, workspaceID, projectID ids.UUID, list []ids.UUID) error {
	if len(list) == 0 {
		return nil
	}
	var sel selection
	for _, id := range list {
		sel.add(ids.Comment, id)
	}
	_, err := index(ctx, q, workspaceID, projectID, sel)
	return err
}

// selection is the entities whose documents index writes: the nodes, the
// connections, the variables, the components, the comments, and the quests,
// and the components of the types that the definitions are of, and the quests
// that the tasks are of.
type selection struct {
	nodes, connections, variables, components, attributes, comments, quests, tasks []pgtype.UUID
}

// add adds the entity id of the kind k to s, if it is of a kind that has a
// document, or is a definition, whose type's components have, or a task,
// whose quest has.
func (s *selection) add(k ids.Kind, id ids.UUID) {
	u := pgtype.UUID{Bytes: id, Valid: true}
	switch k {
	case ids.Node:
		s.nodes = append(s.nodes, u)
	case ids.Connection:
		s.connections = append(s.connections, u)
	case ids.Variable:
		s.variables = append(s.variables, u)
	case ids.Component:
		s.components = append(s.components, u)
	case ids.AttributeDef:
		s.attributes = append(s.attributes, u)
	case ids.Comment:
		s.comments = append(s.comments, u)
	case ids.Quest:
		s.quests = append(s.quests, u)
	case ids.QuestTask:
		s.tasks = append(s.tasks, u)
	}
}

// empty reports whether s holds no entity.
func (s *selection) empty() bool {
	return len(s.nodes) == 0 && len(s.connections) == 0 && len(s.variables) == 0 && len(s.components) == 0 &&
		len(s.attributes) == 0 && len(s.comments) == 0 && len(s.quests) == 0 && len(s.tasks) == 0
}

// index writes the document of each entity of sel of the project projectID
// of the workspace workspaceID, in the trash or not, of the current Version,
// as the project's rows hold them now, but for those that the index holds
// already, and returns how many entities it found. It reads each kind that
// sel holds with a query of its own, each with the entities' documents as the
// index holds them, their titles, the SHA-256 of their bodies, and their
// versions, so that a batch that changes nothing that a document holds, as an
// edit of a node's script, writes nothing, and reads a body of no document,
// and a batch of one kind reads no other.
func index(ctx context.Context, q *queries.Queries, workspaceID, projectID ids.UUID, sel selection) (int, error) {
	ws, project := nullUUID(workspaceID), nullUUID(projectID)
	p := queries.UpsertSearchEntriesParams{WorkspaceID: ws, ProjectID: project, Version: Version}
	found := 0
	// add counts the entity of s, and adds its document to p, unless the
	// index holds it already, of the current version: the document whose
	// title is title, whose body's SHA-256, in lowercase hexadecimal, is
	// bodySHA256, and whose version is version, or none for a null title.
	add := func(s Source, title pgtype.Text, bodySHA256 string, version pgtype.Int4) error {
		found++
		d, err := NewDocument(s)
		if err != nil {
			return err
		}
		sum := sha256.Sum256([]byte(d.Body))
		if title.Valid && title.String == d.Title && bodySHA256 == hex.EncodeToString(sum[:]) &&
			version.Int32 == Version {
			return nil
		}
		p.Kinds = append(p.Kinds, string(d.Kind))
		p.EntityIds = append(p.EntityIds, pgtype.UUID{Bytes: d.ID, Valid: true})
		p.Titles = append(p.Titles, d.Title)
		p.Bodies = append(p.Bodies, d.Body)
		return nil
	}
	read := func(kind Kind, err error) error {
		if err != nil {
			return fmt.Errorf("search: read what the documents of the %ss are made of: %w", kind, err)
		}
		return nil
	}
	if len(sel.nodes) > 0 {
		rows, err := q.NodeSearchSources(ctx, queries.NodeSearchSourcesParams{WorkspaceID: ws, ProjectID: project,
			Ids: sel.nodes})
		if err := read(Node, err); err != nil {
			return 0, err
		}
		for _, r := range rows {
			if err := add(Source{Kind: Node, ID: r.ID.Bytes, Title: r.Title, Doc: r.Doc}, r.EntryTitle,
				r.EntryBodySha256, r.EntryVersion); err != nil {
				return 0, err
			}
		}
	}
	if len(sel.connections) > 0 {
		rows, err := q.ConnectionSearchSources(ctx, queries.ConnectionSearchSourcesParams{WorkspaceID: ws,
			ProjectID: project, Ids: sel.connections})
		if err := read(Connection, err); err != nil {
			return 0, err
		}
		for _, r := range rows {
			if err := add(Source{Kind: Connection, ID: r.ID.Bytes, Doc: r.Doc}, r.EntryTitle,
				r.EntryBodySha256, r.EntryVersion); err != nil {
				return 0, err
			}
		}
	}
	if len(sel.variables) > 0 {
		rows, err := q.VariableSearchSources(ctx, queries.VariableSearchSourcesParams{WorkspaceID: ws,
			ProjectID: project, Ids: sel.variables})
		if err := read(Variable, err); err != nil {
			return 0, err
		}
		for _, r := range rows {
			if err := add(Source{Kind: Variable, ID: r.ID.Bytes, Title: r.Key, Description: r.Description},
				r.EntryTitle, r.EntryBodySha256, r.EntryVersion); err != nil {
				return 0, err
			}
		}
	}
	if len(sel.components) > 0 || len(sel.attributes) > 0 {
		rows, err := q.ComponentSearchSources(ctx, queries.ComponentSearchSourcesParams{WorkspaceID: ws,
			ProjectID: project, Ids: list(sel.components), AttributeIds: list(sel.attributes),
			MaxBodyLength: MaxBodyLength})
		if err := read(Component, err); err != nil {
			return 0, err
		}
		for _, r := range rows {
			if err := add(Source{Kind: Component, ID: r.ID.Bytes, Title: r.Name, Key: r.Key, Doc: r.Doc,
				Values: r.AttributeValues}, r.EntryTitle, r.EntryBodySha256, r.EntryVersion); err != nil {
				return 0, err
			}
		}
	}
	if len(sel.comments) > 0 {
		rows, err := q.CommentSearchSources(ctx, queries.CommentSearchSourcesParams{WorkspaceID: ws,
			ProjectID: project, Ids: sel.comments})
		if err := read(Comment, err); err != nil {
			return 0, err
		}
		for _, r := range rows {
			if err := add(Source{Kind: Comment, ID: r.ID.Bytes, Doc: r.Doc}, r.EntryTitle, r.EntryBodySha256,
				r.EntryVersion); err != nil {
				return 0, err
			}
		}
	}
	if len(sel.quests) > 0 || len(sel.tasks) > 0 {
		rows, err := q.QuestSearchSources(ctx, queries.QuestSearchSourcesParams{WorkspaceID: ws,
			ProjectID: project, Ids: list(sel.quests), TaskIds: list(sel.tasks)})
		if err := read(Quest, err); err != nil {
			return 0, err
		}
		for _, r := range rows {
			if err := add(Source{Kind: Quest, ID: r.ID.Bytes, Title: r.Name, Key: r.Key, Doc: r.Doc,
				Values: r.Tasks}, r.EntryTitle, r.EntryBodySha256, r.EntryVersion); err != nil {
				return 0, err
			}
		}
	}
	if len(p.Kinds) == 0 {
		return found, nil
	}
	if err := q.UpsertSearchEntries(ctx, p); err != nil {
		return 0, fmt.Errorf("search: write the documents: %w", err)
	}
	return found, nil
}

// list returns l, or an empty list for nil, which a query reads as an array
// of no element rather than as null.
func list(l []pgtype.UUID) []pgtype.UUID {
	if l == nil {
		return []pgtype.UUID{}
	}
	return l
}
