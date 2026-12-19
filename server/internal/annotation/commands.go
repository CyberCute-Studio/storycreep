package annotation

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/geometry"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/node"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

// The types of command of an annotation (PRD §5.7). Each names the annotation
// that it is about by its ID, id, and applies to the annotation of the batch's
// project.
const (
	// Create creates an annotation of a board, whose ID the client makes, so
	// that it can refer to the annotation before the server answers. Deleting
	// it to the trash undoes it.
	Create commands.Type = "annotation.create"
	// Update changes the fields of an annotation that its payload names, its
	// text or its size, and leaves the others as they are. Changing them back
	// undoes it.
	Update commands.Type = "annotation.update"
	// Move moves annotations, and nodes with them, as one command: a frame
	// with what lies inside it, or a selection that holds both (FR-EDIT-12
	// AC2). Moving them back undoes it.
	Move commands.Type = "annotation.move"
	// Delete deletes an annotation to the project's trash, unlisted, and
	// Restore restores it. Each undoes the other. What lies inside a frame
	// stays where it is.
	Delete  commands.Type = "annotation.delete"
	Restore commands.Type = "annotation.restore"
)

// CreatePayload is Create's payload, exported, as the payloads that package
// authoring's import applies are, so that it writes each as a value of its
// type.
type CreatePayload struct {
	ID       string             `json:"id" doc:"The new annotation's ID, an ann_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2)"`
	BoardID  string             `json:"board_id" doc:"The ID of the annotation's board, which is not in the project's trash, and which is fixed once the annotation is created"`
	Kind     string             `json:"kind" enum:"note,frame" doc:"The annotation's kind, which is fixed once it is created: note, a free-floating note, or frame, a labelled frame that its authors group the board's nodes in"`
	Position AnnotationPosition `json:"position" doc:"Where the annotation's top left corner goes on its board's canvas"`
	Size     AnnotationSize     `json:"size" doc:"The annotation's width and height"`
	Text     *richtext.Doc      `json:"text,omitempty" doc:"A note's text, a rich-text document of formatting and links alone, without value references and mentions, of at most 10000 characters, or a frame's label, a rich-text document of one paragraph of plain text, without marks and line breaks, of at most 200 characters. Without it, an empty paragraph."`
}

// updatePayload is Update's payload. A field that it leaves out stays as it
// is.
type updatePayload struct {
	ID   string          `json:"id" doc:"The annotation's ID"`
	Text *richtext.Doc   `json:"text,omitempty" doc:"A note's new text, a rich-text document of formatting and links alone, without value references and mentions, of at most 10000 characters, or a frame's new label, a rich-text document of one paragraph of plain text, without marks and line breaks, of at most 200 characters. Either may be an empty paragraph."`
	Size *AnnotationSize `json:"size,omitempty" doc:"The annotation's new width and height"`
}

// AnnotationPlace is where annotation.move moves an annotation to.
type AnnotationPlace struct {
	ID       string             `json:"id" doc:"The annotation's ID"`
	Position AnnotationPosition `json:"position" doc:"Where the annotation's top left corner goes on its board's canvas"`
}

// movePayload is Move's payload. Its nodes are those of a node.move, which
// Move applies as a part of itself.
type movePayload struct {
	Annotations []AnnotationPlace `json:"annotations" minItems:"1" maxItems:"10000" nullable:"false" doc:"The annotations that move, each once, at most 10000, of any of the project's boards that are not in its trash, each with where it goes. One that is there already stays as it is. A frame's move takes nothing with it that the payload does not name: a client names what lies inside the frame, the other annotations here and the nodes at nodes, as it alone knows how large a node without a size of its own is shown."`
	Nodes       []node.NodePlace  `json:"nodes,omitempty" maxItems:"10000" nullable:"false" doc:"The nodes that move with them, as those inside a frame, each once, at most 10000, of any of the project's boards that are not in its trash, each with where it goes, as node.move moves them. Without them, none."`
}

// idPayload is the payload of a command that needs nothing but its
// annotation's ID.
type idPayload struct {
	ID string `json:"id" doc:"The annotation's ID"`
}

// Register registers in r the annotation as an entity of the pipeline, whose
// revisions a command expects as it does any entity's, and its commands, each
// of which changes the project's draft, so that an API token needs
// project:write for it (FR-AUTH-04), and its role "Edit nodes, connections,
// text, expressions" (§5.6). The commands refer to an annotation's board and to
// the nodes that move with it, so r has the board and the node registered
// already (board.Register, node.Register).
func Register(r *commands.Registry) {
	commands.RegisterEntity(r, commands.Entity{
		Kind: ids.Annotation,
		Revs: func(ctx context.Context, tx *commands.Tx, entities []ids.UUID) (map[ids.UUID]int64, error) {
			rows, err := queries.New(tx).AnnotationRevs(ctx, queries.AnnotationRevsParams{
				WorkspaceID: nullUUID(tx.WorkspaceID()), ProjectID: nullUUID(tx.ProjectID()), Ids: uuids(entities)})
			if err != nil {
				return nil, err
			}
			out := make(map[ids.UUID]int64, len(rows))
			for _, row := range rows {
				out[row.ID.Bytes] = row.Rev
			}
			return out, nil
		},
		States: func(ctx context.Context, tx *commands.Tx, entities []ids.UUID) (map[ids.UUID]any, error) {
			rows, err := readAnnotations(ctx, tx, uuids(entities))
			if err != nil {
				return nil, err
			}
			out := make(map[ids.UUID]any, len(rows))
			for _, row := range rows {
				a, err := annotationOf(row.Annotation)
				if err != nil {
					return nil, err
				}
				// An annotation of a board in the trash is in the trash with
				// it, as a node's state says (package node).
				if a.DeletedAt == nil && row.BoardDeletedAt.Valid {
					a.DeletedAt = timeOf(row.BoardDeletedAt)
				}
				out[row.Annotation.ID.Bytes] = a
			}
			return out, nil
		},
	})

	annotation := []ids.Kind{ids.Annotation}
	op, sc := authz.EditContent, scope.ProjectWrite

	commands.Register(r, commands.Spec[CreatePayload]{
		Type: Create, Capability: op, Scope: sc, Touches: []ids.Kind{ids.Annotation, ids.Board},
		Check: checkCreate,
		Inverse: func(_ context.Context, _ *commands.Tx, p CreatePayload) ([]commands.Step, error) {
			return []commands.Step{{Type: Delete, Payload: idPayload{ID: p.ID}}}, nil
		},
		Apply: applyCreate,
	})

	commands.Register(r, commands.Spec[updatePayload]{
		Type: Update, Capability: op, Scope: sc, Touches: annotation,
		Check: func(p updatePayload) input.FieldErrors {
			errs := annotationID("id", p.ID)
			if p.Size != nil {
				errs = append(errs, checkSize("size", *p.Size)...)
			}
			return errs
		},
		Inverse: func(ctx context.Context, tx *commands.Tx, p updatePayload) ([]commands.Step, error) {
			a, err := updated(ctx, tx, p)
			if err != nil {
				return nil, err
			}
			was, err := annotationOf(a)
			if err != nil {
				return nil, err
			}
			back := updatePayload{ID: p.ID}
			if p.Text != nil {
				back.Text = &was.Text
			}
			if p.Size != nil {
				back.Size = &was.Size
			}
			return []commands.Step{{Type: Update, Payload: back}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p updatePayload) error {
			a, err := updated(ctx, tx, p)
			if err != nil {
				return err
			}
			next := queries.UpdateAnnotationParams{Text: a.Text, Width: a.Width, Height: a.Height, UpdatedBy: by(tx),
				WorkspaceID: a.WorkspaceID, ProjectID: a.ProjectID, ID: a.ID}
			if p.Text != nil {
				if next.Text, err = json.Marshal(*p.Text); err != nil {
					return fmt.Errorf("annotation: encode the text: %w", err)
				}
			}
			if p.Size != nil {
				next.Width, next.Height = geometry.SizeColumns(p.Size.Width, p.Size.Height)
			}
			return changed(tx, a.ID)(queries.New(tx).UpdateAnnotation(ctx, next))
		},
	})

	commands.Register(r, commands.Spec[movePayload]{
		Type: Move, Capability: op, Scope: sc, Touches: []ids.Kind{ids.Annotation, ids.Node},
		Check:   checkMove,
		Inverse: moveInverse,
		Apply:   applyMove,
	})

	commands.Register(r, commands.Spec[idPayload]{
		Type: Delete, Capability: op, Scope: sc, Touches: annotation,
		Check: func(p idPayload) input.FieldErrors { return annotationID("id", p.ID) },
		// Deleting an annotation that is in the trash already does nothing,
		// and its undo nothing either.
		Inverse: func(ctx context.Context, tx *commands.Tx, p idPayload) ([]commands.Step, error) {
			a, err := trashed(ctx, tx, p.ID, false)
			if err != nil || a.DeletedAt.Valid {
				return []commands.Step{}, err
			}
			return []commands.Step{{Type: Restore, Payload: idPayload{ID: p.ID}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p idPayload) error {
			a, err := trashed(ctx, tx, p.ID, false)
			if err != nil || a.DeletedAt.Valid {
				return err
			}
			return changed(tx, a.ID)(queries.New(tx).TrashAnnotation(ctx, queries.TrashAnnotationParams{
				UpdatedBy: by(tx), WorkspaceID: a.WorkspaceID, ProjectID: a.ProjectID, ID: a.ID}))
		},
	})

	commands.Register(r, commands.Spec[idPayload]{
		Type: Restore, Capability: op, Scope: sc, Touches: annotation,
		Check: func(p idPayload) input.FieldErrors { return annotationID("id", p.ID) },
		// Restoring an annotation that is not in the trash does nothing, and
		// its undo nothing either.
		Inverse: func(ctx context.Context, tx *commands.Tx, p idPayload) ([]commands.Step, error) {
			a, err := trashed(ctx, tx, p.ID, true)
			if err != nil || !a.DeletedAt.Valid {
				return []commands.Step{}, err
			}
			return []commands.Step{{Type: Delete, Payload: idPayload{ID: p.ID}}}, nil
		},
		Apply: func(ctx context.Context, tx *commands.Tx, p idPayload) error {
			a, err := trashed(ctx, tx, p.ID, true)
			if err != nil || !a.DeletedAt.Valid {
				return err
			}
			return changed(tx, a.ID)(queries.New(tx).RestoreAnnotation(ctx, queries.RestoreAnnotationParams{
				UpdatedBy: by(tx), WorkspaceID: a.WorkspaceID, ProjectID: a.ProjectID, ID: a.ID}))
		},
	})
}

// checkCreate returns what is wrong with Create's payload p that its schema
// cannot say: its IDs, its position and size, and its text.
func checkCreate(p CreatePayload) input.FieldErrors {
	errs := annotationID("id", p.ID)
	if u, err := ids.Decode(ids.Annotation, p.ID); err == nil && !u.IsV7() {
		errs = field("id", "is not the ID of a UUIDv7, which the ID of every entity is")
	}
	if _, err := ids.Decode(ids.Board, p.BoardID); err != nil {
		errs = append(errs, field("board_id", fmt.Sprintf("is not a board's ID: %v", err))...)
	}
	errs = append(errs, geometry.CheckPosition("position", p.Position.X, p.Position.Y)...)
	errs = append(errs, checkSize("size", p.Size)...)
	if p.Text != nil {
		errs = append(errs, checkText("text", p.Kind, *p.Text)...)
	}
	return errs
}

// checkSize returns the problems of a payload's size at the field at.
func checkSize(at string, s AnnotationSize) input.FieldErrors {
	return geometry.CheckSize(at, s.Width, s.Height)
}

// checkText returns the problems of text, the text of an annotation of the
// kind, at the field at: a note's holds no value reference and no mention, each
// at its location, of which the pipeline refuses a member's itself
// (commands.Spec.MemberMentions), and at most MaxTextLength characters; a
// frame's label is one paragraph of texts without marks, of at most
// MaxLabelLength characters. It reads nothing but text.
func checkText(at, kind string, text richtext.Doc) input.FieldErrors {
	label := kind == KindFrame
	if label && !oneParagraph(text) {
		return field(at, "is not one paragraph, which a frame's label is")
	}
	var errs input.FieldErrors
	for loc, in := range text.Located() {
		switch in := in.(type) {
		case *richtext.Value:
			errs = append(errs, field(at+loc, "is a value reference, which an annotation does not hold: it shows no "+
				"value of the story's")...)
		case *richtext.Mention:
			errs = append(errs, field(at+loc, "is a mention of a component, which an annotation does not hold: it "+
				"names nothing of the story's")...)
		case *richtext.Text:
			if label && in.Marks != (richtext.Marks{}) {
				errs = append(errs, field(at+loc, "has marks, which a frame's label, of plain text, has none of")...)
			}
		case *richtext.Break:
			if label {
				errs = append(errs, field(at+loc, "is a line break, which a frame's label, of one line, has none of")...)
			}
		}
	}
	if len(errs) > 0 {
		return errs
	}
	most, what := MaxTextLength, "a note"
	if label {
		most, what = MaxLabelLength, "a frame's label"
	}
	if n := richtext.CharacterCount(text.Segments(richtext.NoNames{})); n > most {
		return field(at, fmt.Sprintf("holds %d characters of text, more than the %d that %s may hold", n, most, what))
	}
	return nil
}

// oneParagraph reports whether doc is one paragraph, as a document without
// blocks is, which is written as an empty one.
func oneParagraph(doc richtext.Doc) bool {
	switch len(doc.Blocks) {
	case 0:
		return true
	case 1:
		_, ok := doc.Blocks[0].(*richtext.Paragraph)
		return ok
	}
	return false
}

// checkMove returns what is wrong with Move's payload p that its schema cannot
// say: each annotation's ID, which is no other annotation's of the payload,
// and its position, once it has checked that p moves at most MaxMoved
// annotations, as its schema says too, and what node.move finds wrong with its
// nodes.
func checkMove(p movePayload) input.FieldErrors {
	if len(p.Annotations) > MaxMoved {
		return field("annotations", fmt.Sprintf("holds more than %d annotations", MaxMoved))
	}
	var errs input.FieldErrors
	first := make(map[ids.UUID]int, len(p.Annotations))
	for i, place := range p.Annotations {
		at := fmt.Sprintf("annotations[%d]", i)
		if problem := annotationID(at+".id", place.ID); len(problem) > 0 {
			errs = append(errs, problem...)
		} else if u, _ := ids.Decode(ids.Annotation, place.ID); first[u] > 0 {
			errs = append(errs, field(at+".id", fmt.Sprintf("is the ID of annotations[%d] too, which moves once",
				first[u]-1))...)
		} else {
			first[u] = i + 1
		}
		errs = append(errs, geometry.CheckPosition(at+".position", place.Position.X, place.Position.Y)...)
	}
	return append(errs, node.CheckMove(node.MovePayload{Nodes: p.Nodes})...)
}

// moveInverse is Move's Inverse: a move back of the annotations and the nodes
// that p moves from where they are, or a node.move of the nodes alone where p
// moves no annotation, of which an annotation.move moves one at least.
func moveInverse(ctx context.Context, tx *commands.Tx, p movePayload) ([]commands.Step, error) {
	before, err := movedAnnotations(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	var nodes node.MovePayload
	if len(p.Nodes) > 0 {
		if nodes, err = node.MoveBack(ctx, tx, node.MovePayload{Nodes: p.Nodes}); err != nil {
			return nil, err
		}
	}
	var back []AnnotationPlace
	for i, place := range p.Annotations {
		x, y := geometry.PositionColumns(place.Position.X, place.Position.Y)
		if old := before[i]; !geometry.Same(old.X, x) || !geometry.Same(old.Y, y) {
			pos, err := positionOf(old.X, old.Y)
			if err != nil {
				return nil, err
			}
			back = append(back, AnnotationPlace{ID: place.ID, Position: pos})
		}
	}
	switch {
	case len(back) > 0:
		return []commands.Step{{Type: Move, Payload: movePayload{Annotations: back, Nodes: nodes.Nodes}}}, nil
	case len(nodes.Nodes) > 0:
		return []commands.Step{{Type: node.Move, Payload: nodes}}, nil
	}
	return []commands.Step{}, nil
}

// applyMove is Move's Apply: it moves the annotations in one statement, and
// the nodes as node.move does, as a part of the command.
func applyMove(ctx context.Context, tx *commands.Tx, p movePayload) error {
	if _, err := movedAnnotations(ctx, tx, p); err != nil {
		return err
	}
	params := queries.MoveAnnotationsParams{UpdatedBy: by(tx), WorkspaceID: nullUUID(tx.WorkspaceID()),
		ProjectID: nullUUID(tx.ProjectID())}
	for _, place := range p.Annotations {
		x, y := geometry.PositionColumns(place.Position.X, place.Position.Y)
		params.Ids = append(params.Ids, decoded(ids.Annotation, place.ID))
		params.Xs, params.Ys = append(params.Xs, x), append(params.Ys, y)
	}
	rows, err := queries.New(tx).MoveAnnotations(ctx, params)
	if err != nil {
		return fmt.Errorf("annotation: move the annotations: %w", err)
	}
	for _, row := range rows {
		if err := tx.Changed(ids.Annotation, row.ID.Bytes, row.Rev); err != nil {
			return err
		}
	}
	if len(p.Nodes) == 0 {
		return nil
	}
	return tx.ApplyPart(ctx, node.Move, node.MovePayload{Nodes: p.Nodes}, nil)
}

// movedAnnotations returns the annotations that Move's payload p moves, as
// they are before it moves them, in the order of p's, once it has checked that
// each is an annotation of the project that is not in its trash, and refuses
// the batch otherwise, at the annotation's id.
func movedAnnotations(ctx context.Context, tx *commands.Tx, p movePayload) ([]queries.Annotation, error) {
	list := make([]pgtype.UUID, len(p.Annotations))
	for i, place := range p.Annotations {
		list[i] = decoded(ids.Annotation, place.ID)
	}
	rows, err := readAnnotations(ctx, tx, list)
	if err != nil {
		return nil, err
	}
	byID := make(map[ids.UUID]queries.AnnotationsByIDRow, len(rows))
	for _, row := range rows {
		byID[row.Annotation.ID.Bytes] = row
	}
	out := make([]queries.Annotation, len(list))
	for i, id := range list {
		row, ok := byID[id.Bytes]
		if out[i], err = live(row, ok, fmt.Sprintf("annotations[%d].id", i)); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// applyCreate is Create's Apply.
func applyCreate(ctx context.Context, tx *commands.Tx, p CreatePayload) error {
	q := queries.New(tx)
	ws, project := nullUUID(tx.WorkspaceID()), nullUUID(tx.ProjectID())
	id := decoded(ids.Annotation, p.ID)
	// An annotation of the project with the ID is refused for its ID before
	// anything else is checked, as a node's create does; the insert below
	// refuses the ID of one that this transaction does not see.
	rows, err := readAnnotations(ctx, tx, []pgtype.UUID{id})
	if err != nil {
		return err
	}
	if len(rows) > 0 {
		return refuseTakenID()
	}
	boardID := decoded(ids.Board, p.BoardID)
	switch _, err := q.Board(ctx, queries.BoardParams{WorkspaceID: ws, ProjectID: project, ID: boardID}); {
	case errors.Is(err, pgx.ErrNoRows):
		return commands.Refuse("board_id", "is not a board of the project, or is one in its trash", nil)
	case err != nil:
		return fmt.Errorf("annotation: read the board: %w", err)
	}
	var text richtext.Doc
	if p.Text != nil {
		text = *p.Text
	}
	doc, err := json.Marshal(text)
	if err != nil {
		return fmt.Errorf("annotation: encode the text: %w", err)
	}
	params := queries.InsertAnnotationParams{ID: id, WorkspaceID: ws, ProjectID: project, BoardID: boardID,
		Kind: p.Kind, Text: doc, CreatedBy: by(tx)}
	params.X, params.Y = geometry.PositionColumns(p.Position.X, p.Position.Y)
	params.Width, params.Height = geometry.SizeColumns(p.Size.Width, p.Size.Height)
	err = q.InsertAnnotation(ctx, params)
	if database.UniqueViolation(err, "annotation_pkey") {
		return refuseTakenID()
	}
	if err != nil {
		return fmt.Errorf("annotation: add the annotation: %w", err)
	}
	return tx.Changed(ids.Annotation, id.Bytes, 1)
}

// refuseTakenID returns the refusal, at id, of a command that creates an
// annotation with the ID of one that exists already, which may be another
// workspace's, or another project's, whose rows the transaction does not see.
func refuseTakenID() error {
	return commands.Refuse("id", "is the ID of an annotation that exists already", commands.ErrIDTaken)
}

// updated returns the annotation of Update's payload p, as it is, once it has
// checked that the annotation is not in the trash, and that p's text is one of
// its kind, which only the annotation tells. It only reads, so that Inverse,
// which runs before Apply, refuses the batch as Apply would.
func updated(ctx context.Context, tx *commands.Tx, p updatePayload) (queries.Annotation, error) {
	row, ok, err := readAnnotation(ctx, tx, p.ID)
	if err != nil {
		return queries.Annotation{}, err
	}
	a, err := live(row, ok, "id")
	if err != nil {
		return queries.Annotation{}, err
	}
	if p.Text != nil {
		if errs := checkText("text", a.Kind, *p.Text); len(errs) > 0 {
			return queries.Annotation{}, commands.Refuse(errs[0].Field, errs[0].Message, nil)
		}
	}
	return a, nil
}

// trashed returns the annotation of the batch's project whose ID is id, which
// its payload's Check checked, whether or not it is in the trash, for its
// deletion to the trash, or its restoration from there if restore, or refuses
// the batch: one that the project does not have; a restoration of one of a
// board in the trash, which comes back only with its board; and a deletion of
// one that is there with its board, but not deleted itself, whose undo, a
// restore, would be refused until the board is restored, as a node's is
// (package node).
func trashed(ctx context.Context, tx *commands.Tx, id string, restore bool) (queries.Annotation, error) {
	row, ok, err := readAnnotation(ctx, tx, id)
	switch {
	case err != nil:
		return queries.Annotation{}, err
	case !ok:
		return queries.Annotation{}, refuseNone("id")
	case restore && row.BoardDeletedAt.Valid:
		return queries.Annotation{}, commands.Refuse("id", "is an annotation of a board in the project's trash, which "+
			"comes back only with its board: restore the board first", nil)
	case !row.Annotation.DeletedAt.Valid && row.BoardDeletedAt.Valid:
		return queries.Annotation{}, refuseBoardInTrash("id")
	}
	return row.Annotation, nil
}

// live returns the annotation of row, which the project has if ok, or refuses
// the batch, at the payload's field at, for none, or for one in the project's
// trash, itself or with its board, where nothing but a restoration changes it.
func live(row queries.AnnotationsByIDRow, ok bool, at string) (queries.Annotation, error) {
	switch {
	case !ok:
		return queries.Annotation{}, refuseNone(at)
	case row.Annotation.DeletedAt.Valid:
		return queries.Annotation{}, commands.Refuse(at, "is an annotation in the project's trash, which only "+
			"restoring it changes", nil)
	case row.BoardDeletedAt.Valid:
		return queries.Annotation{}, refuseBoardInTrash(at)
	}
	return row.Annotation, nil
}

// refuseNone returns the refusal, at the payload's field at, of a command of
// an annotation that the project does not have.
func refuseNone(at string) error {
	return commands.Refuse(at, "is not an annotation of the project", nil)
}

// refuseBoardInTrash returns the refusal, at the payload's field at, of a
// command that would change an annotation of a board in the trash, which is in
// the trash with it, and which nothing but the board's restoration changes.
func refuseBoardInTrash(at string) error {
	return commands.Refuse(at, "is an annotation of a board in the project's trash, which comes back with its board",
		nil)
}

// readAnnotation returns the annotation of the batch's project whose ID is id,
// which its payload's Check checked, whether or not it is in the trash, and
// whether the project has it.
func readAnnotation(ctx context.Context, tx *commands.Tx, id string) (queries.AnnotationsByIDRow, bool, error) {
	rows, err := readAnnotations(ctx, tx, []pgtype.UUID{decoded(ids.Annotation, id)})
	if err != nil || len(rows) == 0 {
		return queries.AnnotationsByIDRow{}, false, err
	}
	return rows[0], true, nil
}

// readAnnotations returns those of the annotations list that the batch's
// project has, whether or not they are in the trash, each with when its board
// went there, if it did.
func readAnnotations(ctx context.Context, tx *commands.Tx, list []pgtype.UUID) ([]queries.AnnotationsByIDRow,
	error) {
	rows, err := queries.New(tx).AnnotationsByID(ctx, queries.AnnotationsByIDParams{
		WorkspaceID: nullUUID(tx.WorkspaceID()), ProjectID: nullUUID(tx.ProjectID()), Ids: list})
	if err != nil {
		return nil, fmt.Errorf("annotation: read the annotations: %w", err)
	}
	return rows, nil
}

// changed returns a function that reports the change of the annotation id, to
// the revision that an update returned, with err, or reports nothing if the
// update found nothing to change, which it returns as pgx.ErrNoRows.
func changed(tx *commands.Tx, id pgtype.UUID) func(rev int64, err error) error {
	return func(rev int64, err error) error {
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil
		case err != nil:
			return fmt.Errorf("annotation: change the annotation: %w", err)
		}
		return tx.Changed(ids.Annotation, id.Bytes, rev)
	}
}

// by returns the batch's actor, as the column of who changed a row.
func by(tx *commands.Tx) pgtype.UUID {
	return nullUUID(tx.Actor().UserID)
}

// decoded returns the UUID of id, an ID of the kind that a payload's Check
// checked, as a uuid column.
func decoded(kind ids.Kind, id string) pgtype.UUID {
	// Check refused a payload whose ID does not decode.
	u, _ := ids.Decode(kind, id)
	return nullUUID(u)
}

// annotationID returns the problem of the payload's field name, unless its
// value id is an annotation's ID.
func annotationID(name, id string) input.FieldErrors {
	if _, err := ids.Decode(ids.Annotation, id); err != nil {
		return field(name, fmt.Sprintf("is not an annotation's ID: %v", err))
	}
	return nil
}

// field returns the problem msg of the payload's field name.
func field(name, msg string) input.FieldErrors {
	return input.FieldErrors{{Field: name, Message: msg}}
}

// uuids returns entities as uuid columns.
func uuids(entities []ids.UUID) []pgtype.UUID {
	out := make([]pgtype.UUID, len(entities))
	for i, id := range entities {
		out[i] = nullUUID(id)
	}
	return out
}
