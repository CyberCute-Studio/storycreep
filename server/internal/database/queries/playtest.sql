-- Shareable playtest links (package playtest, PRD FR-PLAY-07). playtest_link
-- is a tenant table, which a transaction of its workspace reads: a request
-- made with a link names its project in the link's token, whose workspace the
-- context bootstrap finds (ProjectWorkspace, §5.4).

-- name: InsertPlaytestLink :one
-- InsertPlaytestLink adds a link that lasts @days days of 24 hours, by the
-- database's clock, which its use is held to as well, and returns when it was
-- created and when it expires, and its creator's display name.
INSERT INTO playtest_link (id, workspace_id, project_id, snapshot_id, name, token_hash, password_hash, expires_at,
    created_by)
VALUES (@id, @workspace_id, @project_id, @snapshot_id, @name, @token_hash, sqlc.narg(password_hash),
    now() + make_interval(hours => 24 * @days::integer), @created_by)
RETURNING created_at, expires_at,
    (SELECT u.display_name FROM "user" u WHERE u.id = playtest_link.created_by)::text AS creator_name;

-- name: PlaytestSnapshot :one
-- PlaytestSnapshot returns the version and the status of the project's
-- snapshot, which a link is made to, and no row if the project has none of
-- the ID.
SELECT version, status FROM snapshot WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id;

-- name: PlaytestLinks :many
-- PlaytestLinks returns the project's links that are not revoked, expired
-- ones included, whoever made them, in the order of their IDs, newest first,
-- before the link before, or from the first if before is null, each with its
-- snapshot's version, its creator's display name, and what PlaytestLinkForUse
-- holds its use to, whether it has expired, by the database's clock, and
-- whether its creator's account is active, and without the hashes of its
-- secret and its password, of which it says only whether it has one.
SELECT l.id, l.snapshot_id, s.version, l.name, (l.password_hash IS NOT NULL)::boolean AS has_password, l.expires_at,
    (l.expires_at <= now())::boolean AS expired, l.created_by, u.display_name AS creator_name,
    (u.status = 'active')::boolean AS creator_active, l.created_at
FROM playtest_link l
JOIN snapshot s ON s.workspace_id = l.workspace_id AND s.project_id = l.project_id AND s.id = l.snapshot_id
JOIN "user" u ON u.id = l.created_by
WHERE l.workspace_id = @workspace_id AND l.project_id = @project_id AND l.revoked_at IS NULL
    AND (sqlc.narg(before)::uuid IS NULL OR l.id < sqlc.narg(before)::uuid)
ORDER BY l.id DESC
LIMIT @max_rows;

-- name: RevokePlaytestLink :one
-- RevokePlaytestLink revokes the project's link, after which every request
-- made with it is refused, and returns its snapshot and its creator, or no
-- row if the project has no such link, or it is revoked already.
UPDATE playtest_link SET revoked_at = now(), updated_at = now()
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND revoked_at IS NULL
RETURNING snapshot_id, created_by;

-- name: RevokeUserPlaytestLinks :many
-- RevokeUserPlaytestLinks revokes the links that the user made in the
-- workspace that are not revoked, as removing their membership does, and
-- returns them.
UPDATE playtest_link SET revoked_at = now(), updated_at = now()
WHERE workspace_id = @workspace_id AND created_by = @created_by AND revoked_at IS NULL
RETURNING id, project_id, snapshot_id;

-- name: PlaytestLinkForUse :one
-- PlaytestLinkForUse returns the project's link whose secret has the SHA-256
-- hash token_hash, with its snapshot's version, as a request made with it
-- checks it, and no row if the project has none, or the link is revoked or
-- has expired, by the database's clock, or its creator's account is not
-- active.
SELECT l.id, l.snapshot_id, s.version, l.name, l.password_hash, l.created_by
FROM playtest_link l
JOIN snapshot s ON s.workspace_id = l.workspace_id AND s.project_id = l.project_id AND s.id = l.snapshot_id
JOIN "user" u ON u.id = l.created_by
WHERE l.workspace_id = @workspace_id AND l.project_id = @project_id AND l.token_hash = @token_hash
    AND l.revoked_at IS NULL AND l.expires_at > now() AND u.status = 'active';

-- name: LockPlaytestLinkOpen :one
-- LockPlaytestLinkOpen returns the project's link if it is one that
-- PlaytestLinkForUse returns still, and no row otherwise, by the clock as the
-- statement runs rather than as its transaction began, for a batch that a
-- tester's feedback applies once it holds the project's lock, which it may
-- have waited for. It locks the link's row until the transaction ends, so that
-- a revocation, which does not take the project's lock, waits for the batch,
-- or the batch for the revocation, after which it finds the link revoked: no
-- feedback is thus written once a revocation has been answered (FR-PLAY-07
-- AC2). The lock is FOR SHARE, as FOR KEY SHARE lets a revocation through.
SELECT l.id FROM playtest_link l
JOIN "user" u ON u.id = l.created_by
WHERE l.workspace_id = @workspace_id AND l.project_id = @project_id AND l.id = @id AND l.revoked_at IS NULL
    AND l.expires_at > clock_timestamp() AND u.status = 'active'
FOR SHARE OF l;

-- name: PlaytestFeedbackTarget :one
-- PlaytestFeedbackTarget returns what of the draft a tester's feedback is a
-- thread of, a node or a board: the node node_id, where the tester was, while
-- it is outside the trash; or else its board, of a node in the trash; or else
-- the project's entry board, entry_board; or else the project's oldest board,
-- each while it is outside the trash; and no row if the project has no board
-- outside it. The draft has the IDs of the snapshot that was played, but for
-- what has left it since.
SELECT c.node_id::uuid AS node_id, c.board_id::uuid AS board_id FROM (
    SELECT n.id AS node_id, NULL::uuid AS board_id, 1 AS place FROM live_node n
    WHERE n.workspace_id = @workspace_id AND n.project_id = @project_id AND n.id = sqlc.narg(node_id)::uuid
    UNION ALL
    SELECT NULL::uuid, b.id, 2 FROM node n
    JOIN live_board b ON b.workspace_id = n.workspace_id AND b.project_id = n.project_id AND b.id = n.board_id
    WHERE n.workspace_id = @workspace_id AND n.project_id = @project_id AND n.id = sqlc.narg(node_id)::uuid
    UNION ALL
    SELECT NULL::uuid, b.id, 3 FROM live_board b
    WHERE b.workspace_id = @workspace_id AND b.project_id = @project_id AND b.id = sqlc.narg(entry_board)::uuid
    UNION ALL
    (SELECT NULL::uuid, b.id, 4 FROM live_board b
    WHERE b.workspace_id = @workspace_id AND b.project_id = @project_id
    ORDER BY b.created_at, b.id LIMIT 1)
) c
ORDER BY c.place
LIMIT 1;
