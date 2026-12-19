// Package annotation keeps the canvas annotations of a project's boards (PRD
// FR-EDIT-12, plan note N140): the labelled frames that a board's authors
// group its nodes in, and the notes that they leave beside them. Register
// registers the annotation as an entity of the pipeline's registry (package
// commands), whose revisions a client expects as it does any entity's (§5.7,
// ADR-006), with its commands, the one way that annotations change; Service
// reads them.
//
// An annotation is of a board, and of one kind, which are fixed once it is
// created: a note, whose text is a rich-text document (package richtext) of
// formatting and links alone, of at most MaxTextLength characters, or a frame,
// whose text is its label, one paragraph of plain text, of at most
// MaxLabelLength characters; either may be empty. A text of one names nothing
// of the story's: the commands refuse a value reference or a mention in it, so
// that an annotation is never a usage of a variable or a component
// (FR-DEP-01), and never keeps one from being deleted. It has a position on its
// board's canvas and a size, each kept to 2 decimal places as a node's are
// (package geometry), and always has both.
//
// What a frame holds is not stored, as a node without a size of its own has
// only the canvas's layout to tell how large it is, which the server does not
// know: a frame holds what lies inside it, as the canvas shows the board, and
// the command that moves the frame names what moves with it, the nodes and the
// other annotations, so that the frame moves with its contents as one command
// (FR-EDIT-12 AC2).
//
// Annotations are no part of the story: the published format, the search, the
// validation, the dependency index, and the writing statistics hold none of
// them (AC1), and they count towards no limit of a plan. The authoring export
// holds them, in its full profile, and its import restores them (AC3, package
// authoring).
//
// A deleted annotation goes to the project's trash, unlisted, from which only
// the undo of its deletion, a restore, brings it back, and which purges it once
// its time there has passed (package trash). A board's annotations are in the
// trash with their board while it is there, and nothing changes them
// meanwhile. The reads of what is not in the trash read the live view,
// live_annotation, which leaves both out.
//
// Every command needs project:write of an API token (FR-AUTH-04), and the
// actor's role on the project "Edit nodes, connections, text, expressions"
// (§5.6): owner, admin, or editor. An archived project takes none of them
// (FR-PROJ-01 AC2). Reading the annotations is reading the project's content,
// which every role does.
package annotation

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/board"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/geometry"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
)

// The kinds of annotation.
const (
	KindNote  = "note"
	KindFrame = "frame"
)

const (
	// MaxTextLength is the most characters of text that a note may hold, as
	// richtext.CharacterCount counts them, as many as a comment's body may.
	MaxTextLength = 10_000
	// MaxLabelLength is the most characters that a frame's label may have, as
	// many as a node's title may.
	MaxLabelLength = 200
	// MaxMoved is the most annotations that one annotation.move moves.
	MaxMoved = 10_000
)

// ErrNotFound is returned for an annotation that the project does not have, or
// that is in its trash, itself or with its board.
var ErrNotFound = errors.New("annotation: no such annotation")

// AnnotationPosition is where an annotation is on its board's canvas: the x,
// rightward, and the y, downward, of its top left corner, in units of the
// canvas, as a node's is.
type AnnotationPosition struct {
	X geometry.Coord `json:"x" doc:"The annotation's left edge on its board's canvas, rightward, in units of the canvas: a number from -1000000000 to 1000000000, read and kept to 2 decimal places as a node's position is (PRD FR-EDIT-02 AC4), and shown without trailing zeros"`
	Y geometry.Coord `json:"y" doc:"The annotation's top edge on its board's canvas, downward, in units of the canvas: a number from -1000000000 to 1000000000, read and kept as x is"`
}

// AnnotationSize is an annotation's width and height, in units of its board's
// canvas, which every annotation has.
type AnnotationSize struct {
	Width  geometry.Length `json:"width" doc:"The annotation's width, in units of its board's canvas: a number from 1 to 100000, read and kept as its position's x is"`
	Height geometry.Length `json:"height" doc:"The annotation's height, in units of its board's canvas: a number from 1 to 100000, read and kept as its position's x is"`
}

// Annotation is an annotation as the API shows it, and as an answer of
// revision_conflict shows it (commands.Entity.States).
type Annotation struct {
	ID        string             `json:"id" doc:"The annotation's ID"`
	ProjectID string             `json:"project_id" doc:"The ID of the annotation's project"`
	BoardID   string             `json:"board_id" doc:"The ID of the annotation's board, which is fixed once the annotation is created"`
	Kind      string             `json:"kind" enum:"note,frame" doc:"The annotation's kind, which is fixed once it is created: note, a free-floating note, or frame, a labelled frame that its authors group the board's nodes in, and whose contents a client moves with it"`
	Text      richtext.Doc       `json:"text" doc:"A note's text, a rich-text document of formatting and links alone, or a frame's label, a rich-text document of one paragraph of plain text. Either may be an empty paragraph."`
	Position  AnnotationPosition `json:"position" doc:"Where the annotation's top left corner is on its board's canvas"`
	Size      AnnotationSize     `json:"size" doc:"The annotation's width and height"`
	Rev       int64              `json:"rev" doc:"The annotation's revision, which every change of it increments, and which a change expects with expected_rev"`
	// DeletedAt is set while the annotation is in the project's trash, which
	// only an answer of revision_conflict shows.
	DeletedAt *time.Time `json:"deleted_at,omitempty" doc:"When the annotation went to the project's trash, if it is there: when it was deleted, or, if it was not, but its board is in the trash, with which it is in the trash too, when the board was deleted"`
	CreatedAt time.Time  `json:"created_at" doc:"When the annotation was created"`
	UpdatedAt time.Time  `json:"updated_at" doc:"When the annotation last changed"`
}

// annotationOf returns the annotation a as the API shows it, or an error if
// its text, its position, or its size is not what the commands store.
func annotationOf(a queries.Annotation) (Annotation, error) {
	out := Annotation{ID: ids.Encode(ids.Annotation, a.ID.Bytes), ProjectID: ids.Encode(ids.Project, a.ProjectID.Bytes),
		BoardID: ids.Encode(ids.Board, a.BoardID.Bytes), Kind: a.Kind, Rev: a.Rev, DeletedAt: timeOf(a.DeletedAt),
		CreatedAt: a.CreatedAt.Time, UpdatedAt: a.UpdatedAt.Time}
	doc, err := richtext.Parse(a.Text)
	if err != nil {
		return Annotation{}, fmt.Errorf("annotation: the text of the annotation %s: %w", out.ID, err)
	}
	out.Text = *doc
	if out.Position, err = positionOf(a.X, a.Y); err != nil {
		return Annotation{}, fmt.Errorf("%w: the annotation %s", err, out.ID)
	}
	if out.Size, err = sizeOf(a.Width, a.Height); err != nil {
		return Annotation{}, fmt.Errorf("%w: the annotation %s", err, out.ID)
	}
	return out, nil
}

// positionOf returns the position of the columns x and y as an annotation's is
// shown.
func positionOf(x, y pgtype.Numeric) (AnnotationPosition, error) {
	px, py, err := geometry.PositionOf(x, y)
	return AnnotationPosition{X: px, Y: py}, err
}

// sizeOf returns the size of the columns width and height as an annotation's
// is shown.
func sizeOf(width, height pgtype.Numeric) (AnnotationSize, error) {
	w, h, err := geometry.SizeOf(width, height)
	return AnnotationSize{Width: w, Height: h}, err
}

// timeOf returns the time of the column t, or nil if it is null.
func timeOf(t pgtype.Timestamptz) *time.Time {
	if !t.Valid {
		return nil
	}
	return &t.Time
}

// DB runs a transaction of the application login, as *database.DB does.
type DB interface {
	InTx(ctx context.Context, scope database.Scope, fn func(tx pgx.Tx) error) error
}

// Options configure a Service.
type Options struct {
	// Projects reads the projects, which authorises each read of their
	// annotations. It is required.
	Projects *project.Service
}

// Service reads the annotations of the projects.
type Service struct {
	db       DB
	projects *project.Service
}

// New returns a Service that reads the annotations in db, with opts. It panics
// if opts.Projects is nil.
func New(db DB, opts Options) *Service {
	if opts.Projects == nil {
		panic("annotation: a Service needs the projects' service that authorises its reads")
	}
	return &Service{db: db, projects: opts.Projects}
}

// read runs fn in a transaction of the workspace of the project projectID,
// once it has checked that the actor may read the project's content
// (project.Service.ReadContent): it returns the errors of
// project.Service.Get, as project.ErrNotFound for a project that does not
// exist, is in the trash, on which the actor's role is none, or that the
// actor's API token does not cover. The token's scopes are the route's to
// check.
func (s *Service) read(ctx context.Context, actor commands.Actor, projectID ids.UUID,
	fn func(q *queries.Queries, workspaceID pgtype.UUID) error) error {
	return s.projects.ReadContent(ctx, s.db, actor, projectID, func(tx pgx.Tx, workspaceID ids.UUID) error {
		return fn(queries.New(tx), nullUUID(workspaceID))
	})
}

// BoardAnnotations returns at most limit of the annotations of the board
// boardID of the project projectID that are not in the trash, in the order of
// their IDs: the first, if after is zero, or else those after the annotation
// after. It returns the errors of project.Service.Get first, then
// board.ErrNotFound if the project has no such board, or it is in the trash.
func (s *Service) BoardAnnotations(ctx context.Context, actor commands.Actor, projectID, boardID, after ids.UUID,
	limit int) ([]Annotation, error) {
	var out []Annotation
	err := s.read(ctx, actor, projectID, func(q *queries.Queries, workspaceID pgtype.UUID) error {
		project := nullUUID(projectID)
		_, err := q.Board(ctx, queries.BoardParams{WorkspaceID: workspaceID, ProjectID: project, ID: nullUUID(boardID)})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return board.ErrNotFound
		case err != nil:
			return fmt.Errorf("annotation: read the board: %w", err)
		}
		rows, err := q.BoardAnnotations(ctx, queries.BoardAnnotationsParams{WorkspaceID: workspaceID, ProjectID: project,
			BoardID: nullUUID(boardID), After: nullUUID(after), MaxRows: int32(min(limit, 1<<20))})
		if err != nil {
			return fmt.Errorf("annotation: list the board's annotations: %w", err)
		}
		out = make([]Annotation, len(rows))
		for i, r := range rows {
			if out[i], err = annotationOf(queries.Annotation(r.LiveAnnotation)); err != nil {
				return err
			}
		}
		return nil
	})
	return out, err
}

// Get returns the annotation annotationID of the project projectID, or
// ErrNotFound if the project has no such annotation, or it is in the trash,
// itself or with its board. It returns the errors of project.Service.Get first.
func (s *Service) Get(ctx context.Context, actor commands.Actor, projectID, annotationID ids.UUID) (Annotation,
	error) {
	var out Annotation
	err := s.read(ctx, actor, projectID, func(q *queries.Queries, workspaceID pgtype.UUID) error {
		row, err := q.Annotation(ctx, queries.AnnotationParams{WorkspaceID: workspaceID, ProjectID: nullUUID(projectID),
			ID: nullUUID(annotationID)})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrNotFound
		case err != nil:
			return fmt.Errorf("annotation: read the annotation: %w", err)
		}
		out, err = annotationOf(queries.Annotation(row.LiveAnnotation))
		return err
	})
	return out, err
}

// nullUUID returns id as a uuid column, null if id is zero.
func nullUUID(id ids.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: id, Valid: id != (ids.UUID{})}
}
