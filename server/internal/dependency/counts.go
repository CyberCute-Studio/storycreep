package dependency

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// UsageCount is how many sites of a project use one of its variables, as its
// usage lists count them (FR-VAR-05, FR-DEP-01): how many read it and how
// many write it, by which the variables' list sorts the variables.
type UsageCount struct {
	VariableID string `json:"variable_id" doc:"The variable's ID"`
	Reads      int64  `json:"reads" doc:"How many sites of the project that are not in its trash read the variable, as GET /api/v1/projects/{project_id}/variables/{variable_id}/usages?access=read lists them"`
	Writes     int64  `json:"writes" doc:"How many sites of the project that are not in its trash write the variable, as GET /api/v1/projects/{project_id}/variables/{variable_id}/usages?access=write lists them"`
	id         ids.UUID
}

// ID returns the UUID of c's variable, by which a page of the counts says
// where the next one starts.
func (c UsageCount) ID() ids.UUID { return c.id }

// VariableUsageCounts returns at most limit of the variables of the project
// projectID that are not in its trash, in the order of their IDs, the first
// if after is zero, or else those after it, each with how many of the
// project's sites that are not in its trash read it, and how many write it,
// as its usage lists count them (VariableUsages), once the actor may read
// the project's content (project.Service.ReadSnapshot), as of one moment,
// so that a batch that commits meanwhile is counted whole or not at all. It
// returns the errors of project.Service.Get, as project.ErrNotFound.
func (s *Service) VariableUsageCounts(ctx context.Context, actor commands.Actor, projectID, after ids.UUID,
	limit int) ([]UsageCount, error) {
	var out []UsageCount
	err := s.projects.ReadSnapshot(ctx, s.db, actor, projectID, func(tx pgx.Tx, workspaceID ids.UUID) error {
		rows, err := queries.New(tx).VariableUsageCounts(ctx, queries.VariableUsageCountsParams{
			WorkspaceID: nullUUID(workspaceID), ProjectID: nullUUID(projectID), After: nullUUID(after),
			MaxRows: int32(min(limit, 1<<20))})
		if err != nil {
			return fmt.Errorf("dependency: count the variables' usages: %w", err)
		}
		out = make([]UsageCount, len(rows))
		for i, r := range rows {
			out[i] = UsageCount{VariableID: ids.Encode(ids.Variable, r.ID.Bytes), Reads: r.Reads, Writes: r.Writes,
				id: r.ID.Bytes}
		}
		return nil
	})
	return out, err
}
