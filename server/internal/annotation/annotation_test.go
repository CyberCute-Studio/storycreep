package annotation_test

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
	"github.com/CyberCute-Studio/storycreep/server/internal/geometry"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

func TestMain(m *testing.M) {
	os.Exit(dbtest.Run(m))
}

// TestAnnotationIsolation tries the package's queries from another workspace's
// transaction, where row-level security must keep them from reading, adding, or
// changing its annotations (NFR-SEC-01): each of them, the restore once the
// annotations are in the trash, since it changes none that is not.
//
// Verifies: NFR-SEC-01
func TestAnnotationIsolation(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := isolationtest.New(t, dbtest.New(t), isolationtest.Tables)
	uuid := func(id ids.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }
	params := func(target *isolationtest.Workspace) (ws, project, id pgtype.UUID) {
		return uuid(target.ID), uuid(target.Rows["project"]), uuid(target.Rows["annotation"])
	}
	one := func(id pgtype.UUID, err error) ([]ids.UUID, error) {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return []ids.UUID{id.Bytes}, err
	}
	for _, op := range []isolationtest.Op{
		{Name: "a live annotation", Run: func(ctx context.Context, tx pgx.Tx, target *isolationtest.Workspace) (
			[]ids.UUID, error) {
			ws, p, id := params(target)
			row, err := queries.New(tx).Annotation(ctx, queries.AnnotationParams{WorkspaceID: ws, ProjectID: p, ID: id})
			return one(row.LiveAnnotation.ID, err)
		}},
		{Name: "a board's annotations", Run: func(ctx context.Context, tx pgx.Tx, target *isolationtest.Workspace) (
			[]ids.UUID, error) {
			ws, p, _ := params(target)
			rows, err := queries.New(tx).BoardAnnotations(ctx, queries.BoardAnnotationsParams{WorkspaceID: ws,
				ProjectID: p, BoardID: uuid(target.Rows["board"]), MaxRows: 100})
			var found []ids.UUID
			for _, r := range rows {
				found = append(found, r.LiveAnnotation.ID.Bytes)
			}
			return found, err
		}},
		{Name: "annotations by their IDs", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, id := params(target)
			rows, err := queries.New(tx).AnnotationsByID(ctx, queries.AnnotationsByIDParams{WorkspaceID: ws,
				ProjectID: p, Ids: []pgtype.UUID{id}})
			var found []ids.UUID
			for _, r := range rows {
				found = append(found, r.Annotation.ID.Bytes)
			}
			return found, err
		}},
		{Name: "the revisions of annotations", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, id := params(target)
			rows, err := queries.New(tx).AnnotationRevs(ctx, queries.AnnotationRevsParams{WorkspaceID: ws,
				ProjectID: p, Ids: []pgtype.UUID{id}})
			var found []ids.UUID
			for _, r := range rows {
				found = append(found, r.ID.Bytes)
			}
			return found, err
		}},
		{Name: "a project's annotations to export", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, _ := params(target)
			rows, err := queries.New(tx).AuthoringAnnotations(ctx, queries.AuthoringAnnotationsParams{WorkspaceID: ws,
				ProjectID: p})
			var found []ids.UUID
			for _, r := range rows {
				found = append(found, r.ID.Bytes)
			}
			return found, err
		}},
		{Name: "add an annotation", Denied: true, Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, _ := params(target)
			id := ids.New()
			err := queries.New(tx).InsertAnnotation(ctx, queries.InsertAnnotationParams{ID: uuid(id), WorkspaceID: ws,
				ProjectID: p, BoardID: uuid(target.Rows["board"]), Kind: "note", Text: []byte(`{}`),
				X: geometry.Numeric(0), Y: geometry.Numeric(0), Width: geometry.Numeric(100),
				Height: geometry.Numeric(100)})
			return []ids.UUID{id}, err
		}},
		{Name: "move annotations", Run: func(ctx context.Context, tx pgx.Tx, target *isolationtest.Workspace) (
			[]ids.UUID, error) {
			ws, p, id := params(target)
			rows, err := queries.New(tx).MoveAnnotations(ctx, queries.MoveAnnotationsParams{WorkspaceID: ws,
				ProjectID: p, Ids: []pgtype.UUID{id}, Xs: []pgtype.Numeric{geometry.Numeric(12345)},
				Ys: []pgtype.Numeric{geometry.Numeric(1)}})
			var found []ids.UUID
			for _, r := range rows {
				found = append(found, r.ID.Bytes)
			}
			return found, err
		}},
		{Name: "change an annotation", Run: func(ctx context.Context, tx pgx.Tx, target *isolationtest.Workspace) (
			[]ids.UUID, error) {
			ws, p, id := params(target)
			_, err := queries.New(tx).UpdateAnnotation(ctx, queries.UpdateAnnotationParams{Text: []byte(`{"x":1}`),
				Width: geometry.Numeric(200), Height: geometry.Numeric(200), WorkspaceID: ws, ProjectID: p, ID: id})
			return one(id, err)
		}},
		{Name: "delete an annotation to the trash", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			ws, p, id := params(target)
			_, err := queries.New(tx).TrashAnnotation(ctx, queries.TrashAnnotationParams{WorkspaceID: ws, ProjectID: p,
				ID: id})
			return one(id, err)
		}},
	} {
		f.Check(t, op)
	}

	// The restore, of the annotations once they are in the trash.
	for _, w := range []*isolationtest.Workspace{f.A, f.B} {
		if _, err := f.Admin().Exec(ctx, "UPDATE annotation SET deleted_at = now() WHERE id = $1",
			w.Rows["annotation"]); err != nil {
			t.Fatal(err)
		}
	}
	f.Check(t, isolationtest.Op{Name: "restore an annotation from the trash", Run: func(ctx context.Context,
		tx pgx.Tx, target *isolationtest.Workspace) ([]ids.UUID, error) {
		ws, p, id := params(target)
		_, err := queries.New(tx).RestoreAnnotation(ctx, queries.RestoreAnnotationParams{WorkspaceID: ws, ProjectID: p,
			ID: id})
		return one(id, err)
	}})
}
