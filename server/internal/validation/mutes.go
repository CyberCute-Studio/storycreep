package validation

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// MuteItem is a mute of a project's list of its mutes, as the API shows it:
// what it is of, an entity and a code, and the mute, as a muted finding of
// that code on that entity holds it in a report (Finding.Mute), so that a
// client that holds the project's mutes tells which of the findings that it
// finds itself are muted, as the report does, offline (PRD FR-OFF-05, plan
// note N100).
type MuteItem struct {
	EntityType string `json:"entity_type" enum:"node,connection,branch_output,variable,board" doc:"The type of the entity that the mute is of, its owner, which a finding of the code on it is about"`
	EntityID   string `json:"entity_id" doc:"The ID of the entity that the mute is of, as a finding about it names it"`
	Code       Code   `json:"code" enum:"port_unconnected,var_read_never_written,var_written_never_read,node_unreachable,node_empty,choice_duplicate_label,dead_end,speaker_missing,board_entry_missing,connection_self,connection_parallel" doc:"The code that the mute silences on the entity, a warning's or an info's about the entity's type"`
	Mute       Mute   `json:"mute" doc:"The mute, as a report's finding of the code on the entity holds it"`
}

// MuteCursor is where a page of a project's mutes starts: after the mute of
// Code on the owner of the UUID Owner, or at the first for the zero cursor.
type MuteCursor struct {
	Owner ids.UUID
	Code  Code
}

// Mutes returns at most limit of the mutes of the project projectID, once
// the actor may read the project's content (project.Service.ReadContent):
// every mute of the project, those of owners in the trash among them, which
// come back with their owners, in the order of their owners' UUIDs and then
// of their codes, after the mute of after, or from the first for the zero
// cursor. It returns the errors of project.Service.Get, as
// project.ErrNotFound.
func (s *Service) Mutes(ctx context.Context, actor commands.Actor, projectID ids.UUID, after MuteCursor,
	limit int) ([]MuteItem, error) {
	var out []MuteItem
	err := s.projects.ReadContent(ctx, s.db, actor, projectID, func(tx pgx.Tx, ws ids.UUID) error {
		params := queries.ValidationMutePageParams{WorkspaceID: nullUUID(ws), ProjectID: nullUUID(projectID),
			AfterCode: string(after.Code), MaxRows: int32(min(limit, 1<<20))}
		if after != (MuteCursor{}) {
			params.AfterOwner = pgtype.UUID{Bytes: after.Owner, Valid: true}
		}
		rows, err := queries.New(tx).ValidationMutePage(ctx, params)
		if err != nil {
			return fmt.Errorf("validation: list the mutes: %w", err)
		}
		out = make([]MuteItem, 0, len(rows))
		for _, r := range rows {
			kind := ownerKind(r)
			out = append(out, MuteItem{EntityType: kind.String(), EntityID: ids.Encode(kind, r.OwnerID.Bytes),
				Code: Code(r.Code), Mute: Mute{Reason: r.Reason, MutedBy: encode(ids.User, r.UpdatedBy.Bytes),
					MutedAt: r.UpdatedAt.Time.UTC()}})
		}
		return nil
	})
	return out, err
}

// ownerKind returns the kind of the owner of the mute r, the one of its
// owner's columns that is not null, which the table's check makes exactly
// one.
func ownerKind(r queries.ValidationMutePageRow) ids.Kind {
	switch {
	case r.NodeID.Valid:
		return ids.Node
	case r.ConnectionID.Valid:
		return ids.Connection
	case r.BranchOutputID.Valid:
		return ids.BranchOutput
	case r.VariableID.Valid:
		return ids.Variable
	}
	return ids.Board
}
