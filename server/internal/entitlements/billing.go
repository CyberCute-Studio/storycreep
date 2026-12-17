package entitlements

import (
	"context"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// Billing is the billing integration's side of a change of who is
// responsible for paying for a workspace's plan (PRD FR-ENT-04, FR-TEN-06):
// in hosted mode, the member to whom an owner transfers the workspace's
// ownership inherits its billing responsibility. All billing code sits
// behind the entitlements (FR-ENT-04), so the Service calls it
// (TransferBillingResponsibility), and package workspace calls the Service.
//
// The hook is inert until FR-ENT-04 gives the instance a payment provider
// and the workspaces subscriptions: no implementation exists but the one
// that does nothing, which every Service has unless Options names another,
// in every mode, so that a transfer changes nothing but the roles, and a
// self-hosted instance never bills (FR-ENT-04 AC1). The integration that
// FR-ENT-04 adds implements it, and Options names it where the Billing
// capability is on.
type Billing interface {
	// TransferResponsibility makes the account to responsible for paying for
	// the workspace's plan in place of the account from, whose ownership of
	// the workspace the transfer of the transaction tx hands over to to. It
	// runs in tx, which holds the lock of the workspace, so that an error
	// rolls the transfer back, roles and all, and the transfer commits only
	// once the responsibility has moved with it. It must not call a payment
	// provider in tx, whose locks a slow answer would hold: it records what
	// to tell the provider, which a job then tells it, once tx has
	// committed.
	TransferResponsibility(ctx context.Context, tx pgx.Tx, workspaceID, from, to ids.UUID) error
}

// noBilling is the Billing of an instance that bills nobody, every instance
// until FR-ENT-04: it does nothing.
type noBilling struct{}

func (noBilling) TransferResponsibility(context.Context, pgx.Tx, ids.UUID, ids.UUID, ids.UUID) error {
	return nil
}

// TransferBillingResponsibility makes the account to responsible for paying
// for the workspace's plan in place of the account from, as the transfer of
// the workspace's ownership in the transaction tx does (FR-TEN-06), through
// the Service's Billing, which does nothing until FR-ENT-04. An error rolls
// the transfer back.
func (s *Service) TransferBillingResponsibility(ctx context.Context, tx pgx.Tx, workspaceID, from,
	to ids.UUID) error {
	return s.billing.TransferResponsibility(ctx, tx, workspaceID, from, to)
}
