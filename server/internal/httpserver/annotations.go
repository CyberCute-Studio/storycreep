package httpserver

import (
	"context"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/annotation"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/board"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

type boardAnnotationsInput struct {
	ProjectID string `path:"project_id" doc:"The project's ID"`
	BoardID   string `path:"board_id" doc:"The board's ID"`
	api.PageParams
}

type annotationsOutput struct {
	Body api.Page[annotation.Annotation]
}

type annotationInput struct {
	ProjectID    string `path:"project_id" doc:"The project's ID"`
	AnnotationID string `path:"annotation_id" doc:"The annotation's ID"`
}

type annotationOutput struct {
	Body annotation.Annotation
}

// annotationChangesDoc says, in the description of an operation that reads
// annotations, how they are changed, and what they are no part of.
const annotationChangesDoc = " They change through the project's command endpoint, POST " +
	"/api/v1/projects/{project_id}/commands, whose commands of the type annotation.* create, change, move, delete, " +
	"and restore them, which an owner, an admin, or an editor of the project may send. Annotations are no part of " +
	"the story, and no release holds one."

// registerAnnotations registers the routes that read a board's canvas
// annotations, its group frames and its notes (PRD FR-EDIT-12), which change
// through the command endpoint (registerCommands).
func registerAnnotations(m *api.Mux, annotations *annotation.Service) {
	api.Register(m, api.ReadProject, huma.Operation{
		OperationID: "listBoardAnnotations",
		Method:      http.MethodGet,
		Path:        "/api/v1/projects/{project_id}/boards/{board_id}/annotations",
		Summary:     "List a board's annotations",
		Description: "Lists the board's annotations, its group frames and its notes, that are not in the project's " +
			"trash, in the order of their IDs, oldest first: what the board's canvas shows beside its nodes (PRD " +
			"FR-EDIT-12)." + annotationChangesDoc + projectNotFoundDoc + tokenNotFoundDoc + " A board that the project " +
			"does not have, or that is in its trash, is answered with 404 not_found." + tokenAuthDoc(scope.ProjectRead),
		Tags: []string{"Annotations"},
	}, func(ctx context.Context, in *boardAnnotationsInput) (*annotationsOutput, error) {
		id, actor, err := projectActor(ctx, in.ProjectID)
		if err != nil {
			return nil, err
		}
		boardID, err := ids.Decode(ids.Board, in.BoardID)
		if err != nil {
			return nil, err
		}
		after, err := cursorID(in.Cursor)
		if err != nil {
			return nil, err
		}
		list, err := annotations.BoardAnnotations(ctx, actor, id, boardID, after, in.Fetch())
		if err != nil {
			return nil, annotationError(err)
		}
		page, err := api.NewPage(in.PageParams, list, func(a annotation.Annotation) idKey {
			return uuidKey(ids.Annotation, a.ID)
		})
		if err != nil {
			return nil, err
		}
		return &annotationsOutput{Body: page}, nil
	}, api.TokenScope(scope.ProjectRead))

	api.Register(m, api.ReadProject, huma.Operation{
		OperationID: "getAnnotation",
		Method:      http.MethodGet,
		Path:        "/api/v1/projects/{project_id}/annotations/{annotation_id}",
		Summary:     "Get an annotation",
		Description: "Returns an annotation of one of the project's boards, a group frame or a note (PRD FR-EDIT-12)." +
			annotationChangesDoc + projectNotFoundDoc + tokenNotFoundDoc + " An annotation that the project does not " +
			"have, or that is in its trash, itself or with its board, is answered with 404 not_found." +
			tokenAuthDoc(scope.ProjectRead),
		Tags: []string{"Annotations"},
	}, func(ctx context.Context, in *annotationInput) (*annotationOutput, error) {
		id, actor, err := projectActor(ctx, in.ProjectID)
		if err != nil {
			return nil, err
		}
		annotationID, err := ids.Decode(ids.Annotation, in.AnnotationID)
		if err != nil {
			return nil, err
		}
		a, err := annotations.Get(ctx, actor, id, annotationID)
		if err != nil {
			return nil, annotationError(err)
		}
		return &annotationOutput{Body: a}, nil
	}, api.TokenScope(scope.ProjectRead))
}

// annotationError returns the error that the API answers err with, an error of
// package annotation, of a board that it reads the annotations of, or of the
// project that it reads them in (projectError), or err itself if it is none of
// them.
func annotationError(err error) error {
	if errors.Is(err, annotation.ErrNotFound) || errors.Is(err, board.ErrNotFound) {
		return api.NewError(api.CodeNotFound)
	}
	return projectError(err)
}
