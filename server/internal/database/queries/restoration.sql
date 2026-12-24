-- The restoration of a project's draft from a snapshot (package restoration,
-- PRD FR-SNAP-05, plan note N148), whose commands draft.restore and
-- draft.revert read every entity of the draft, in the trash or not, work out
-- what each is to be, and write those that change, many at once. Each read
-- returns whether an entity is deleted itself (trashed), and its content, a
-- JSON object of what a restoration may change of it and of what the
-- restoration reads of it, as the entity's type in package restoration
-- decodes it, an ID as a UUID, and none as the empty string; and each write
-- takes a JSON array of objects of an entity's id, trashed, and content, as
-- the read returns it. Every table is a tenant table, which a transaction of
-- its workspace reads, and the commands hold the lock of the project's row,
-- so what is read stays as it is until they write it.

-- name: DraftFolders :many
-- DraftFolders returns the project's folders of every kind.
SELECT id, (deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object('kind', kind,
    'parent', coalesce(parent_id::text, ''), 'order', "order")::jsonb AS content
FROM folder WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftBoards :many
-- DraftBoards returns the project's boards.
SELECT id, (deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object(
    'folder', coalesce(folder_id::text, ''), 'order', "order", 'name', name, 'slug', slug,
    'entry_node', coalesce(entry_node_id::text, ''))::jsonb AS content
FROM board WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftNodes :many
-- DraftNodes returns the project's nodes, each with its position in
-- hundredths of a unit, as it is stored to 2 decimal places.
SELECT id, (deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object('board', board_id, 'type', type,
    'kind', coalesce(kind, ''), 'title', title, 'text', text, 'speaker', coalesce(speaker_component_id::text, ''),
    'cover', coalesce(cover_asset_id::text, ''), 'tags', to_jsonb(tags), 'x', (x * 100)::bigint,
    'y', (y * 100)::bigint, 'is_ending', is_ending, 'target_board', coalesce(target_board_id::text, ''),
    'target_node', coalesce(target_node_id::text, ''))::jsonb AS content
FROM node WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftOutputs :many
-- DraftOutputs returns the outputs of the project's branches.
SELECT id, (deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object('board', board_id, 'node', node_id,
    'kind', kind, 'order', coalesce("order", ''))::jsonb AS content
FROM branch_output WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftConnections :many
-- DraftConnections returns the project's connections.
SELECT id, (deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object('board', board_id,
    'from', from_node_id, 'from_output', coalesce(from_output_id::text, ''), 'to', to_node_id, 'order', "order",
    'label', label)::jsonb AS content
FROM connection WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftExpressions :many
-- DraftExpressions returns the sources of the project's expressions, each
-- with its owner, whose kind is node_id's, connection_id's, or
-- branch_output_id's, whichever is not null, and its field.
SELECT node_id, connection_id, branch_output_id, field, source
FROM expression WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftVariables :many
-- DraftVariables returns the project's variables.
SELECT id, (deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object(
    'folder', coalesce(folder_id::text, ''), 'order', "order", 'scope', scope, 'board', coalesce(board_id::text, ''),
    'key', key, 'type', type, 'default', default_value, 'description', description,
    'reset_on_enter', reset_on_enter)::jsonb AS content
FROM variable WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftComponentTypes :many
-- DraftComponentTypes returns the project's component types.
SELECT id, (deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object('key', key, 'name', name)::jsonb
    AS content
FROM component_type WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftAttributes :many
-- DraftAttributes returns the attribute definitions of the project's
-- component types.
SELECT id, (deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object('component_type', component_type_id,
    'order', "order", 'key', key, 'name', name, 'type', type, 'options', to_jsonb(enum_options),
    'default', default_value, 'runtime', is_runtime)::jsonb AS content
FROM attribute_def WHERE workspace_id = @workspace_id AND project_id = @project_id;

-- name: DraftComponents :many
-- DraftComponents returns the project's components, each with its values of
-- its type's definitions, in the trash or not, by their UUIDs.
SELECT c.id, (c.deleted_at IS NOT NULL)::boolean AS trashed, jsonb_build_object(
    'component_type', c.component_type_id, 'folder', coalesce(c.folder_id::text, ''), 'order', c."order",
    'key', c.key, 'name', c.name, 'image', coalesce(c.image_asset_id::text, ''),
    'values', coalesce(v.held, '{}'::jsonb))::jsonb AS content
FROM component c
LEFT JOIN (
    SELECT a.component_id, jsonb_object_agg(a.attribute_def_id, a.value) AS held
    FROM attribute_value a WHERE a.workspace_id = @workspace_id AND a.project_id = @project_id
    GROUP BY a.component_id
) v ON v.component_id = c.id
WHERE c.workspace_id = @workspace_id AND c.project_id = @project_id;

-- name: DraftAssets :many
-- DraftAssets returns which of the assets ids the project has.
SELECT id FROM asset WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]);

-- name: AddTrashedBoards :many
-- AddTrashedBoards adds boards to the project's trash, which the restoration
-- that adds them then restores, each with a slug made of its UUID, which no
-- board has, until it is given its own, and returns the UUIDs of those that
-- it added: a row of an ID that an entity has already, which may be another
-- workspace's, is not added. Each has the revision rev, past any that an
-- entity of its ID had before (writer.resolve). So are the others below.
INSERT INTO board (id, workspace_id, project_id, "order", name, slug, rev, deleted_at, created_by, updated_by)
SELECT s.id, @workspace_id, @project_id, s.c->>'order', s.c->>'name', 'r-' || s.id::text, @rev, now(),
    @created_by, @created_by
FROM (SELECT (r.value->>'id')::uuid AS id, r.value->'content' AS c FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: AddTrashedNodes :many
-- AddTrashedNodes adds nodes, without their speakers and their covers.
INSERT INTO node (id, workspace_id, project_id, board_id, type, kind, text, x, y, rev, deleted_at, created_by,
    updated_by)
SELECT s.id, @workspace_id, @project_id, (s.c->>'board')::uuid, s.c->>'type', nullif(s.c->>'kind', ''),
    nullif(s.c->'text', 'null'::jsonb), 0, 0, @rev, now(), @created_by, @created_by
FROM (SELECT (r.value->>'id')::uuid AS id, r.value->'content' AS c FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: AddTrashedOutputs :many
-- AddTrashedOutputs adds outputs of branches.
INSERT INTO branch_output (id, workspace_id, project_id, board_id, node_id, kind, "order", rev, deleted_at,
    created_by, updated_by)
SELECT s.id, @workspace_id, @project_id, (s.c->>'board')::uuid, (s.c->>'node')::uuid, s.c->>'kind',
    nullif(s.c->>'order', ''), @rev, now(), @created_by, @created_by
FROM (SELECT (r.value->>'id')::uuid AS id, r.value->'content' AS c FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: AddTrashedConnections :many
-- AddTrashedConnections adds connections.
INSERT INTO connection (id, workspace_id, project_id, board_id, from_node_id, from_output_id, to_node_id, "order",
    label, rev, deleted_at, created_by, updated_by)
SELECT s.id, @workspace_id, @project_id, (s.c->>'board')::uuid, (s.c->>'from')::uuid,
    nullif(s.c->>'from_output', '')::uuid, (s.c->>'to')::uuid, s.c->>'order', s.c->'label', @rev, now(),
    @created_by, @created_by
FROM (SELECT (r.value->>'id')::uuid AS id, r.value->'content' AS c FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: AddTrashedVariables :many
-- AddTrashedVariables adds variables.
INSERT INTO variable (id, workspace_id, project_id, scope, board_id, "order", key, type, default_value, rev,
    deleted_at, created_by, updated_by)
SELECT s.id, @workspace_id, @project_id, s.c->>'scope', nullif(s.c->>'board', '')::uuid, s.c->>'order', s.c->>'key',
    s.c->>'type', s.c->'default', @rev, now(), @created_by, @created_by
FROM (SELECT (r.value->>'id')::uuid AS id, r.value->'content' AS c FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: AddTrashedComponentTypes :many
-- AddTrashedComponentTypes adds component types.
INSERT INTO component_type (id, workspace_id, project_id, key, name, rev, deleted_at, created_by, updated_by)
SELECT s.id, @workspace_id, @project_id, s.c->>'key', s.c->>'name', @rev, now(), @created_by, @created_by
FROM (SELECT (r.value->>'id')::uuid AS id, r.value->'content' AS c FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: AddTrashedAttributes :many
-- AddTrashedAttributes adds attribute definitions.
INSERT INTO attribute_def (id, workspace_id, project_id, component_type_id, "order", key, name, type, enum_options,
    default_value, rev, deleted_at, created_by, updated_by)
SELECT s.id, @workspace_id, @project_id, (s.c->>'component_type')::uuid, s.c->>'order', s.c->>'key', s.c->>'name',
    s.c->>'type', ARRAY(SELECT o.option FROM jsonb_array_elements_text(s.c->'options') WITH ORDINALITY
        AS o (option, place) ORDER BY o.place), s.c->'default', @rev, now(), @created_by, @created_by
FROM (SELECT (r.value->>'id')::uuid AS id, r.value->'content' AS c FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: AddTrashedComponents :many
-- AddTrashedComponents adds components, without their images and their
-- values.
INSERT INTO component (id, workspace_id, project_id, component_type_id, "order", key, name, rev, deleted_at,
    created_by, updated_by)
SELECT s.id, @workspace_id, @project_id, (s.c->>'component_type')::uuid, s.c->>'order', s.c->>'key', s.c->>'name',
    @rev, now(), @created_by, @created_by
FROM (SELECT (r.value->>'id')::uuid AS id, r.value->'content' AS c FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
ON CONFLICT (id) DO NOTHING
RETURNING id;

-- name: FreeBoardSlugs :exec
-- FreeBoardSlugs gives the boards ids slugs made of their UUIDs, so that
-- WriteDraftBoards, which gives each its own next, may give one another's.
UPDATE board SET slug = 'r-' || id::text
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]);

-- name: FreeVariableKeys :exec
-- FreeVariableKeys takes the variables ids out of those whose keys no other
-- may have, as they are once deleted, so that WriteDraftVariables, which says
-- next whether each is, may give one another's key. So do those below.
UPDATE variable SET deleted_at = now()
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]) AND deleted_at IS NULL;

-- name: FreeComponentTypeKeys :exec
UPDATE component_type SET deleted_at = now()
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]) AND deleted_at IS NULL;

-- name: FreeAttributeKeys :exec
UPDATE attribute_def SET deleted_at = now()
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]) AND deleted_at IS NULL;

-- name: FreeComponentKeys :exec
UPDATE component SET deleted_at = now()
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]) AND deleted_at IS NULL;

-- name: WriteDraftFolders :many
-- WriteDraftFolders puts folders in the project's trash, or takes them out of
-- it, and changes nothing else of them, and returns their new revisions, as
-- each write below does.
UPDATE folder f SET deleted_at = CASE WHEN s.trashed THEN coalesce(f.deleted_at, now()) END, rev = f.rev + 1,
    updated_at = now(), updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE f.workspace_id = @workspace_id AND f.project_id = @project_id AND f.id = s.id
RETURNING f.id, f.rev;

-- name: WriteDraftBoards :many
-- WriteDraftBoards writes boards' names, slugs, and entry nodes, and leaves
-- their folders, places, descriptions, and colours as they are.
UPDATE board b SET name = s.c->>'name', slug = s.c->>'slug', entry_node_id = nullif(s.c->>'entry_node', '')::uuid,
    deleted_at = CASE WHEN s.trashed THEN coalesce(b.deleted_at, now()) END, rev = b.rev + 1, updated_at = now(),
    updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed, r.value->'content' AS c
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE b.workspace_id = @workspace_id AND b.project_id = @project_id AND b.id = s.id
RETURNING b.id, b.rev;

-- name: WriteDraftNodes :many
-- WriteDraftNodes writes nodes, but for their colours and their sizes.
UPDATE node n SET title = s.c->>'title', kind = nullif(s.c->>'kind', ''), text = nullif(s.c->'text', 'null'::jsonb),
    speaker_component_id = nullif(s.c->>'speaker', '')::uuid, cover_asset_id = nullif(s.c->>'cover', '')::uuid,
    tags = ARRAY(SELECT t.tag FROM jsonb_array_elements_text(s.c->'tags') WITH ORDINALITY AS t (tag, place)
        ORDER BY t.place),
    x = (s.c->>'x')::numeric / 100, y = (s.c->>'y')::numeric / 100, is_ending = (s.c->>'is_ending')::boolean,
    target_board_id = nullif(s.c->>'target_board', '')::uuid, target_node_id = nullif(s.c->>'target_node', '')::uuid,
    deleted_at = CASE WHEN s.trashed THEN coalesce(n.deleted_at, now()) END, rev = n.rev + 1, updated_at = now(),
    updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed, r.value->'content' AS c
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE n.workspace_id = @workspace_id AND n.project_id = @project_id AND n.id = s.id
RETURNING n.id, n.rev;

-- name: WriteDraftOutputs :many
-- WriteDraftOutputs writes the kinds and the places of branches' outputs.
UPDATE branch_output o SET kind = s.c->>'kind', "order" = nullif(s.c->>'order', ''),
    deleted_at = CASE WHEN s.trashed THEN coalesce(o.deleted_at, now()) END, rev = o.rev + 1, updated_at = now(),
    updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed, r.value->'content' AS c
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE o.workspace_id = @workspace_id AND o.project_id = @project_id AND o.id = s.id
RETURNING o.id, o.rev;

-- name: WriteDraftConnections :many
-- WriteDraftConnections writes connections' ends, places, and labels.
UPDATE connection c SET from_node_id = (s.c->>'from')::uuid, from_output_id = nullif(s.c->>'from_output', '')::uuid,
    to_node_id = (s.c->>'to')::uuid, "order" = s.c->>'order', label = s.c->'label',
    deleted_at = CASE WHEN s.trashed THEN coalesce(c.deleted_at, now()) END, rev = c.rev + 1, updated_at = now(),
    updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed, r.value->'content' AS c
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE c.workspace_id = @workspace_id AND c.project_id = @project_id AND c.id = s.id
RETURNING c.id, c.rev;

-- name: WriteDraftVariables :many
-- WriteDraftVariables writes variables, but for their folders and their
-- places.
UPDATE variable v SET scope = s.c->>'scope', board_id = nullif(s.c->>'board', '')::uuid, key = s.c->>'key',
    type = s.c->>'type', default_value = s.c->'default', description = s.c->>'description',
    reset_on_enter = (s.c->>'reset_on_enter')::boolean,
    deleted_at = CASE WHEN s.trashed THEN coalesce(v.deleted_at, now()) END, rev = v.rev + 1, updated_at = now(),
    updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed, r.value->'content' AS c
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE v.workspace_id = @workspace_id AND v.project_id = @project_id AND v.id = s.id
RETURNING v.id, v.rev;

-- name: WriteDraftComponentTypes :many
-- WriteDraftComponentTypes writes component types, but for their icons.
UPDATE component_type t SET key = s.c->>'key', name = s.c->>'name',
    deleted_at = CASE WHEN s.trashed THEN coalesce(t.deleted_at, now()) END, rev = t.rev + 1, updated_at = now(),
    updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed, r.value->'content' AS c
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE t.workspace_id = @workspace_id AND t.project_id = @project_id AND t.id = s.id
RETURNING t.id, t.rev;

-- name: WriteDraftAttributes :many
-- WriteDraftAttributes writes attribute definitions.
UPDATE attribute_def a SET "order" = s.c->>'order', key = s.c->>'key', name = s.c->>'name', type = s.c->>'type',
    enum_options = ARRAY(SELECT o.option FROM jsonb_array_elements_text(s.c->'options') WITH ORDINALITY
        AS o (option, place) ORDER BY o.place),
    default_value = s.c->'default', is_runtime = (s.c->>'runtime')::boolean,
    deleted_at = CASE WHEN s.trashed THEN coalesce(a.deleted_at, now()) END, rev = a.rev + 1, updated_at = now(),
    updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed, r.value->'content' AS c
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE a.workspace_id = @workspace_id AND a.project_id = @project_id AND a.id = s.id
RETURNING a.id, a.rev;

-- name: WriteDraftComponents :many
-- WriteDraftComponents writes components, but for their folders, their
-- places, their descriptions, and their values, which WriteDraftValues does.
UPDATE component c SET key = s.c->>'key', name = s.c->>'name', image_asset_id = nullif(s.c->>'image', '')::uuid,
    deleted_at = CASE WHEN s.trashed THEN coalesce(c.deleted_at, now()) END, rev = c.rev + 1, updated_at = now(),
    updated_by = @updated_by
FROM (SELECT (r.value->>'id')::uuid AS id, (r.value->>'trashed')::boolean AS trashed, r.value->'content' AS c
    FROM jsonb_array_elements(@rows::jsonb) AS r) AS s
WHERE c.workspace_id = @workspace_id AND c.project_id = @project_id AND c.id = s.id
RETURNING c.id, c.rev;

-- name: WriteDraftValues :exec
-- WriteDraftValues gives the components of rows their values of rows, each
-- of an attribute definition, by its UUID, adding those that they lack.
INSERT INTO attribute_value (workspace_id, project_id, component_id, attribute_def_id, value)
SELECT @workspace_id, @project_id, (r.value->>'id')::uuid, v.key::uuid, v.value
FROM jsonb_array_elements(@rows::jsonb) AS r, jsonb_each(r.value->'content'->'values') AS v
ON CONFLICT (workspace_id, project_id, component_id, attribute_def_id) DO UPDATE SET value = excluded.value
    WHERE attribute_value.value <> excluded.value;

-- name: WriteDraftProject :one
-- WriteDraftProject sets the entry of the project's settings, and the host
-- functions that they declare, to those of content, which has no functions
-- for none, and returns the project's new revision.
UPDATE project SET settings = settings - 'functions' || @content::jsonb, rev = rev + 1, updated_at = now(),
    updated_by = @updated_by
WHERE workspace_id = @workspace_id AND id = @id
RETURNING rev;

-- name: InsertDraftRestoration :exec
-- InsertDraftRestoration keeps what the command command_id replaces of the
-- entities of rows, of a kind: whether each was in the trash itself, and its
-- content.
INSERT INTO draft_restoration (workspace_id, project_id, command_id, entity_kind, entity_id, content)
SELECT @workspace_id, @project_id, @command_id, @entity_kind, (r.value->>'id')::uuid, r.value - 'id'
FROM jsonb_array_elements(@rows::jsonb) AS r;

-- name: DraftRestoration :many
-- DraftRestoration returns what the command command_id of the project's
-- operation log, a restoration of the draft or the undo of one, replaced, or
-- no row once the log was compacted past it, or for any other command.
SELECT entity_kind, entity_id, content FROM draft_restoration
WHERE workspace_id = @workspace_id AND project_id = @project_id AND command_id = @command_id;
