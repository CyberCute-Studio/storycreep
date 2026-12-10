package maintenance

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// The instance-wide aggregates of the instance admin screens (PRD FR-ADMIN-03,
// §5.4, plan note N121): counts of what every workspace holds, which return
// counts, never content. They change no row, so, like the personal-data
// export's build, they write no audit entry of their own; where only operator
// accounts may use the instance-admin area, the request that reads them is
// recorded instead (audit.ActionAdminAccess).

// InstanceCounts counts what the instance's workspaces hold.
type InstanceCounts struct {
	// Projects counts the projects, those in the trash among them, Assets
	// the assets, and Releases the snapshots that are ready.
	Projects, Assets, Releases int64
	// StorageBytes is the storage that the workspaces use, as their usage
	// meters it (FR-ENT-02): their counters, and the deltas that no rollup
	// has folded into them yet, as a workspace's own usage reads them, of
	// their assets' files and their releases'.
	StorageBytes int64
}

// InstanceCounts returns the counts of what every workspace holds.
func (db *DB) InstanceCounts(ctx context.Context) (InstanceCounts, error) {
	var c InstanceCounts
	err := db.inTx(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT
			(SELECT count(*) FROM project),
			(SELECT count(*) FROM asset),
			(SELECT count(*) FROM snapshot WHERE status = 'ready'),
			((SELECT coalesce(sum(value), 0) FROM usage_counter WHERE key = 'storage_bytes')
				+ (SELECT coalesce(sum(delta), 0) FROM usage_delta WHERE key = 'storage_bytes'))::bigint`).
			Scan(&c.Projects, &c.Assets, &c.Releases, &c.StorageBytes)
	})
	if err != nil {
		return InstanceCounts{}, fmt.Errorf("maintenance: count the instance's workspaces' rows: %w", err)
	}
	return c, nil
}

// WorkspaceCounts counts what a workspace holds.
type WorkspaceCounts struct {
	// Members counts its members, guests among them, and Projects its
	// projects, those in the trash among them.
	Members, Projects int64
	// StorageBytes is the storage that it uses, as its usage meters it, its
	// counter and its deltas.
	StorageBytes int64
}

// WorkspaceCounts returns the counts of what each of the workspaces of list
// holds, by their IDs; a workspace that does not exist has none.
func (db *DB) WorkspaceCounts(ctx context.Context, list []ids.UUID) (map[ids.UUID]WorkspaceCounts, error) {
	out := make(map[ids.UUID]WorkspaceCounts, len(list))
	if len(list) == 0 {
		return out, nil
	}
	args := make([]pgtype.UUID, len(list))
	for i, id := range list {
		args[i] = pgtype.UUID{Bytes: id, Valid: true}
	}
	err := db.inTx(ctx, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT w.id,
			(SELECT count(*) FROM membership m WHERE m.workspace_id = w.id),
			(SELECT count(*) FROM project p WHERE p.workspace_id = w.id),
			((SELECT coalesce(sum(u.value), 0) FROM usage_counter u
				WHERE u.workspace_id = w.id AND u.key = 'storage_bytes')
				+ (SELECT coalesce(sum(d.delta), 0) FROM usage_delta d
				WHERE d.workspace_id = w.id AND d.key = 'storage_bytes'))::bigint
			FROM workspace w WHERE w.id = ANY($1::uuid[])`, args)
		if err != nil {
			return err
		}
		var id pgtype.UUID
		var c WorkspaceCounts
		_, err = pgx.ForEachRow(rows, []any{&id, &c.Members, &c.Projects, &c.StorageBytes}, func() error {
			out[id.Bytes] = c
			return nil
		})
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("maintenance: count the workspaces' rows: %w", err)
	}
	return out, nil
}
