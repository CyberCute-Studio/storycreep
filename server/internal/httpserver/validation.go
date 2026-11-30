package httpserver

import (
	"context"
	"net/http"
	"slices"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
	"github.com/CyberCute-Studio/storycreep/server/internal/validation"
)

type validationInput struct {
	ProjectID string `path:"project_id" doc:"The project's ID"`
}

type validationOutput struct {
	// ContentLanguage and Vary name the language of the report's messages,
	// as those of an error's envelope are named (api.ErrorBodyOf).
	ContentLanguage string   `header:"Content-Language" doc:"The language of the report's messages, as a BCP 47 tag, such as en: the request's locale, or English for a message that its catalog lacks, the languages listed when they are several"`
	Vary            []string `header:"Vary" doc:"Accept-Language, as the report's messages are in the language that it chose"`
	Body            validation.Report
}

type validationMutesInput struct {
	ProjectID string `path:"project_id" doc:"The project's ID"`
	api.PageParams
}

type validationMutesOutput struct {
	Body api.Page[validation.MuteItem]
}

// muteKey is the key that the cursor of a page of a project's mutes holds:
// the mute of the code on the owner of the UUID, after which the next page
// starts.
type muteKey struct {
	Owner string `json:"owner"`
	Code  string `json:"code"`
}

// muteCursor returns the key that cursor, a next_cursor of a list of a
// project's mutes, holds, or the zero key, before every mute, for the empty
// cursor of the first page. A cursor that holds no key, or not in the form
// that the server writes, its UUID in its canonical text and its code a
// rule's that a mute may silence, is answered with invalid_cursor.
func muteCursor(cursor string) (validation.MuteCursor, error) {
	if cursor == "" {
		return validation.MuteCursor{}, nil
	}
	key, err := api.DecodeCursor[muteKey](cursor)
	if err != nil {
		return validation.MuteCursor{}, err
	}
	out := validation.MuteCursor{Code: validation.Code(key.Code)}
	mutable := slices.ContainsFunc(validation.Rules(), func(r validation.Rule) bool {
		return r.Mutable() && r.Code == out.Code
	})
	if !mutable {
		return validation.MuteCursor{}, api.NewError(api.CodeInvalidCursor)
	}
	if err := cursorUUIDs(cursorUUID{key.Owner, &out.Owner}); err != nil {
		return validation.MuteCursor{}, err
	}
	return out, nil
}

// registerValidation registers the route that validates a project's draft
// (PRD FR-DEP-03), whose findings' mutes the command endpoint changes
// (registerCommands), and the route that lists the mutes, by which a client
// that validates the draft itself, offline, tells which findings are muted
// (PRD FR-OFF-05).
func registerValidation(m *api.Mux, validations *validation.Service) {
	api.Register(m, api.ReadProject, huma.Operation{
		OperationID: "validateProject",
		Method:      http.MethodGet,
		Path:        "/api/v1/projects/{project_id}/validation",
		Summary:     "Validate a project",
		Description: "Validates the project's draft, as of one moment, and answers with its report (PRD FR-DEP-03): " +
			"every finding of the rules, each with its code, its severity, a message in the request's locale, and " +
			"the entity that it is about, with its board and its node, by which a client opens its editor (AC3). " +
			"An error blocks publishing (PRD FR-DEP-04), a warning needs an acknowledgement to publish, and an " +
			"info neither. A warning or an info may be muted on its entity, with a reason, by the commands " +
			"validation.mute and validation.unmute, and a muted finding is listed apart, in muted, with its mute " +
			"(AC4); an error is never muted. The report is one document, which the server computes anew for each " +
			"request, rather than a list of pages, so that its findings are all of one state of the draft, which " +
			"its seq names, as publishing stores it." + projectNotFoundDoc + tokenNotFoundDoc +
			tokenAuthDoc(scope.ProjectRead),
		Tags: []string{"Validation"},
	}, func(ctx context.Context, in *validationInput) (*validationOutput, error) {
		id, actor, err := projectActor(ctx, in.ProjectID)
		if err != nil {
			return nil, err
		}
		report, languages, err := validations.Report(ctx, actor, id)
		if err != nil {
			return nil, projectError(err)
		}
		return &validationOutput{ContentLanguage: languages, Vary: []string{"Accept-Language"}, Body: report}, nil
	}, api.TokenScope(scope.ProjectRead))

	api.Register(m, api.ReadProject, huma.Operation{
		OperationID: "listValidationMutes",
		Method:      http.MethodGet,
		Path:        "/api/v1/projects/{project_id}/validation/mutes",
		Summary:     "List a project's mutes",
		Description: "Lists every mute of the project's findings (PRD FR-DEP-03 AC4), those of entities in its trash " +
			"among them, which come back with them, each with the entity that it is of, the code that it silences " +
			"on it, and the mute, as a report's finding of that code on that entity holds it, in the order of the " +
			"entities' UUIDs and then of the codes. A mute is of an entity whether or not the rules find what it " +
			"silences, so a client that validates the draft itself, as the web app does offline (PRD FR-OFF-05), " +
			"tells by them which of its findings are muted, as the report does. The commands validation.mute and " +
			"validation.unmute change them." + projectNotFoundDoc + tokenNotFoundDoc +
			tokenAuthDoc(scope.ProjectRead),
		Tags: []string{"Validation"},
	}, func(ctx context.Context, in *validationMutesInput) (*validationMutesOutput, error) {
		id, actor, err := projectActor(ctx, in.ProjectID)
		if err != nil {
			return nil, err
		}
		after, err := muteCursor(in.Cursor)
		if err != nil {
			return nil, err
		}
		list, err := validations.Mutes(ctx, actor, id, after, in.Fetch())
		if err != nil {
			return nil, projectError(err)
		}
		page, err := api.NewPage(in.PageParams, list, func(m validation.MuteItem) muteKey {
			// The ID is the service's encoding of the owner's UUID, which
			// decodes.
			_, u, _ := ids.DecodeAny(m.EntityID)
			return muteKey{Owner: u.String(), Code: string(m.Code)}
		})
		if err != nil {
			return nil, err
		}
		return &validationMutesOutput{Body: page}, nil
	}, api.TokenScope(scope.ProjectRead))
}
