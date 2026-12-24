package httpserver

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/playtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

// Shareable playtest links on the wire (PRD FR-PLAY-07, package playtest).
// The members who may make a link of a project make, list, and revoke its
// links with a session. Whoever holds a link sends its token, and its
// password, in the body of two requests that need no account, never in a URL
// or a header, so that no log holds them: the one that reads the release, and
// the one that leaves feedback. No other route takes the token (AC1).

// playtestLinkBody is a playtest link, as the API shows it, without its URL.
type playtestLinkBody struct {
	ID          string `json:"id" doc:"The link's ID"`
	ProjectID   string `json:"project_id" doc:"The ID of the project whose snapshot it opens"`
	SnapshotID  string `json:"snapshot_id" doc:"The ID of the snapshot that it opens"`
	Version     string `json:"version" doc:"The snapshot's version"`
	Name        string `json:"name" doc:"The link's name, which the comments of its feedback show"`
	HasPassword bool   `json:"has_password" doc:"Whether playing with the link needs a password"`
	// CreatedBy is never deleted while the link exists, which goes with it.
	CreatedBy playtestCreatorBody `json:"created_by" doc:"Who made the link, which works only while they could make it"`
	CreatedAt time.Time           `json:"created_at" doc:"When the link was made"`
	ExpiresAt time.Time           `json:"expires_at" doc:"When the link expires, after which it does not work"`
	Expired   bool                `json:"expired" doc:"Whether the link has expired"`
	Works     bool                `json:"works" doc:"Whether the link works now: it has not expired, and the user who made it could make it still. One that has not expired and does not work, as once its maker's role on the project is below editor or their account is suspended, works again if that is undone."`
}

// playtestCreatorBody is the user who made a playtest link.
type playtestCreatorBody struct {
	ID          string `json:"id" doc:"The user's ID"`
	DisplayName string `json:"display_name" doc:"The user's display name"`
}

func newPlaytestLinkBody(projectID ids.UUID, l playtest.Link) playtestLinkBody {
	return playtestLinkBody{ID: ids.Encode(ids.PlaytestLink, l.ID), ProjectID: ids.Encode(ids.Project, projectID),
		SnapshotID: ids.Encode(ids.Snapshot, l.SnapshotID), Version: l.Version, Name: l.Name,
		HasPassword: l.HasPassword, CreatedBy: playtestCreatorBody{ID: ids.Encode(ids.User, l.CreatedBy),
			DisplayName: l.CreatorName}, CreatedAt: l.CreatedAt, ExpiresAt: l.ExpiresAt, Expired: l.Expired,
		Works: l.Works}
}

// createdPlaytestLinkBody is a playtest link that was just made, with its
// URL.
type createdPlaytestLinkBody struct {
	Link playtestLinkBody `json:"link" doc:"The link"`
	URL  string           `json:"url" doc:"The URL that opens the web app's page that plays the snapshot, with the link's token in its fragment, after token=. This is the only answer that holds it: the server keeps only the SHA-256 hash of its secret, so keep it now. Whoever has it can play the snapshot, and read all that the snapshot holds, until the link expires or is revoked."`
}

type createPlaytestLinkInput struct {
	CSRFInput
	ProjectID string `path:"project_id" doc:"The project's ID"`
	Body      struct {
		SnapshotID    string `json:"snapshot_id" doc:"The ID of the snapshot that the link opens, one of the project's that is ready"`
		Name          string `json:"name" maxLength:"100" doc:"What the link is for, or whom it is given to, which the comments of its feedback show: of 1 to 100 characters, not all of them blank, and without control characters, bidirectional controls, and line separators among them. White space around it is removed, but counts in its length."`
		ExpiresInDays int    `json:"expires_in_days" minimum:"1" maximum:"90" doc:"How many days of 24 hours the link lasts, from now"`
		Password      string `json:"password,omitempty" maxLength:"256" doc:"The password that playing with the link needs, of 8 to 256 characters, and not one of the most common passwords. Without it, or with an empty one, the link needs none. No answer ever holds it: the server keeps only its argon2id hash."`
	}
}

type createdPlaytestLinkOutput struct {
	Body createdPlaytestLinkBody
}

type playtestLinksInput struct {
	ProjectID string `path:"project_id" doc:"The project's ID"`
	api.PageParams
}

type playtestLinksOutput struct {
	Body api.Page[playtestLinkBody]
}

type revokePlaytestLinkInput struct {
	CSRFInput
	ProjectID string `path:"project_id" doc:"The project's ID"`
	LinkID    string `path:"link_id" doc:"The playtest link's ID"`
}

// PlaytestPass is what the body of a request made with a playtest link holds
// of the link. Its name is exported so that huma reads it where it is
// embedded.
type PlaytestPass struct {
	Token    string `json:"token" maxLength:"96" doc:"The playtest link's token: what follows token= in the fragment of its URL"`
	Password string `json:"password,omitempty" maxLength:"256" doc:"The link's password, for a link that asks for one"`
}

// pass returns the pass that p sends.
func (p PlaytestPass) pass() playtest.Pass {
	return playtest.Pass{Token: secret.New(p.Token), Password: secret.New(p.Password)}
}

type playtestContentInput struct {
	Body struct {
		PlaytestPass
		Schema int `json:"schema,omitempty" minimum:"1" doc:"The version of the published game format, its schemaVersion, that the files are rendered at: one of the versions that the server reads, as the newest that the client reads too. Without it, the snapshot's own version."`
	}
}

type playtestFeedbackInput struct {
	Body struct {
		PlaytestPass
		Body       string `json:"body" maxLength:"10000" doc:"The feedback, plain text of 1 to 10,000 characters, not all of them blank, whose line breaks start new paragraphs of the comment. White space around it is removed, but counts in its length."`
		TesterName string `json:"tester_name,omitempty" maxLength:"100" doc:"The name that the tester gives, which the comment shows, of at most 100 characters. White space around it is removed, but counts in its length. Without it, or with a name of characters alone that show nothing, the comment names nobody."`
		NodeID     string `json:"node_id,omitempty" doc:"The ID of the node that the tester is at, which the comment is on. Without it, or once the draft has no such node, the comment is on a board: the node's own, or else the project's entry board, or else its oldest one."`
	}
}

// playtestSessionOnlyDoc says, in the description of an operation of
// playtest links, why it is session-only, as sessionAuthDoc says that it is.
const playtestSessionOnlyDoc = " It refuses every API token, so that no token makes a link, which is a credential too."

// managePlaytestLinksDoc says, in the description of an operation of playtest
// links, who may.
const managePlaytestLinksDoc = " Only a user whose role on the project is owner, admin, or editor may, and anyone " +
	"else with a role on it is answered with 403 insufficient_role." + projectNotFoundDoc

// playtestPassDoc says, in the description of an operation made with a
// playtest link, what the link is held to, and how one that does not work is
// answered.
const playtestPassDoc = " It needs no account: the body holds the link's token, and its password, if it asks for " +
	"one, and the request's session or API token, if it has one, changes nothing. The link is checked at each " +
	"request, so that one that is revoked is refused from the next request on (AC2), and works only while the user " +
	"who made it could make it. A token that is no link's, and a link that does not work, are answered with 404 " +
	"playtest_link_invalid, whatever the reason, and a link that asks for a password, sent none or another one, with " +
	"403 playtest_password_required."

// registerPlaytests registers the routes that manage a project's playtest
// links, and those that whoever holds one plays with (PRD FR-PLAY-07).
func registerPlaytests(m *api.Mux, playtests *playtest.Service) {
	api.Register(m, api.ManagePlaytestLinks, huma.Operation{
		OperationID: "createPlaytestLink",
		Method:      http.MethodPost,
		Path:        "/api/v1/projects/{project_id}/playtest-links",
		Summary:     "Make a playtest link to a snapshot",
		Description: "Makes a link to one of the project's snapshots, with which whoever holds it plays the snapshot " +
			"in the browser without an account, and leaves feedback as comments, until the link expires or is revoked " +
			"(PRD FR-PLAY-07). It opens nothing else of the API: neither the draft, nor another snapshot, nor any " +
			"comment (AC1). It opens all that the snapshot holds, though, which the page loads whole, as a game does: " +
			"every board's text, hidden choices and later chapters included. The answer holds the link's URL, which no " +
			"other answer ever holds. The link works only while the user who made it could make it: once their role on " +
			"the project is below editor, or their account is suspended, it does not, and removing them from the " +
			"workspace revokes it. A snapshot that is not ready is answered with 409 snapshot_not_ready, with its " +
			"status in details.status, and a value that its field does not allow with 422 validation_failed." +
			managePlaytestLinksDoc + " So is a snapshot that the project does not have." + archivedDoc + csrfDoc +
			playtestSessionOnlyDoc,
		Tags:          []string{"Playtests"},
		DefaultStatus: http.StatusCreated,
	}, func(ctx context.Context, in *createPlaytestLinkInput) (*createdPlaytestLinkOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		projectID, err := ids.Decode(ids.Project, in.ProjectID)
		if err != nil {
			return nil, err
		}
		snapshotID, err := ids.Decode(ids.Snapshot, in.Body.SnapshotID)
		if err != nil {
			return nil, err
		}
		created, err := playtests.Create(ctx, cur.userID, projectID, playtest.Spec{SnapshotID: snapshotID,
			Name: in.Body.Name, Days: in.Body.ExpiresInDays, Password: secret.New(in.Body.Password)}, clientFrom(ctx))
		if err != nil {
			return nil, playtestError(ctx, err)
		}
		return &createdPlaytestLinkOutput{Body: createdPlaytestLinkBody{
			Link: newPlaytestLinkBody(projectID, created.Link), URL: created.URL.Reveal()}}, nil
	}, api.RateLimit(api.BucketAuth), api.SessionOnly())

	api.Register(m, api.ManagePlaytestLinks, huma.Operation{
		OperationID: "listPlaytestLinks",
		Method:      http.MethodGet,
		Path:        "/api/v1/projects/{project_id}/playtest-links",
		Summary:     "List a project's playtest links",
		Description: "Lists the project's playtest links that are not revoked, whoever made them, newest first, expired " +
			"ones included, without their URLs, which only the answer that made each held. Each says whether it works, " +
			"which one that has not expired does not once its maker could not make it." + managePlaytestLinksDoc +
			sessionAuthDoc + playtestSessionOnlyDoc,
		Tags: []string{"Playtests"},
	}, func(ctx context.Context, in *playtestLinksInput) (*playtestLinksOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		projectID, err := ids.Decode(ids.Project, in.ProjectID)
		if err != nil {
			return nil, err
		}
		before, err := cursorID(in.Cursor)
		if err != nil {
			return nil, err
		}
		list, err := playtests.List(ctx, cur.userID, projectID, before, in.Fetch())
		if err != nil {
			return nil, playtestError(ctx, err)
		}
		page, err := api.NewPage(in.PageParams, list, func(l playtest.Link) idKey { return idKey{ID: l.ID.String()} })
		if err != nil {
			return nil, err
		}
		out := &playtestLinksOutput{Body: api.Page[playtestLinkBody]{Items: make([]playtestLinkBody, len(page.Items)),
			NextCursor: page.NextCursor}}
		for i, l := range page.Items {
			out.Body.Items[i] = newPlaytestLinkBody(projectID, l)
		}
		return out, nil
	}, api.SessionOnly())

	api.Register(m, api.ManagePlaytestLinks, huma.Operation{
		OperationID: "revokePlaytestLink",
		Method:      http.MethodDelete,
		Path:        "/api/v1/projects/{project_id}/playtest-links/{link_id}",
		Summary:     "Revoke a playtest link",
		Description: "Revokes one of the project's playtest links, whoever made it, after which every request made " +
			"with it is answered with 404 playtest_link_invalid (PRD FR-PLAY-07 AC2). A page that has loaded the " +
			"snapshot already plays on until it is closed, as the snapshot plays in the browser, but leaves no more " +
			"feedback. The comments of the link's feedback stay. The link of an archived project is revoked as any " +
			"other." + managePlaytestLinksDoc + " So is a link that the project does not have, or that is revoked " +
			"already." + csrfDoc + playtestSessionOnlyDoc,
		Tags:          []string{"Playtests"},
		DefaultStatus: http.StatusNoContent,
	}, func(ctx context.Context, in *revokePlaytestLinkInput) (*struct{}, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		projectID, err := ids.Decode(ids.Project, in.ProjectID)
		if err != nil {
			return nil, err
		}
		id, err := ids.Decode(ids.PlaytestLink, in.LinkID)
		if err != nil {
			return nil, err
		}
		if err := playtests.Revoke(ctx, cur.userID, projectID, id, clientFrom(ctx)); err != nil {
			return nil, playtestError(ctx, err)
		}
		return &struct{}{}, nil
	}, api.SessionOnly())

	api.Register(m, api.Public, huma.Operation{
		OperationID: "loadPlaytest",
		Method:      http.MethodPost,
		Path:        "/api/v1/playtests/content",
		Summary:     "Read the snapshot of a playtest link",
		Description: "Returns the files of the snapshot that a playtest link opens, as a zip, which are all that the " +
			"link reads (PRD FR-PLAY-07 AC1), and all that a client needs to play it." + playtestPassDoc + exportDoc,
		Tags:      []string{"Playtests"},
		Responses: exportResponses("The zip of the snapshot's files"),
	}, func(ctx context.Context, in *playtestContentInput) (*huma.StreamResponse, error) {
		e, err := playtests.Content(ctx, in.Body.pass(), in.Body.Schema)
		if err != nil {
			return nil, playtestError(ctx, err)
		}
		return serveExport(e)
	}, api.RateLimit(api.BucketPlaytest))

	api.Register(m, api.Public, huma.Operation{
		OperationID: "leavePlaytestFeedback",
		Method:      http.MethodPost,
		Path:        "/api/v1/playtests/feedback",
		Summary:     "Leave feedback with a playtest link",
		Description: "Posts what a tester writes as a comment of the project, the first of a thread, on the node that " +
			"they are at, which its members read, answer, and resolve as any other (PRD FR-PLAY-07, FR-COMMENT-01). The " +
			"comment has no author: it shows the version that was played, the link's name, and the tester's name, if " +
			"they gave one. It mentions and notifies nobody, and the answer tells nothing of it. A request sent again, " +
			"as after an answer that was lost, posts the feedback again. A project that is " +
			"archived, or that has no board outside its trash, takes none, and answers 409 playtest_feedback_closed. " +
			"Each link takes 200 comments an hour, from all of its testers together, in each clock hour (UTC), of " +
			"which feedback that comes while the project takes none uses up none, and answers one past them with 429 " +
			"rate_limited, whose details.bucket is playtest_feedback." + playtestPassDoc,
		Tags:          []string{"Playtests"},
		DefaultStatus: http.StatusNoContent,
	}, func(ctx context.Context, in *playtestFeedbackInput) (*struct{}, error) {
		if err := playtests.Feedback(ctx, in.Body.pass(), playtest.Feedback{Body: in.Body.Body,
			Name: in.Body.TesterName, NodeID: in.Body.NodeID}); err != nil {
			return nil, playtestError(ctx, err)
		}
		return &struct{}{}, nil
	}, api.RateLimit(api.BucketPlaytest))
}

// playtestError returns the error that the API answers err with, an error of
// package playtest, or of the snapshot that a link opens (snapshotError), or
// err itself if it is none of them.
func playtestError(ctx context.Context, err error) error {
	switch {
	case errors.Is(err, playtest.ErrNotFound):
		return api.NewError(api.CodeNotFound)
	case errors.Is(err, playtest.ErrInvalidLink):
		return api.NewError(api.CodePlaytestLinkInvalid)
	case errors.Is(err, playtest.ErrPasswordRequired):
		return api.NewError(api.CodePlaytestPassword)
	case errors.Is(err, playtest.ErrFeedbackClosed):
		return api.NewError(api.CodePlaytestFeedbackClosed)
	}
	return limitError(snapshotError(ctx, err))
}
