package playtest_test

import (
	"context"
	"errors"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/isolationtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

func TestMain(m *testing.M) {
	os.Exit(dbtest.Run(m))
}

// TestPlaytestLinkIsolation tries the package's queries of links from another
// workspace's transaction, where row-level security must keep them from
// reading, adding, or revoking its links (NFR-SEC-01), those that a request
// without an account makes with a link's token included.
//
// Verifies: NFR-SEC-01
func TestPlaytestLinkIsolation(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := isolationtest.New(t, dbtest.New(t), isolationtest.Tables)
	uuid := func(id ids.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }
	params := func(target *isolationtest.Workspace) (ws, project, id pgtype.UUID) {
		return uuid(target.ID), uuid(target.Rows["project"]), uuid(target.Rows["playtest_link"])
	}
	one := func(id pgtype.UUID, err error) ([]ids.UUID, error) {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return []ids.UUID{id.Bytes}, err
	}
	hashes := map[ids.UUID][]byte{}
	for _, w := range []*isolationtest.Workspace{f.A, f.B} {
		var hash []byte
		if err := f.Admin().QueryRow(ctx, "SELECT token_hash FROM playtest_link WHERE id = $1",
			w.Rows["playtest_link"]).Scan(&hash); err != nil {
			t.Fatal(err)
		}
		hashes[w.ID] = hash
	}
	for _, op := range []isolationtest.Op{
		{Name: "the snapshot that a link is made to", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, _ := params(target)
			id := uuid(target.Rows["snapshot"])
			_, err := queries.New(tx).PlaytestSnapshot(ctx, queries.PlaytestSnapshotParams{WorkspaceID: ws,
				ProjectID: p, ID: id})
			return one(id, err)
		}},
		{Name: "a project's links", Run: func(ctx context.Context, tx pgx.Tx, target *isolationtest.Workspace) (
			[]ids.UUID, error) {
			ws, p, _ := params(target)
			rows, err := queries.New(tx).PlaytestLinks(ctx, queries.PlaytestLinksParams{WorkspaceID: ws, ProjectID: p,
				MaxRows: 100})
			var found []ids.UUID
			for _, r := range rows {
				found = append(found, r.ID.Bytes)
			}
			return found, err
		}},
		{Name: "the link of a token", Run: func(ctx context.Context, tx pgx.Tx, target *isolationtest.Workspace) (
			[]ids.UUID, error) {
			ws, p, _ := params(target)
			row, err := queries.New(tx).PlaytestLinkForUse(ctx, queries.PlaytestLinkForUseParams{WorkspaceID: ws,
				ProjectID: p, TokenHash: hashes[target.ID]})
			return one(row.ID, err)
		}},
		{Name: "the lock of a link that takes feedback", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, id := params(target)
			return one(queries.New(tx).LockPlaytestLinkOpen(ctx, queries.LockPlaytestLinkOpenParams{WorkspaceID: ws,
				ProjectID: p, ID: id}))
		}},
		{Name: "the board or node that feedback is a thread of", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, _ := params(target)
			row, err := queries.New(tx).PlaytestFeedbackTarget(ctx, queries.PlaytestFeedbackTargetParams{
				WorkspaceID: ws, ProjectID: p, NodeID: uuid(target.Rows["node"])})
			return one(row.NodeID, err)
		}},
		{Name: "add a link", Denied: true, Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, _ := params(target)
			id := ids.New()
			_, err := queries.New(tx).InsertPlaytestLink(ctx, queries.InsertPlaytestLinkParams{ID: uuid(id),
				WorkspaceID: ws, ProjectID: p, SnapshotID: uuid(target.Rows["snapshot"]), Name: "Friends",
				TokenHash: isolationtest.TokenHash(), Days: 7, CreatedBy: uuid(target.UserID)})
			return []ids.UUID{id}, err
		}},
		{Name: "revoke a link", Run: func(ctx context.Context, tx pgx.Tx, target *isolationtest.Workspace) (
			[]ids.UUID, error) {
			ws, p, id := params(target)
			_, err := queries.New(tx).RevokePlaytestLink(ctx, queries.RevokePlaytestLinkParams{WorkspaceID: ws,
				ProjectID: p, ID: id})
			return one(id, err)
		}},
		{Name: "revoke a member's links", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			rows, err := queries.New(tx).RevokeUserPlaytestLinks(ctx, queries.RevokeUserPlaytestLinksParams{
				WorkspaceID: uuid(target.ID), CreatedBy: uuid(target.UserID)})
			var found []ids.UUID
			for _, r := range rows {
				found = append(found, r.ID.Bytes)
			}
			return found, err
		}},
	} {
		f.Check(t, op)
	}
}
