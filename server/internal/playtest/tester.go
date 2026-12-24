package playtest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/comment"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/snapshot"
)

// What a tester does with a link, without an account.

// MaxTesterNameLength is the most characters that the name that a tester
// gives may have.
const MaxTesterNameLength = 100

// feedbackAttempts is how many times Feedback looks for what its comment is
// on, while what it found goes to the trash before the comment is posted.
const feedbackAttempts = 3

// Pass is what a tester holds: the token of a link's URL, and the password
// that they typed, if the link asked for one.
type Pass struct {
	Token, Password secret.Value
}

// Feedback is what a tester leaves.
type Feedback struct {
	// Body is what they write, plain text of several lines, of 1 to
	// comment.MaxBodyLength characters.
	Body string
	// Name is the name that they give, or "".
	Name string
	// NodeID is the node of the snapshot that they are at, or "" for none.
	NodeID string
}

// tokenOf returns the token of a link of the project projectID whose secret
// is value: the project's ID, which finds the link's workspace, a dot, and
// the secret.
func tokenOf(projectID ids.UUID, value secret.Value) secret.Value {
	return secret.New(ids.Encode(ids.Project, projectID) + "." + value.Reveal())
}

// parseToken returns the project and the hash of the secret of the token that
// tokenOf wrote, and false for a text that is no link's token.
func parseToken(token secret.Value) (projectID ids.UUID, hash []byte, ok bool) {
	id, rest, found := strings.Cut(token.Reveal(), ".")
	if !found {
		return ids.UUID{}, nil, false
	}
	projectID, err := ids.Decode(ids.Project, id)
	if err != nil {
		return ids.UUID{}, nil, false
	}
	hash, ok = account.SecretHash(secret.New(rest))
	return projectID, hash, ok
}

// opened is a link that a tester's pass opens.
type opened struct {
	id, snapshotID, projectID, workspaceID ids.UUID
	// creator is the user who made the link, by whose role it works.
	creator       commands.Actor
	name, version string
	// entry is the project's entry board, or the zero UUID for none.
	entry ids.UUID
	// archived is whether the project is archived, and so takes no feedback.
	archived bool
}

// open returns the link that the pass opens, or ErrInvalidLink, or
// ErrPasswordRequired for a link that works, but asks for another password
// than the pass's, or for one that the pass has none of. A link whose password
// is right is read once more after the check, which may have waited for others
// (account.Hasher) while the link was revoked.
func (s *Service) open(ctx context.Context, pass Pass) (opened, error) {
	projectID, hash, ok := parseToken(pass.Token)
	if !ok {
		return opened{}, ErrInvalidLink
	}
	ws, err := s.opts.Projects.ActorWorkspace(ctx, commands.Actor{}, projectID)
	if errors.Is(err, project.ErrNotFound) {
		return opened{}, ErrInvalidLink
	}
	if err != nil {
		return opened{}, err
	}
	var row queries.PlaytestLinkForUseRow
	var out opened
	read := func(tx pgx.Tx) error {
		out = opened{projectID: projectID, workspaceID: ws}
		var err error
		row, err = queries.New(tx).PlaytestLinkForUse(ctx, queries.PlaytestLinkForUseParams{
			WorkspaceID: nullUUID(ws), ProjectID: nullUUID(projectID), TokenHash: hash})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrInvalidLink
		}
		if err != nil {
			return fmt.Errorf("playtest: read the link: %w", err)
		}
		out.creator = commands.Actor{UserID: row.CreatedBy.Bytes}
		p, err := s.creatorProject(ctx, tx, ws, projectID, out.creator.UserID)
		if err != nil {
			return err
		}
		out.archived = p.ArchivedAt != nil
		if p.Entry.BoardID != "" {
			// The project's commands write no entry that is not a board's ID,
			// and feedback finds another board without one.
			out.entry, _ = ids.Decode(ids.Board, p.Entry.BoardID)
		}
		return nil
	}
	if err := s.db.InTx(ctx, database.Scope{WorkspaceID: ws}, read); err != nil {
		return opened{}, err
	}
	if row.PasswordHash.Valid {
		if !pass.Password.IsSet() {
			return opened{}, ErrPasswordRequired
		}
		match, _, err := s.opts.Hasher.Verify(ctx, row.PasswordHash.String, pass.Password)
		switch {
		case err != nil:
			return opened{}, fmt.Errorf("playtest: check the password: %w", err)
		case !match:
			return opened{}, ErrPasswordRequired
		}
		if err := s.db.InTx(ctx, database.Scope{WorkspaceID: ws}, read); err != nil {
			return opened{}, err
		}
	}
	out.id, out.snapshotID, out.name, out.version = row.ID.Bytes, row.SnapshotID.Bytes, row.Name, row.Version
	return out, nil
}

// creatorProject returns the project projectID of the workspace ws, read in
// tx, a transaction of the workspace, as the user creator, who made a link of
// it, has it, or ErrInvalidLink if they could not make the link now, by their
// role on the project. Whether their account is active is the caller's to
// check, which reads it with the link.
func (s *Service) creatorProject(ctx context.Context, tx pgx.Tx, ws, projectID, creator ids.UUID) (project.Visible,
	error) {
	p, err := s.opts.Projects.GetIn(ctx, tx, commands.Actor{UserID: creator}, ws, projectID)
	if err == nil {
		err = authz.Check(p.Role, authz.ManagePlaytestLinks)
	}
	if err != nil {
		return project.Visible{}, invalid(err)
	}
	return p, nil
}

// invalid returns ErrInvalidLink for err, an error of a link's creator's
// access to the project, which the tester is told nothing of, and err itself
// for any other.
func invalid(err error) error {
	switch {
	case errors.Is(err, project.ErrNotFound), errors.Is(err, commands.ErrNotFound),
		errors.Is(err, authz.ErrInsufficientRole), errors.Is(err, authz.ErrTwoFactorRequired):
		return ErrInvalidLink
	}
	return err
}

// Content returns the files of the snapshot that the pass's link opens, at
// the version schema of the published format, or at the snapshot's own for 0
// (snapshot.Service.Export), which are all that a link reads (AC1). It
// returns ErrInvalidLink and ErrPasswordRequired as open does, and the errors
// of the versions of the published format that Export returns.
func (s *Service) Content(ctx context.Context, pass Pass, schema int) (snapshot.Export, error) {
	link, err := s.open(ctx, pass)
	if err != nil {
		return snapshot.Export{}, err
	}
	e, err := s.opts.Snapshots.Export(ctx, link.creator, link.projectID, link.snapshotID, schema)
	if errors.Is(err, snapshot.ErrNotFound) {
		// The snapshot was deleted since the link was read, and the link
		// with it.
		return snapshot.Export{}, ErrInvalidLink
	}
	if err != nil {
		return snapshot.Export{}, invalid(err)
	}
	return e, nil
}

// Feedback posts what a tester leaves with the pass's link as a comment of
// the project, the first of a thread, without an author, which names the
// version that they played, the link, and them, if they gave a name, on the
// node of the draft that they were at, or on what is nearest to it
// (PlaytestFeedbackTarget). It returns input.FieldErrors for feedback that is
// not valid; ErrInvalidLink and ErrPasswordRequired as open does, the former
// too for a link that is revoked, or expires, before the comment is posted
// (AC2); ErrFeedbackClosed for a project that takes none; and the error of
// Options.CountFeedback, which counts only feedback that comes while the
// project takes some, so that what comes to an archived project uses up none
// of the link's limit, though feedback that has been counted when the project
// is archived, before its comment is posted, has used up one. A revocation
// that is answered while the comment is being posted has waited for it, so
// that no comment follows one. Feedback sent again, as after an answer that
// was lost, is posted again, since it holds nothing that tells it from
// another of the same text.
func (s *Service) Feedback(ctx context.Context, pass Pass, f Feedback) error {
	body, node, errs := f.check()
	if len(errs) > 0 {
		return errs
	}
	link, err := s.open(ctx, pass)
	if err != nil {
		return err
	}
	if link.archived {
		return ErrFeedbackClosed
	}
	kind, target, err := s.feedbackTarget(ctx, link, node)
	if err != nil {
		return err
	}
	if err := s.opts.CountFeedback(ctx, link.id); err != nil {
		return err
	}
	actor := link.creator
	actor.Tester = &commands.Tester{Link: link.id, LinkName: link.name, Version: link.version,
		Name: f.testerName()}
	for attempt := 1; ; attempt++ {
		cmd, err := comment.NewThread(kind, target, body)
		if err != nil {
			return err
		}
		_, err = s.opts.Pipeline.Apply(ctx, actor, link.projectID, []commands.Command{cmd})
		var refused *commands.RefusedError
		switch {
		case err == nil:
			return nil
		case errors.Is(err, commands.ErrProjectArchived):
			return ErrFeedbackClosed
		case errors.As(err, &refused) && refused.Field == "target":
			// What the comment was to be on went to the trash since it was
			// found, so what is nearest now is another. A project whose nodes
			// and boards go faster than that takes no feedback now, which the
			// tester is told, rather than of a target that they never named.
			if attempt == feedbackAttempts {
				return ErrFeedbackClosed
			}
			if kind, target, err = s.feedbackTarget(ctx, link, node); err != nil {
				return err
			}
			continue
		}
		return invalid(err)
	}
}

// feedbackTarget returns what of the draft the feedback of the link is on,
// left by a tester at the node, or at none for the zero UUID, or
// ErrFeedbackClosed if the project has no board outside its trash.
func (s *Service) feedbackTarget(ctx context.Context, link opened, node ids.UUID) (ids.Kind, ids.UUID, error) {
	var row queries.PlaytestFeedbackTargetRow
	err := s.db.InTx(ctx, database.Scope{WorkspaceID: link.workspaceID}, func(tx pgx.Tx) error {
		var err error
		row, err = queries.New(tx).PlaytestFeedbackTarget(ctx, queries.PlaytestFeedbackTargetParams{
			WorkspaceID: nullUUID(link.workspaceID), ProjectID: nullUUID(link.projectID), NodeID: nullUUID(node),
			EntryBoard: nullUUID(link.entry)})
		return err
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return 0, ids.UUID{}, ErrFeedbackClosed
	case err != nil:
		return 0, ids.UUID{}, fmt.Errorf("playtest: find what the feedback is on: %w", err)
	case row.NodeID.Valid:
		return ids.Node, row.NodeID.Bytes, nil
	}
	return ids.Board, row.BoardID.Bytes, nil
}

// testerName returns the name that f gives, without the white space around
// it, or "" for none, or for one of characters alone that show nothing
// (input.Printed), such as U+200B ZERO WIDTH SPACE, which its tester sees as
// none.
func (f Feedback) testerName() string {
	name := strings.TrimSpace(f.Name)
	if strings.IndexFunc(name, input.Printed) < 0 {
		return ""
	}
	return name
}

// check returns f's body as a comment's, a paragraph of each of its lines,
// and its node, or what is wrong with f.
func (f Feedback) check() (richtext.Doc, ids.UUID, input.FieldErrors) {
	var errs input.FieldErrors
	text := strings.TrimSpace(input.LineFeeds(f.Body))
	switch msg := input.CheckText(text, comment.MaxBodyLength); {
	case msg != "":
		errs = append(errs, input.FieldError{Field: "body", Message: msg})
	case strings.IndexFunc(text, input.Printed) < 0:
		errs = append(errs, input.FieldError{Field: "body", Message: "is empty"})
	}
	if name := f.testerName(); name != "" {
		if msg := input.CheckName(name, MaxTesterNameLength); msg != "" {
			errs = append(errs, input.FieldError{Field: "tester_name", Message: msg})
		}
	}
	var node ids.UUID
	if f.NodeID != "" {
		var err error
		if node, err = ids.Decode(ids.Node, f.NodeID); err != nil {
			errs = append(errs, input.FieldError{Field: "node_id", Message: "is not a node's ID: " + err.Error()})
		}
	}
	if len(errs) > 0 {
		return richtext.Doc{}, ids.UUID{}, errs
	}
	var doc richtext.Doc
	for line := range strings.SplitSeq(text, "\n") {
		p := &richtext.Paragraph{}
		if line != "" {
			p.Inlines = []richtext.Inline{&richtext.Text{Text: line}}
		}
		doc.Blocks = append(doc.Blocks, p)
	}
	// The document is read as a client's is, so that one that the rules of
	// rich text refuse, stricter than those of a text, is the tester's to
	// change.
	data, err := json.Marshal(doc)
	if err == nil {
		var parsed *richtext.Doc
		if parsed, err = richtext.Parse(data); err == nil {
			return *parsed, node, nil
		}
	}
	return richtext.Doc{}, ids.UUID{}, input.FieldErrors{{Field: "body", Message: err.Error()}}
}
