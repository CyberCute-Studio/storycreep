-- Canvas annotations (package annotation, PRD FR-EDIT-12): the frames and the
-- notes of a project's boards. annotation is a tenant table, which a
-- transaction of its workspace reads. The commands of a project apply one
-- batch at a time, under the lock of the project's row, so what these queries
-- read of the project's annotations stays as it is until the batch changes it.
-- What is not in the project's trash is read through the live view,
-- live_annotation, which leaves out the annotations of a board in the trash
-- too (package trash).

-- name: InsertAnnotation :exec
-- InsertAnnotation adds an annotation.
INSERT INTO annotation (id, workspace_id, project_id, board_id, kind, text, x, y, width, height, created_by,
    updated_by)
VALUES (@id, @workspace_id, @project_id, @board_id, @kind, @text, @x, @y, @width, @height, @created_by,
    @created_by);

-- name: AnnotationsByID :many
-- AnnotationsByID returns the annotations of the project whose IDs are among
-- ids, whether or not they are in the trash, each with when its board was
-- deleted to the trash, as board_deleted_at, if it is there, which an
-- annotation is in with it.
SELECT sqlc.embed(annotation), b.deleted_at AS board_deleted_at
FROM annotation
JOIN board b ON b.workspace_id = annotation.workspace_id AND b.project_id = annotation.project_id
    AND b.id = annotation.board_id
WHERE annotation.workspace_id = @workspace_id AND annotation.project_id = @project_id
    AND annotation.id = ANY(@ids::uuid[]);

-- name: AnnotationRevs :many
-- AnnotationRevs returns the revisions of the project's annotations whose IDs
-- are among ids, those in the trash included, for the pipeline's check of the
-- revisions that a batch expects.
SELECT id, rev FROM annotation
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]);

-- name: MoveAnnotations :many
-- MoveAnnotations moves each of the project's annotations whose ID is among
-- ids to the position at the same index of xs and ys, unless it is there
-- already, and returns the ID and the new revision of each that it moved. The
-- arrays have one length, so their unnest calls, which PostgreSQL runs side by
-- side, pair their elements by index.
UPDATE annotation a SET x = m.x, y = m.y, rev = a.rev + 1, updated_at = now(), updated_by = @updated_by
FROM (SELECT unnest(@ids::uuid[]) AS id, unnest(@xs::numeric[]) AS x, unnest(@ys::numeric[]) AS y) AS m
WHERE a.workspace_id = @workspace_id AND a.project_id = @project_id AND a.id = m.id AND (a.x <> m.x OR a.y <> m.y)
RETURNING a.id, a.rev;

-- name: UpdateAnnotation :one
-- UpdateAnnotation sets the text and the size of the annotation, unless it has
-- both already, and returns its new revision, or no row if it has.
UPDATE annotation SET text = @text, width = @width, height = @height, rev = rev + 1, updated_at = now(),
    updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id
    AND (text <> @text OR width <> @width OR height <> @height)
RETURNING rev;

-- name: TrashAnnotation :one
-- TrashAnnotation deletes the annotation to the project's trash, unless it is
-- there already, and returns its new revision, or no row if it is.
UPDATE annotation SET deleted_at = now(), rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND deleted_at IS NULL
RETURNING rev;

-- name: RestoreAnnotation :one
-- RestoreAnnotation takes the annotation out of the project's trash, unless it
-- is not there, and returns its new revision, or no row if it is not.
UPDATE annotation SET deleted_at = NULL, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND deleted_at IS NOT NULL
RETURNING rev;

-- name: Annotation :one
-- Annotation returns an annotation of the project that is not in the trash,
-- and no row if the project has no such annotation, or it is, itself or with
-- its board.
SELECT sqlc.embed(live_annotation)
FROM live_annotation
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id;

-- name: BoardAnnotations :many
-- BoardAnnotations returns the annotations of the project's board board_id
-- that are not in the trash, in the order of their IDs, after the annotation
-- after, or from the first if after is null.
SELECT sqlc.embed(live_annotation)
FROM live_annotation
WHERE workspace_id = @workspace_id AND project_id = @project_id AND board_id = @board_id
    AND (sqlc.narg(after)::uuid IS NULL OR id > sqlc.narg(after)::uuid)
ORDER BY id
LIMIT @max_rows;
