package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"math/rand/v2"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/component"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/diff"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/published"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/schemaversion"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
	"github.com/CyberCute-Studio/storycreep/server/internal/trash"
)

// restoring is a project that the tests of a restoration of its draft change,
// and restore from its snapshots.
type restoring struct {
	t       *testing.T
	h       http.Handler
	owner   signedIn
	conn    *pgx.Conn
	ws, p   string
	project ids.UUID
	// versions counts the snapshots that release added.
	versions int
}

// newRestoring returns the project p of the workspace ws, which owner owns.
func newRestoring(t *testing.T, h http.Handler, conn *pgx.Conn, owner signedIn, ws, p string) *restoring {
	return &restoring{t: t, h: h, owner: owner, conn: conn, ws: ws, p: p, project: decode(t, ids.Project, p)}
}

// release adds a ready snapshot of the project's draft as it is, whatever
// validation finds in it, and returns its ID.
func (r *restoring) release() string {
	r.t.Helper()
	r.versions++
	res := call(r.h, http.MethodGet, projectPath(r.p)+"/draft/export", nil, r.owner.header(false))
	if res.status != http.StatusOK {
		r.t.Fatalf("the draft's export: %d %s", res.status, res.body)
	}
	files, _ := unzip(r.t, res.body)
	return addSnapshot(r.t, r.conn, decode(r.t, ids.Workspace, r.ws), r.project,
		fmt.Sprintf("7.0.%d", r.versions), "ready", ids.UUID{}, files)
}

// preview returns the diff of the draft into the snapshot id, which a user
// confirms before the draft is restored from it.
func (r *restoring) preview(id string) diff.Diff {
	r.t.Helper()
	_, d := diffOf(r.t, "the diff of the draft into the release", call(r.h, http.MethodPost, diffPath(r.p),
		diffBody(r.t, "draft", id, 5000), r.owner.header(true)))
	return d
}

// draftHash returns the content hash of the draft, as the diff of it into the
// snapshot id names it, or false for a project in the trash.
func (r *restoring) draftHash(id string) (string, bool) {
	r.t.Helper()
	res := call(r.h, http.MethodPost, diffPath(r.p), diffBody(r.t, "draft", id, 1), r.owner.header(true))
	if res.status == http.StatusNotFound {
		return "", false
	}
	_, d := diffOf(r.t, "the diff of the draft into the release", res)
	return d.From.ContentHash, true
}

// restoreCommand returns the command that restores the draft from the
// snapshot id, as the diff d was confirmed.
func restoreCommand(id string, d diff.Diff) wireCommand {
	return wireCommand{Type: "draft.restore", Payload: map[string]any{"snapshot_id": id,
		"draft_hash": d.From.ContentHash}}
}

// changes counts what d lists of the draft's content, which leaves out the
// project's name and slug, which are no part of it.
func changes(d diff.Diff) int {
	n := 0
	for _, f := range d.Project.Fields {
		if f.Field != "name" && f.Field != "slug" {
			n++
		}
	}
	for _, k := range []diff.ChangeCounts{d.Summary.Kinds.Attribute, d.Summary.Kinds.Board,
		d.Summary.Kinds.BranchOutput, d.Summary.Kinds.Component, d.Summary.Kinds.ComponentType,
		d.Summary.Kinds.Connection, d.Summary.Kinds.Node, d.Summary.Kinds.Variable} {
		n += k.Added + k.Removed + k.Modified + k.Moved + k.Cosmetic
	}
	return n
}

// wantDerived fails the test unless what the server derives of the project's
// content, the index of what it names, its documents of search, and its
// statistics, is what deriving it anew gives, and unless the workspace's
// usage is what a recount finds, once what has happened.
func (r *restoring) wantDerived(what string) {
	r.t.Helper()
	if drift := indexDrift(r.t, r.conn, r.p); len(drift) > 0 {
		r.t.Errorf("once %s, the index of what the project names is not what its content names: %q", what, drift)
	}
	if drift := searchDrift(r.t, r.conn, r.p); len(drift) > 0 {
		r.t.Errorf("once %s, the project's documents of search are not what its content holds: %q", what, drift)
	}
	if drift := statisticsDrift(r.t, r.conn, r.p); len(drift) > 0 {
		r.t.Errorf("once %s, the project's writing statistics are not what its texts count: %q", what, drift)
	}
	wantUsageCounted(r.t, r.conn, decode(r.t, ids.Workspace, r.ws), "once "+what)
	wantNamed(r.t, r.conn, r.project, "once "+what)
}

// wantState fails the test unless the project's content is want, but for what
// want lacks, which is in the trash, and is an attribute's value alone if
// exact, since an undo gives a component a value of a definition that it
// brings back, which the redo leaves the component.
func (r *restoring) wantState(what string, want map[string]undoRow, exact bool) {
	r.t.Helper()
	got := readUndoState(r.t, r.conn, r.project)
	for _, key := range slices.Sorted(maps.Keys(want)) {
		if row, ok := got[key]; !ok || !reflect.DeepEqual(row, want[key]) {
			r.t.Errorf("once %s, %s is %v, want %v", what, key, row, want[key])
		}
	}
	for _, key := range slices.Sorted(maps.Keys(got)) {
		if _, ok := want[key]; !ok && (got[key].live ||
			exact && !strings.HasPrefix(key, "attribute_value/")) {
			r.t.Errorf("once %s, the project has %s, which it did not have: %v", what, key, got[key])
		}
	}
}

// undoOf returns the commands of the undo that the answer res to a batch
// holds.
func undoOf(t *testing.T, res response) []wireCommand {
	t.Helper()
	return undoCommands(resultFrom(t, res).Undo)
}

// restoration returns a new project of the fixture, and the command that
// restores its draft from a snapshot that it has.
func (f *rolesFixture) restoration(t *testing.T) (project string, cmd wireCommand) {
	t.Helper()
	p := f.project(t, "")
	r := newRestoring(t, f.s.main, f.admin, f.as["owner"], f.ws, p)
	id := f.snapshot(t, p)
	return p, restoreCommand(id, r.preview(id))
}

// TestRestoreGivesTheRelease is the property test of a restoration of the
// draft from a release (PRD FR-SNAP-05): a project with random content, some
// of it in its trash, takes random batches of commands, and some purges of its
// trash, between which its draft is released, and restored from one of the
// releases, chosen at random. After each restoration, the draft's content is
// the release's, by its content hash and by the diff, which finds nothing
// more to change; everything that the server derives of it is what deriving it
// anew gives; each entity that it changed is at its next revision; and the
// operation log has one more operation. The undo that the answer holds, one
// command, then leaves the project as it was, entity by entity, but for what
// the restoration added again, which is in the trash; and the undo's own undo
// restores it again.
//
// Verifies: FR-SNAP-05/AC2
func TestRestoreGivesTheRelease(t *testing.T) {
	t.Parallel()
	for _, seed := range []uint64{1, 2, 3, 4} {
		t.Run(fmt.Sprint(seed), func(t *testing.T) {
			t.Parallel()
			restoreRandomly(t, seed)
		})
	}
}

// restoreRandomly runs the property test of a restoration with the seed.
func restoreRandomly(t *testing.T, seed uint64) {
	s, d, owner, ws := inviteServer(t, "open", nil)
	policy := ratelimit.DefaultPolicy()
	policy.Rates[ratelimit.Write].Limits[ratelimit.User] = 100_000
	s.limits = ratelimit.New(readyDB{s.ready}, policy)
	p := createProject(t, s.main, owner, ws, "Harbour").ID
	conn := d.Admin(t)
	r := newRestoring(t, s.main, conn, owner, ws, p)
	g := &undoGen{r: rand.New(rand.NewPCG(seed, 0x132)), ms: 1_700_000_000_000,
		asset: upload(t, s.main, owner, p, testPNG(t, 8, 8), http.StatusCreated).ID, project: p,
		actor: owner.body.UserID}
	send := func(cmds []wireCommand) response {
		return call(s.main, http.MethodPost, commandsPath(p), commandBatch(t, cmds...), owner.header(true))
	}
	random := func(n int, types []string) {
		for range n {
			typ := types[g.r.IntN(len(types))]
			if g.r.IntN(3) == 0 {
				typ = g.anyType()
			}
			g.m = readUndoModel(t, conn, r.project)
			if cmds, ok := g.batch(typ); ok {
				wantApplied(t, send(cmds), false)
			}
		}
		// The project outside its trash, and not archived, as one whose draft
		// is restored is.
		for {
			g.m = readUndoModel(t, conn, r.project)
			cmds, ok := g.batch("")
			if !ok {
				return
			}
			wantApplied(t, send(cmds), true)
		}
	}
	creations := []string{"folder.create", "board.create", "node.create", "node.create", "node.create",
		"connection.create", "connection.create", "variable.create", "variable.create", "component_type.create",
		"attribute.create", "attribute.create", "component.create", "component.create", "branch_output.create",
		"branch_output.create", "annotation.create", "comment.create"}
	edits := slices.Sorted(maps.Keys(undoGenerators))

	releases := []string{r.release()}
	random(100, creations)
	releases = append(releases, r.release())
	changed, restorations := 0, 0
	for round := range 8 {
		random(20, edits)
		if g.r.IntN(3) == 0 {
			r.purge(s)
		}
		if g.coin() {
			random(10, creations)
		}
		id := releases[g.r.IntN(len(releases))]
		releases = append(releases, r.release())
		preview := r.preview(id)
		what := fmt.Sprintf("the restoration of round %d", round)
		before, revs := readUndoState(t, conn, r.project), undoRevisions(t, conn, r.project)
		ops := operations(t, conn, r.project)
		res := send([]wireCommand{restoreCommand(id, preview)})
		if res.status != http.StatusOK {
			t.Fatalf("%s: %d %s", what, res.status, res.body)
		}
		if got := operations(t, conn, r.project); got != ops+1 {
			t.Errorf("%s wrote %d operations, want 1", what, got-ops)
		}
		for _, rev := range resultFrom(t, res).Revisions {
			// The web app's document takes the revision before from the one
			// after (beforeReplacing, document/store.ts).
			if was, ok := revs[rev.ID]; ok && rev.Rev != was+1 {
				t.Errorf("%s left %s at the revision %d, not at the one after its %d", what, rev.ID, rev.Rev, was)
			}
		}
		restorations++
		if n := changes(preview); n > 0 {
			changed++
		}
		after := r.preview(id)
		if n := changes(after); n != 0 || after.From.ContentHash != after.To.ContentHash {
			data, _ := json.Marshal(after)
			t.Fatalf("once %s has applied, the draft still differs from the release: %s", what, data)
		}
		r.wantDerived(what + " has applied")
		forward := readUndoState(t, conn, r.project)
		undo := undoOf(t, res)
		if len(undo) == 0 {
			if n := changes(preview); n > 0 {
				t.Fatalf("%s, of %d changes, has no undo", what, n)
			}
			continue
		}
		if len(undo) != 1 {
			t.Errorf("the undo of %s is %s, want one command", what, undoTypes(undo))
		}
		undone := send(undo)
		if undone.status != http.StatusOK {
			t.Fatalf("the undo of %s: %d %s", what, undone.status, undone.body)
		}
		r.wantState(what+" is undone", before, false)
		if got := r.preview(id); got.From.ContentHash != preview.From.ContentHash {
			t.Errorf("once %s is undone, the draft's content hash is not the one that it had", what)
		}
		r.wantDerived(what + " is undone")
		redone := send(undoOf(t, undone))
		if redone.status != http.StatusOK {
			t.Fatalf("the redo of %s: %d %s", what, redone.status, redone.body)
		}
		r.wantState(what+" is redone", forward, true)
		r.wantDerived(what + " is redone")
		if t.Failed() {
			return
		}
		if g.coin() {
			// Whichever of the two the next round's batches change.
			if back := send(undoOf(t, redone)); back.status != http.StatusOK {
				t.Fatalf("the undo of the redo of %s: %d %s", what, back.status, back.body)
			}
			r.wantState(what+" is undone again", before, false)
		}
	}
	if changed < restorations/2 {
		t.Errorf("only %d of %d restorations changed the draft", changed, restorations)
	}
}

// operations returns how many operations the project's log holds.
func operations(t *testing.T, conn *pgx.Conn, project ids.UUID) int {
	t.Helper()
	var n int
	if err := conn.QueryRow(context.Background(), "SELECT count(*) FROM operation WHERE project_id = $1", project).
		Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// send applies the batch of cmds as the project's owner, and returns the
// answer.
func (r *restoring) send(cmds ...wireCommand) response {
	r.t.Helper()
	return call(r.h, http.MethodPost, commandsPath(r.p), commandBatch(r.t, cmds...), r.owner.header(true))
}

// must applies the batch of cmds, which the test needs to apply, and returns
// the answer.
func (r *restoring) must(cmds ...wireCommand) response {
	r.t.Helper()
	res := r.send(cmds...)
	if res.status != http.StatusOK {
		r.t.Fatalf("%s: %d %s", undoTypes(cmds), res.status, res.body)
	}
	return res
}

// restore restores the draft from the snapshot id, as its preview shows it,
// and returns the answer.
func (r *restoring) restore(id string) response {
	r.t.Helper()
	return r.must(restoreCommand(id, r.preview(id)))
}

// wantRelease fails the test unless the draft's content is the snapshot
// id's.
func (r *restoring) wantRelease(what, id string) {
	r.t.Helper()
	if d := r.preview(id); d.From.ContentHash != d.To.ContentHash || changes(d) != 0 {
		data, _ := json.Marshal(d)
		r.t.Errorf("once %s, the draft differs from the release: %s", what, data)
	}
}

// refused fails the test unless the answer res to the batch what is a refusal
// of the status and the code, whose problem, if location is not "", is of
// that field of the first command's payload, and unless it left the project
// as before has it.
func (r *restoring) refused(what string, res response, status int, code api.Code, location string,
	before map[string]undoRow) {
	r.t.Helper()
	wantCode(r.t, what, res, status, code)
	if location != "" {
		errs, _ := res.details(r.t)["errors"].([]any)
		if len(errs) != 1 || errs[0].(map[string]any)["location"] != "body.commands[0].payload."+location {
			r.t.Errorf("%s: the refusal's problems are %v, want one of %s", what, errs, location)
		}
	}
	r.wantState(what, before, true)
}

// newRestoringProject returns a new project of a new server, and the server.
func newRestoringProject(t *testing.T) (*restoring, *server, *dbtest.Database) {
	t.Helper()
	s, d, owner, ws := inviteServer(t, "open", nil)
	p := createProject(t, s.main, owner, ws, "Harbour").ID
	return newRestoring(t, s.main, d.Admin(t), owner, ws, p), s, d
}

// harbour is a small project's content: a board of an element, a branch with
// an if, an elseif, and an else, and a jumper, with their connections, in a
// folder, a variable, a component type of two definitions, and two components
// of it.
type harbour struct {
	folder, board, quay, tide, back, when, unless, otherwise, onward, high, water, typ, mood, trust, elara, tomas string
}

// create returns the harbour, with new IDs, and the batch that creates it.
func newHarbour() (h harbour, cmds []wireCommand) {
	id := func(k ids.Kind) string { return ids.Encode(k, ids.New()) }
	h = harbour{folder: id(ids.Folder), board: id(ids.Board), quay: id(ids.Node), tide: id(ids.Node),
		back: id(ids.Node), when: id(ids.BranchOutput), unless: id(ids.BranchOutput),
		otherwise: id(ids.BranchOutput), onward: id(ids.Connection), high: id(ids.Connection),
		water: id(ids.Variable), typ: id(ids.ComponentType), mood: id(ids.AttributeDef), trust: id(ids.AttributeDef),
		elara: id(ids.Component), tomas: id(ids.Component)}
	at := func(x int) map[string]int { return map[string]int{"x": x, "y": 0} }
	cmd := func(typ string, kv ...any) { cmds = append(cmds, wireCommand{Type: typ, Payload: obj(kv...)}) }
	cmd("folder.create", "id", h.folder, "kind", "board", "name", "Act one")
	cmd("board.create", "id", h.board, "name", "Harbour", "slug", "harbour", "folder_id", h.folder)
	cmd("variable.create", "id", h.water, "key", "water", "type", "int", "scope", "global")
	cmd("component_type.create", "id", h.typ, "key", "person", "name", "Person")
	cmd("attribute.create", "id", h.mood, "component_type_id", h.typ, "key", "mood", "name", "Mood", "type", "string",
		"runtime", true)
	cmd("attribute.create", "id", h.trust, "component_type_id", h.typ, "key", "trust", "name", "Trust", "type", "int",
		"runtime", true)
	cmd("component.create", "id", h.elara, "component_type_id", h.typ, "key", "elara", "name", "Elara")
	cmd("component.create", "id", h.tomas, "component_type_id", h.typ, "key", "tomas", "name", "Tomas")
	cmd("node.create", "id", h.quay, "board_id", h.board, "type", "element", "kind", "dialogue", "title", "Quay",
		"speaker_component_id", h.elara, "position", at(0), "text", richText(mentionInline(h.tomas), textInline(" waits, "),
			valueInline(h.water)))
	cmd("node.create", "id", h.tide, "board_id", h.board, "type", "branch", "title", "Tide", "position", at(100))
	cmd("node.create", "id", h.back, "board_id", h.board, "type", "jumper", "title", "Back", "position", at(200),
		"target", map[string]any{"board_id": h.board, "node_id": h.quay})
	cmd("branch_output.create", "id", h.when, "node_id", h.tide, "condition", "water > 3")
	cmd("branch_output.create", "id", h.unless, "node_id", h.tide, "condition", "elara.trust > 3")
	cmd("branch_output.create", "id", h.otherwise, "node_id", h.tide, "else", true)
	cmd("connection.create", "id", h.onward, "from_node_id", h.quay, "to_node_id", h.tide, "on_traverse",
		"water += 1")
	cmd("connection.create", "id", h.high, "from_node_id", h.tide, "from_port", h.when, "to_node_id", h.back)
	cmd("board.set_entry_node", "id", h.board, "node_id", h.quay)
	cmd("project.update_settings", "entry", map[string]any{"board_id": h.board})
	return h, cmds
}

// TestRestoreConfirmed checks that a restoration is of the draft that its
// preview, the diff of the draft into the release, showed: the preview counts
// what it would change and names the draft by its content hash, which the
// command holds the draft to, so that a draft that changed since, by whoever
// changed it, is refused with 409 draft_changed, and nothing changes until the
// restoration is confirmed again (PRD FR-SNAP-05 AC1). It checks that a change
// of what the release does not hold, as a comment, is none of that.
//
// Verifies: FR-SNAP-05/AC1
func TestRestoreConfirmed(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	h, create := newHarbour()
	// Numbers that the database writes otherwise than the release does.
	for key, value := range map[string]float64{"salt": 1e-7, "fathoms": 1e21, "swell": 2.5} {
		create = append(create, wireCommand{Type: "variable.create", Payload: obj("id",
			ids.Encode(ids.Variable, ids.New()), "key", key, "type", "float", "scope", "global", "default", value)})
	}
	r.must(create...)
	id := r.release()
	r.must(wireCommand{Type: "node.update", Payload: obj("id", h.quay, "title", "The quay")},
		wireCommand{Type: "component.delete", Payload: obj("id", h.tomas, "force", true)})
	preview := r.preview(id)
	kinds := preview.Summary.Kinds
	if preview.From.Kind != diff.SideDraft || preview.To.ID != id || kinds.Component.Added != 1 ||
		kinds.Node.Modified != 1 || changes(preview) != 2 {
		t.Errorf("the preview is %+v from %+v into %+v, want the title changed, with the mention that the draft lost, "+
			"and the component added, from the draft into the release", preview.Summary, preview.From, preview.To)
	}

	r.must(wireCommand{Type: "variable.rename", Payload: obj("id", h.water, "key", "level")})
	before := readUndoState(t, r.conn, r.project)
	r.refused("a restoration of a draft that has changed since its preview", r.send(restoreCommand(id, preview)),
		http.StatusConflict, api.CodeDraftChanged, "draft_hash", before)
	preview = r.preview(id)
	r.must(wireCommand{Type: "comment.create", Payload: obj("id", newCommentID(), "target", h.quay, "body",
		paragraph("Is the quay flooded?"))})
	r.must(restoreCommand(id, preview))
	r.wantRelease("the draft is restored", id)

	// A draft that is the release already has nothing to restore, and
	// nothing to undo.
	res := r.restore(id)
	if body := resultFrom(t, res); len(body.Undo) != 0 || len(body.Revisions) != 0 {
		t.Errorf("a restoration that changes nothing answers %s, want no revision and nothing to undo", res.body)
	}
}

// TestRestoreKeeps checks what a restoration of the draft leaves as it was
// (PRD FR-SNAP-05 AC3): the comments and the annotations of what the draft
// still has, and those of what the release lacks with it in the trash, from
// which they come back with it; and what the published format does not hold,
// as the folders, the colours, the sizes, and the descriptions. The IDs of the
// entities that the release and the draft share, in the draft's trash or not,
// are theirs still.
//
// Verifies: FR-SNAP-05/AC3
func TestRestoreKeeps(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	h, create := newHarbour()
	r.must(create...)
	id := r.release()
	pier, crane, note, margin := ids.Encode(ids.Board, ids.New()), ids.Encode(ids.Node, ids.New()),
		ids.Encode(ids.Annotation, ids.New()), ids.Encode(ids.Annotation, ids.New())
	boat, skiff, lamp := ids.Encode(ids.ComponentType, ids.New()), ids.Encode(ids.Component, ids.New()),
		ids.Encode(ids.ComponentType, ids.New())
	buoy, tally, rope := ids.Encode(ids.Node, ids.New()), ids.Encode(ids.Variable, ids.New()),
		ids.Encode(ids.Connection, ids.New())
	kept, lost, gone, other := newCommentID(), newCommentID(), newCommentID(), newCommentID()
	at := map[string]int{"x": 10, "y": 20}
	comment := func(id, target string) wireCommand {
		return wireCommand{Type: "comment.create", Payload: obj("id", id, "target", target, "body",
			paragraph("Is this right?"))}
	}
	r.must(
		wireCommand{Type: "board.create", Payload: obj("id", pier, "name", "Pier")},
		wireCommand{Type: "node.create", Payload: obj("id", crane, "board_id", h.board, "type", "element", "position", at)},
		wireCommand{Type: "node.create", Payload: obj("id", buoy, "board_id", pier, "type", "element", "position", at)},
		wireCommand{Type: "variable.create", Payload: obj("id", tally, "key", "tally", "type", "int", "scope", "board",
			"board_id", pier)},
		wireCommand{Type: "connection.create", Payload: obj("id", rope, "from_node_id", crane, "to_node_id", h.quay)},
		wireCommand{Type: "annotation.create", Payload: obj("id", note, "board_id", h.board, "kind", "note", "position",
			at, "size", map[string]int{"width": 200, "height": 100}, "text", paragraph("Act one"))},
		wireCommand{Type: "annotation.create", Payload: obj("id", margin, "board_id", pier, "kind", "note", "position",
			at, "size", map[string]int{"width": 200, "height": 100}, "text", paragraph("Act two"))},
		wireCommand{Type: "node.update", Payload: obj("id", h.quay, "color", "teal", "title", "The quay")},
		wireCommand{Type: "node.update", Payload: obj("id", h.tide, "title", "The tide", "tags", []string{"weather"})},
		wireCommand{Type: "board.describe", Payload: obj("id", h.board, "description", "Where it starts.")},
		wireCommand{Type: "component_type.create", Payload: obj("id", lamp, "key", "lamp", "name", "Lamp")},
		wireCommand{Type: "component_type.create", Payload: obj("id", boat, "key", "boat", "name", "Boat")},
		wireCommand{Type: "component.create", Payload: obj("id", skiff, "component_type_id", boat, "key", "skiff",
			"name", "Skiff")},
		wireCommand{Type: "component.delete", Payload: obj("id", skiff)},
		comment(kept, h.quay), comment(lost, crane), comment(gone, h.back), comment(other, h.water),
		wireCommand{Type: "node.delete", Payload: obj("id", h.back)})
	r.restore(id)
	r.wantRelease("the draft is restored", id)

	state := readUndoState(t, r.conn, r.project)
	row := func(table string, kind ids.Kind, id string) undoRow {
		return state[table+"/"+decode(t, kind, id).String()]
	}
	for _, c := range []struct {
		what, table string
		kind        ids.Kind
		id          string
		live        bool
	}{
		{"the comment of a node that the restoration changed", "comment", ids.Comment, kept, true},
		{"the comment of a node that it restored from the trash", "comment", ids.Comment, gone, true},
		{"the comment of a variable", "comment", ids.Comment, other, true},
		{"the comment of a node that the release lacks", "comment", ids.Comment, lost, false},
		{"the annotation of a board of the release", "annotation", ids.Annotation, note, true},
		{"the annotation of a board that the release lacks", "annotation", ids.Annotation, margin, false},
		{"the folder", "folder", ids.Folder, h.folder, true},
		{"the board that the release lacks", "board", ids.Board, pier, false},
		{"the component type that no component is of", "component_type", ids.ComponentType, lamp, true},
		{"the component type that a component in the trash alone is of", "component_type", ids.ComponentType, boat, true},
	} {
		got := row(c.table, c.kind, c.id)
		if got.content == nil || got.live != c.live {
			t.Errorf("%s is outside the trash %t, want %t: %v", c.what, got.live, c.live, got.content)
		}
		if (c.table == "comment" || c.table == "annotation") && got.content["deleted"] != false {
			t.Errorf("%s is deleted itself: %v", c.what, got.content)
		}
	}
	if quay := row("node", ids.Node, h.quay); quay.content["color"] != "teal" || quay.content["title"] != "Quay" {
		t.Errorf("the node is %v, want its colour kept and its title restored", quay.content)
	}
	if settings, _ := row("project", ids.Project, r.p).content["settings"].(map[string]any); !reflect.DeepEqual(
		settings["entry"], map[string]any{"board_id": h.board}) {
		t.Errorf("the project's settings are %v, want its entry to name its board alone still", settings)
	}
	if tide := row("node", ids.Node, h.tide); !reflect.DeepEqual(tide.content["tags"], []any{"weather"}) ||
		tide.content["title"] != "Tide" {
		t.Errorf("the branch is %v, want its tags kept, which no release holds, and its title restored", tide.content)
	}
	if b := row("board", ids.Board, h.board); b.content["description"] == nil || b.content["folder_id"] !=
		decode(t, ids.Folder, h.folder).String() {
		t.Errorf("the board is %v, want its description and its folder kept", b.content)
	}
	// What the release lacks comes back from the trash with what was on it.
	r.must(wireCommand{Type: "board.restore", Payload: obj("id", pier)},
		wireCommand{Type: "node.restore", Payload: obj("id", crane)})
	state = readUndoState(t, r.conn, r.project)
	if !row("annotation", ids.Annotation, margin).live || !row("comment", ids.Comment, lost).live {
		t.Error("the annotation and the comment of what the release lacks did not come back with it")
	}
	if !row("node", ids.Node, buoy).live || !row("variable", ids.Variable, tally).live ||
		!row("connection", ids.Connection, rope).live {
		t.Error("the node and the variable of the board that the release lacks, or the connection of the node that it " +
			"lacks, did not come back with it")
	}
}

// TestRestoreFunctions checks that a restoration of the draft gives the project
// the host functions that it declared as the release was published, whatever
// it declares since, so that the expressions that the restoration writes, as
// those that it leaves as they are, call what the release's call; that the
// preview counts the project's change, and that of each expression that no
// longer compiles; that the undo of the restoration gives
// back those that the project declared before it, and the undo's own undo
// those of the release; and that a change of the functions, as of any of the
// project's content that a release holds, refuses a restoration that was
// previewed before it.
//
// Verifies: FR-SNAP-05/AC2
func TestRestoreFunctions(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	h, create := newHarbour()
	r.must(append([]wireCommand{{Type: "project.add_function", Payload: obj("function", hasItem)},
		{Type: "project.add_function", Payload: obj("function", giveItem)}}, create...)...)
	r.must(wireCommand{Type: "node.update", Payload: obj("id", h.quay, "on_enter", `give_item("coin", 2)`)},
		wireCommand{Type: "branch_output.update", Payload: obj("id", h.when, "condition", `has_item("lantern")`)})
	id := r.release()
	uncompiled := func() (n int) {
		t.Helper()
		if err := r.conn.QueryRow(context.Background(),
			"SELECT count(*) FROM expression WHERE project_id = $1 AND NOT is_valid", r.project).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	stale := r.preview(id)
	carries := hasItem
	carries.Name = "carries"
	r.must(wireCommand{Type: "project.change_function", Payload: obj("name", "has_item", "function", carries)},
		wireCommand{Type: "project.delete_function", Payload: obj("name", "give_item")})
	if n := uncompiled(); n != 2 {
		t.Fatalf("%d of the draft's expressions do not compile, want the 2 that call the functions", n)
	}
	before := readUndoState(t, r.conn, r.project)
	r.refused("a restoration of a draft whose functions changed since its preview", r.send(restoreCommand(id, stale)),
		http.StatusConflict, api.CodeDraftChanged, "draft_hash", before)
	preview := r.preview(id)
	var functions []string
	for _, f := range preview.Project.Fields {
		functions = append(functions, f.Function)
	}
	if want := []string{"carries", "give_item", "has_item"}; !slices.Equal(functions, want) {
		t.Errorf("the preview lists the changes of the project's functions %q, want %q", functions, want)
	}
	if preview.Summary.Modified != 3 || preview.Summary.Kinds.Project.Modified != 1 ||
		preview.Summary.Kinds.Node.Modified != 1 || preview.Summary.Kinds.BranchOutput.Modified != 1 ||
		changes(preview) != len(functions)+2 {
		t.Errorf("the preview counts %+v, want the project's change and those of the node and the branch's output "+
			"whose expressions no longer compile alone", preview.Summary)
	}

	restored := r.restore(id)
	r.wantRelease("the draft is restored", id)
	r.wantDerived("the draft is restored")
	if n := uncompiled(); n != 0 {
		t.Errorf("%d expressions do not compile once the draft is restored, want none", n)
	}
	forward := readUndoState(t, r.conn, r.project)
	undone := r.must(undoOf(t, restored)...)
	r.wantState("the restoration is undone", before, true)
	r.wantDerived("the restoration is undone")
	r.must(undoOf(t, undone)...)
	r.wantState("the restoration is redone", forward, true)
	r.wantRelease("the restoration is redone", id)
}

// TestRestoreLimits checks that a restoration holds the draft to the limits
// that the commands alone hold it to, which the published format does not: a
// release at them, of the most host functions, one with the longest
// description, and of a component type of the most attribute definitions, is
// restored, also where the draft has another definition in place of one of the
// release's, and one that is past any of them, as one that was imported may
// be, is refused, changing nothing.
//
// Verifies: FR-SNAP-05/AC2, NFR-SEC-07
func TestRestoreLimits(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	h, create := newHarbour()
	r.must(create...)
	declared := func(i int) project.HostFunction {
		return project.HostFunction{Name: fmt.Sprintf("f_%03d", i), Parameters: []project.HostFunctionParameter{},
			Returns: "int", Pure: true}
	}
	var functions, definitions []wireCommand
	for i := range project.MaxFunctions {
		f := declared(i)
		if i == 0 {
			// The longest in characters, which has twice as many bytes.
			f.Description = strings.Repeat("é", project.MaxFunctionDescription)
		}
		functions = append(functions, wireCommand{Type: "project.add_function", Payload: obj("function", f)})
	}
	define := func(key string) wireCommand {
		return wireCommand{Type: "attribute.create", Payload: obj("id", ids.Encode(ids.AttributeDef, ids.New()),
			"component_type_id", h.typ, "key", key, "name", key, "type", "bool", "runtime", true)}
	}
	// The harbour's type has two definitions.
	for i := range component.MaxAttributes - 2 {
		definitions = append(definitions, define(fmt.Sprintf("a_%03d", i)))
	}
	r.must(functions...)
	r.must(definitions...)
	id := r.release()
	r.must(wireCommand{Type: "project.delete_function", Payload: obj("name", "f_000")},
		wireCommand{Type: "attribute.delete", Payload: obj("id", h.mood)}, define("other"))
	r.restore(id)
	r.wantRelease("a release at the limits is restored", id)

	ws := decode(t, ids.Workspace, r.ws)
	before := readUndoState(t, r.conn, r.project)
	for i, c := range []struct {
		what, path, want string
		edit             func(doc map[string]any)
	}{
		{"a snapshot of one host function too many", published.SettingsPath, "declares 201 host functions",
			func(doc map[string]any) {
				doc["functions"] = append(doc["functions"].([]any), map[string]any{"name": "g",
					"parameters": []any{}, "pure": true, "returns": "int"})
			}},
		{"a snapshot of a host function whose description is too long", published.SettingsPath,
			"host function f_000 has a description of more than 500 characters", func(doc map[string]any) {
				f := doc["functions"].([]any)[0].(map[string]any)
				f["description"] = f["description"].(string) + "é"
			}},
		{"a snapshot of a component type of one definition too many", published.ComponentTypesPath,
			"component type person has more than the 100 attribute definitions", func(doc map[string]any) {
				typ := doc["componentTypes"].([]any)[0].(map[string]any)
				list := typ["attributes"].([]any)
				extra := maps.Clone(list[len(list)-1].(map[string]any))
				extra["id"], extra["key"] = ids.Encode(ids.AttributeDef, ids.New()), "z"
				typ["attributes"] = append(list, extra)
			}},
	} {
		files, _ := unzip(t, call(r.h, http.MethodGet, projectPath(r.p)+"/draft/export", nil, r.owner.header(false)).body)
		var doc map[string]any
		if err := json.Unmarshal(files[c.path], &doc); err != nil {
			t.Fatal(err)
		}
		c.edit(doc)
		data, err := schemaversion.Encode(doc)
		if err != nil {
			t.Fatal(err)
		}
		files[c.path] = data
		past := addSnapshot(t, r.conn, ws, r.project, fmt.Sprintf("8.0.%d", i), "ready", ids.UUID{}, files)
		res := r.send(restoreCommand(past, r.preview(past)))
		r.refused(c.what, res, http.StatusUnprocessableEntity, api.CodeValidationFailed, "snapshot_id", before)
		if !strings.Contains(string(res.body), c.want) {
			t.Errorf("%s is refused with %s, want it to say %q", c.what, res.body, c.want)
		}
	}
}

// TestRestoreSwappedNames checks a restoration of a draft in which entities
// have taken each other's names since the release, two boards their slugs,
// two variables, two components, and two definitions their keys, and entities
// that the release lacks the names of others, which it had: each is left with
// its own, whichever is written first, and the undo gives them back what they
// had.
//
// Verifies: FR-SNAP-05/AC2
func TestRestoreSwappedNames(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	h, create := newHarbour()
	id := func(k ids.Kind) string { return ids.Encode(k, ids.New()) }
	pier, wind, late, newer := id(ids.Board), id(ids.Variable), id(ids.Variable), id(ids.Board)
	crew := id(ids.ComponentType)
	cmd := func(typ string, kv ...any) wireCommand { return wireCommand{Type: typ, Payload: obj(kv...)} }
	r.must(append(create, cmd("board.create", "id", pier, "name", "Pier", "slug", "pier"),
		cmd("variable.create", "id", wind, "key", "wind", "type", "bool", "scope", "global"))...)
	release := r.release()
	r.must(
		cmd("board.set_slug", "id", h.board, "slug", "spare"), cmd("board.set_slug", "id", pier, "slug", "harbour"),
		cmd("board.set_slug", "id", h.board, "slug", "pier"),
		cmd("variable.rename", "id", h.water, "key", "spare"), cmd("variable.rename", "id", wind, "key", "water"),
		cmd("variable.rename", "id", h.water, "key", "wind"),
		cmd("component.set_key", "id", h.elara, "key", "spare"), cmd("component.set_key", "id", h.tomas, "key", "elara"),
		cmd("component.set_key", "id", h.elara, "key", "tomas"),
		cmd("attribute.set_key", "id", h.mood, "key", "spare"), cmd("attribute.set_key", "id", h.trust, "key", "mood"),
		cmd("attribute.set_key", "id", h.mood, "key", "trust"))
	swapped := readUndoState(t, r.conn, r.project)
	undo := undoOf(t, r.restore(release))
	r.wantRelease("the names are swapped back", release)
	r.wantDerived("the names are swapped back")
	r.must(undo...)
	r.wantState("the restoration is undone", swapped, false)

	// A board, a variable, and a component type that no component is of, which
	// the release lacks, have the names of three that it has.
	r.must(cmd("board.delete", "id", pier), cmd("variable.delete", "id", wind, "force", true),
		cmd("board.set_slug", "id", h.board, "slug", "spare"),
		cmd("variable.create", "id", late, "key", "water", "type", "int", "scope", "global"),
		cmd("board.create", "id", newer, "name", "Pier", "slug", "pier"),
		cmd("component_type.set_key", "id", h.typ, "key", "folk"),
		cmd("component_type.create", "id", crew, "key", "person", "name", "Crew"))
	before := readUndoState(t, r.conn, r.project)
	undo = undoOf(t, r.restore(release))
	r.wantRelease("the names of what it lacks are taken back", release)
	var slug string
	if err := r.conn.QueryRow(context.Background(), "SELECT slug FROM board WHERE id = $1",
		decode(t, ids.Board, newer)).Scan(&slug); err != nil || slug != "pier-2" {
		t.Errorf("the board that the release lacks has the slug %q in the trash, %v, want pier-2", slug, err)
	}
	r.must(undo...)
	r.wantState("the second restoration is undone", before, false)
	r.wantDerived("the second restoration is undone")
}

// TestRestoreTakenIDs checks a restoration of what the trash was purged of
// since the release: each entity is added again under its ID, but one whose
// ID another project has by then, which is added with a new one, by which
// everything of the release that named it names it, and which the other
// project keeps (PRD §5.2).
func TestRestoreTakenIDs(t *testing.T) {
	t.Parallel()
	r, s, _ := newRestoringProject(t)
	h, create := newHarbour()
	r.must(create...)
	release := r.release()
	r.must(wireCommand{Type: "board.delete", Payload: obj("id", h.board, "confirm", true)},
		wireCommand{Type: "component.delete", Payload: obj("id", h.elara, "force", true)},
		wireCommand{Type: "component.delete", Payload: obj("id", h.tomas, "force", true)},
		wireCommand{Type: "component_type.delete", Payload: obj("id", h.typ)},
		wireCommand{Type: "variable.delete", Payload: obj("id", h.water, "force", true)})
	r.purge(s)
	purged := readUndoState(t, r.conn, r.project)
	undo := undoOf(t, r.restore(release))
	r.wantRelease("what the trash was purged of is added again", release)
	r.wantDerived("what the trash was purged of is added again")
	redo := undoOf(t, r.must(undo...))
	r.wantState("the addition is undone", purged, false)
	r.must(redo...)
	r.wantRelease("the addition is redone", release)

	// Purged again, so that another project may take the IDs.
	r.must(wireCommand{Type: "board.delete", Payload: obj("id", h.board, "confirm", true)},
		wireCommand{Type: "component.delete", Payload: obj("id", h.elara, "force", true)},
		wireCommand{Type: "component.delete", Payload: obj("id", h.tomas, "force", true)},
		wireCommand{Type: "component_type.delete", Payload: obj("id", h.typ)},
		wireCommand{Type: "variable.delete", Payload: obj("id", h.water, "force", true)})
	r.purge(s)
	p := createProject(t, s.main, r.owner, r.ws, "Lighthouse").ID
	other := newRestoring(t, s.main, r.conn, r.owner, r.ws, p)
	// But for the folder, which the project has still.
	delete(create[1].Payload.(map[string]any), "folder_id")
	other.must(create[1:]...)
	theirs := readUndoState(t, r.conn, other.project)
	r.restore(release)
	other.wantState("the draft is restored", theirs, true)
	r.wantDerived("what another project has is added with new IDs")
	d := r.preview(release)
	k := d.Summary.Kinds
	for what, c := range map[string]struct {
		got  diff.ChangeCounts
		want int
	}{"boards": {k.Board, 1}, "nodes": {k.Node, 3}, "outputs": {k.BranchOutput, 3}, "connections": {k.Connection, 2},
		"variables": {k.Variable, 1}, "types": {k.ComponentType, 1}, "definitions": {k.Attribute, 2},
		"components": {k.Component, 2}} {
		if c.got != (diff.ChangeCounts{Added: c.want, Removed: c.want}) {
			t.Errorf("the draft's %s differ from the release's by %+v, want each under another ID, %d of them", what,
				c.got, c.want)
		}
	}
	if report := validationReport(t, s.main, r.owner, r.p); report.Counts.Errors != 0 {
		t.Errorf("the restored draft has the findings %+v, want everything that the release names found", report)
	}
}

// TestRestoreIDOnAnotherBoard checks a restoration of a board that the trash
// was purged of, one of whose nodes' IDs a node of another board has by then:
// that node stays the other board's, the release's is added under a new ID, and
// the board comes after the project's others, as the release holds no place of
// it.
func TestRestoreIDOnAnotherBoard(t *testing.T) {
	t.Parallel()
	r, s, _ := newRestoringProject(t)
	h, create := newHarbour()
	pier := ids.Encode(ids.Board, ids.New())
	r.must(create...)
	release := r.release()
	r.must(wireCommand{Type: "board.delete", Payload: obj("id", h.board, "confirm", true)})
	r.purge(s)
	r.must(wireCommand{Type: "board.create", Payload: obj("id", pier, "name", "Pier")},
		wireCommand{Type: "node.create", Payload: obj("id", h.back, "board_id", pier, "type", "jumper", "position",
			map[string]int{"x": 1, "y": 2})})
	r.restore(release)
	if k := r.preview(release).Summary.Kinds; k.Node != (diff.ChangeCounts{Added: 1, Removed: 1}) {
		t.Errorf("the draft's nodes differ from the release's by %+v, want one under another ID", k.Node)
	}
	state := readUndoState(t, r.conn, r.project)
	if back := state["node/"+decode(t, ids.Node, h.back).String()]; back.live ||
		back.content["board_id"] != decode(t, ids.Board, pier).String() {
		t.Errorf("the node that has the ID is %v, outside the trash %t, want it in the trash with its own board",
			back.content, back.live)
	}
	place := func(board string) string {
		order, _ := state["board/"+decode(t, ids.Board, board).String()].content["order"].(string)
		return order
	}
	if place(h.board) <= place(pier) {
		t.Errorf("the board that was added again is at %q, want it after the other, at %q", place(h.board), place(pier))
	}
}

// TestRestorePurged checks the undo of a restoration whose trash was purged
// since, or before it: a board that the restoration added again, under a slug
// that another board had by then, leaves that board its slug, and gives way in
// the trash to one that has taken its own since; a component has no value of a
// definition that the trash was purged of, and a node no speaker that it was
// purged of; and a variable that was of a board that the trash was purged of
// is refused with an explanation (PRD FR-SNAP-05 AC2).
//
// Verifies: FR-SNAP-05/AC2
func TestRestorePurged(t *testing.T) {
	t.Parallel()
	r, s, _ := newRestoringProject(t)
	h, create := newHarbour()
	id := func(k ids.Kind) string { return ids.Encode(k, ids.New()) }
	cmd := func(typ string, kv ...any) wireCommand { return wireCommand{Type: typ, Payload: obj(kv...)} }
	newer, fame, pier := id(ids.Board), id(ids.AttributeDef), id(ids.Board)
	quayside, third, nell := id(ids.Board), id(ids.Board), id(ids.Component)
	r.must(create...)
	release := r.release()

	r.must(cmd("board.delete", "id", h.board, "confirm", true))
	r.purge(s)
	r.must(cmd("board.create", "id", newer, "name", "Harbour", "slug", "harbour"))
	before := readUndoState(t, r.conn, r.project)
	undo := undoOf(t, r.restore(release))
	r.wantRelease("a board that the trash was purged of is added again", release)
	redo := undoOf(t, r.must(undo...))
	r.wantState("the slug is given back to the board that had it", before, false)
	r.must(redo...)
	r.wantRelease("the board is added once more", release)

	r.must(cmd("attribute.create", "id", fame, "component_type_id", h.typ, "key", "fame", "name", "Fame", "type",
		"int"), cmd("component.set_attribute", "id", h.elara, "attribute_id", fame, "value", 4),
		cmd("attribute.delete", "id", fame), cmd("component.set_key", "id", h.elara, "key", "ela"))
	undo = undoOf(t, r.restore(release))
	r.purge(s)
	r.must(undo...)
	r.wantDerived("the undo is of a component with a definition that is gone")

	// A node's speaker that was in the trash before the restoration.
	r.must(cmd("component.create", "id", nell, "component_type_id", h.typ, "key", "nell", "name", "Nell"),
		cmd("node.update", "id", h.quay, "speaker_component_id", nell),
		cmd("component.delete", "id", nell, "force", true))
	undo = undoOf(t, r.restore(release))
	r.purge(s)
	r.must(undo...)
	if quay := readUndoState(t, r.conn, r.project)["node/"+decode(t, ids.Node, h.quay).String()]; quay.content == nil ||
		quay.content["speaker_component_id"] != nil {
		t.Errorf("the node is %v, want it without the speaker that is gone", quay.content)
	}

	// The slug that the undo leaves the added board with in the trash is
	// another board's by then.
	r.must(cmd("board.create", "id", quayside, "name", "Quayside", "slug", "quayside"))
	both := r.release()
	r.must(cmd("board.delete", "id", h.board, "confirm", true))
	r.purge(s)
	r.must(cmd("board.set_slug", "id", quayside, "slug", "harbour"))
	undo = undoOf(t, r.restore(both))
	r.must(cmd("board.create", "id", third, "name", "Third", "slug", "harbour-2"))
	redo = undoOf(t, r.must(undo...))
	for board, want := range map[string]string{quayside: "harbour", third: "harbour-2", h.board: "harbour-2-2"} {
		var slug string
		if err := r.conn.QueryRow(context.Background(), "SELECT slug FROM board WHERE id = $1",
			decode(t, ids.Board, board)).Scan(&slug); err != nil || slug != want {
			t.Errorf("once the restoration is undone, a board has the slug %q, %v, want %s", slug, err, want)
		}
	}
	r.must(redo...)
	r.must(cmd("board.delete", "id", third, "confirm", true))
	r.wantRelease("the board is added once more, beside the one that took its slug", both)
	r.must(cmd("board.delete", "id", quayside, "confirm", true))

	r.must(cmd("board.create", "id", pier, "name", "Pier", "slug", "pier"),
		cmd("variable.set_scope", "id", h.water, "scope", "board", "board_id", pier),
		cmd("board.delete", "id", pier, "confirm", true))
	undo = undoOf(t, r.restore(release))
	r.purge(s)
	before = readUndoState(t, r.conn, r.project)
	r.refused("the undo gives a variable back to a board that is gone", r.send(undo...),
		http.StatusUnprocessableEntity, api.CodeValidationFailed, "command_id", before)
}

// TestRestorePurgedRevisions checks that what a restoration adds again, as the
// trash was purged of it, is at a revision past every one that it had before,
// however often it was purged, so that an undo from before the purge, which
// expects one of those, is refused rather than overwrite what the restoration
// brought back.
//
// Verifies: FR-EDIT-08/AC4
func TestRestorePurgedRevisions(t *testing.T) {
	t.Parallel()
	r, s, _ := newRestoringProject(t)
	h, create := newHarbour()
	reached := map[string]int64{}
	reach := func(res response) response {
		for _, e := range resultFrom(t, res).Revisions {
			reached[e.ID] = max(reached[e.ID], e.Rev)
		}
		return res
	}
	reach(r.must(create...))
	undo := undoOf(t, reach(r.must(wireCommand{Type: "node.update", Payload: obj("id", h.quay, "title", "The quay")})))
	reach(r.must(wireCommand{Type: "node.update", Payload: obj("id", h.quay, "title", "The old quay")}))
	release := r.release()
	var last []wireCommand
	for range 2 {
		reach(r.must(wireCommand{Type: "board.delete", Payload: obj("id", h.board, "confirm", true)},
			wireCommand{Type: "component.delete", Payload: obj("id", h.elara, "force", true)},
			wireCommand{Type: "component.delete", Payload: obj("id", h.tomas, "force", true)},
			wireCommand{Type: "component_type.delete", Payload: obj("id", h.typ)},
			wireCommand{Type: "variable.delete", Payload: obj("id", h.water, "force", true)}))
		r.purge(s)
		res := r.restore(release)
		added := map[string]bool{}
		for _, e := range resultFrom(t, res).Revisions {
			added[e.ID] = true
			if e.Rev <= reached[e.ID] {
				t.Errorf("%s is added again at the revision %d, want one past %d, which it had before", e.ID, e.Rev,
					reached[e.ID])
			}
		}
		for _, id := range []string{h.board, h.quay, h.when, h.onward, h.water, h.typ, h.mood, h.elara} {
			if !added[id] {
				t.Errorf("the restoration added %v, want %s among it", added, id)
			}
		}
		reach(res)
		last = undoOf(t, res)
		r.refused("an undo from before the purge", r.send(undo...), http.StatusConflict, api.CodeRevisionConflict, "",
			readUndoState(t, r.conn, r.project))
	}
	r.wantRelease("the undo is refused", release)

	// The undo of an addition puts a board in the trash with what is on it,
	// which comes back with it.
	r.must(last...)
	r.must(wireCommand{Type: "board.restore", Payload: obj("id", h.board)})
	if quay := readUndoState(t, r.conn, r.project)["node/"+decode(t, ids.Node, h.quay).String()]; !quay.live {
		t.Errorf("the node of a board that is restored from the trash is %v, want it back with the board", quay.content)
	}
}

// TestRestoreSharedUUIDs checks a restoration of a project in which entities
// of two kinds have one UUID, which names either only with its kind (PRD
// §5.2): each expression is its owner's, and one that another project has by
// then is given a new ID, while the other of the UUID keeps its own.
func TestRestoreSharedUUIDs(t *testing.T) {
	t.Parallel()
	r, s, _ := newRestoringProject(t)
	h, create := newHarbour()
	// as returns the connection's ID of the UUID of the node.
	as := func(node string) string { return ids.Encode(ids.Connection, decode(t, ids.Node, node)) }
	share := func(cmds []wireCommand, from, to string) {
		for _, c := range cmds {
			if p := c.Payload.(map[string]any); p["id"] == from {
				p["id"] = to
			}
		}
	}
	onward, high := as(h.quay), as(h.back)
	share(create, h.onward, onward)
	share(create, h.high, high)
	r.must(create...)
	r.must(wireCommand{Type: "node.update", Payload: obj("id", h.quay, "on_enter", "water = 1")})
	release := r.release()
	r.must(wireCommand{Type: "node.update", Payload: obj("id", h.quay, "on_enter", "water = 2")},
		wireCommand{Type: "connection.update", Payload: obj("id", onward, "on_traverse", "water += 2")})
	before := readUndoState(t, r.conn, r.project)
	undo := undoOf(t, r.restore(release))
	r.wantRelease("the scripts of a node and a connection of one UUID are restored", release)
	r.must(undo...)
	r.wantState("the scripts are undone", before, false)

	r.must(wireCommand{Type: "connection.delete", Payload: obj("id", high)})
	r.purge(s)
	other := newRestoring(t, s.main, r.conn, r.owner, r.ws, createProject(t, s.main, r.owner, r.ws, "Pier").ID)
	theirs, more := newHarbour()
	share(more, theirs.high, high)
	other.must(more...)
	r.restore(release)
	r.wantDerived("the connection is added with a new ID")
	d := r.preview(release)
	if k := d.Summary.Kinds; changes(d) != 2 || k.Connection != (diff.ChangeCounts{Added: 1, Removed: 1}) {
		t.Errorf("the draft differs from the release by %+v, want the connection under another ID alone", d.Summary)
	}
}

// purge deletes everything in the project's trash for good, as the purge of
// the trash does once its grace has passed.
func (r *restoring) purge(s *server) {
	r.t.Helper()
	for _, table := range []string{"folder", "board", "variable", "component_type", "attribute_def", "component",
		"node", "branch_output", "connection", "annotation", "comment", "quest", "quest_task"} {
		if _, err := r.conn.Exec(context.Background(), "UPDATE "+table+" SET deleted_at = deleted_at - "+
			"interval '60 days' WHERE project_id = $1 AND deleted_at IS NOT NULL", r.project); err != nil {
			r.t.Fatal(err)
		}
	}
	for {
		n, err := trash.Purge(context.Background(), s.ready.db.Load())
		if err != nil {
			r.t.Fatal(err)
		}
		if n == 0 {
			return
		}
	}
}

// TestRestoreRedoesFolders checks that what the redo of a restoration takes
// out of the trash comes with every folder above it: one whose folder was in
// the trash before the restoration, which the restoration restored, and the
// folder above that one, which the project's trash took only once the
// restoration was undone, and which the redo does not know of.
//
// Verifies: FR-SNAP-05/AC2
func TestRestoreRedoesFolders(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	id := func(k ids.Kind) string { return ids.Encode(k, ids.New()) }
	cmd := func(typ string, kv ...any) wireCommand { return wireCommand{Type: typ, Payload: obj(kv...)} }
	outer, inner, harbour := id(ids.Folder), id(ids.Folder), id(ids.Board)
	shelf, water := id(ids.Folder), id(ids.Variable)
	r.must(cmd("folder.create", "id", outer, "kind", "board", "name", "Act one"),
		cmd("folder.create", "id", inner, "kind", "board", "name", "The coast", "parent_id", outer),
		cmd("board.create", "id", harbour, "name", "Harbour", "folder_id", inner),
		cmd("folder.create", "id", shelf, "kind", "variable", "name", "The sea"),
		cmd("variable.create", "id", water, "key", "water", "type", "int", "scope", "global", "folder_id", shelf))
	release := r.release()
	r.must(cmd("board.delete", "id", harbour), cmd("variable.delete", "id", water))
	r.must(cmd("folder.delete", "id", inner), cmd("folder.delete", "id", shelf))
	undone := r.must(undoOf(t, r.restore(release))...)
	r.must(cmd("folder.delete", "id", outer))
	wantLive := func(when string) {
		t.Helper()
		state := readUndoState(t, r.conn, r.project)
		for what, key := range map[string]string{
			"the board":             "board/" + decode(t, ids.Board, harbour).String(),
			"its folder":            "folder/" + decode(t, ids.Folder, inner).String(),
			"the outer folder":      "folder/" + decode(t, ids.Folder, outer).String(),
			"the variable":          "variable/" + decode(t, ids.Variable, water).String(),
			"the variable's folder": "folder/" + decode(t, ids.Folder, shelf).String(),
		} {
			if !state[key].live {
				t.Errorf("once %s, %s is in the trash", when, what)
			}
		}
	}
	r.must(undoOf(t, undone)...)
	wantLive("the restoration is redone")
	r.must(cmd("board.delete", "id", harbour), cmd("variable.delete", "id", water))
	r.must(cmd("folder.delete", "id", inner), cmd("folder.delete", "id", shelf))
	r.must(cmd("folder.delete", "id", outer))
	r.restore(release)
	wantLive("what has every folder of its own in the trash is restored")
}

// TestRestoreConvertsValues checks that a component in the trash that the
// release lacks keeps its value of a definition whose type the restoration
// gives back, converted to that type, as a retype converts it, so that
// restoring the component from the trash brings the value back.
//
// Verifies: FR-SNAP-05/AC2
func TestRestoreConvertsValues(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	h, create := newHarbour()
	r.must(create...)
	release := r.release()
	nell := ids.Encode(ids.Component, ids.New())
	cmd := func(typ string, kv ...any) wireCommand { return wireCommand{Type: typ, Payload: obj(kv...)} }
	r.must(cmd("component.create", "id", nell, "component_type_id", h.typ, "key", "nell", "name", "Nell"),
		cmd("component.set_attribute", "id", nell, "attribute_id", h.trust, "value", 4))
	// elara.trust > 3 no longer compiles, as a number is not compared with a
	// string.
	r.must(cmd("attribute.retype", "id", h.trust, "type", "string", "conversion", "convert", "default", "none"))
	r.must(cmd("component.delete", "id", nell))
	before := readUndoState(t, r.conn, r.project)
	undo := undoOf(t, r.restore(release))
	r.wantRelease("the definition has its type again", release)
	var value string
	if err := r.conn.QueryRow(context.Background(), "SELECT value::text FROM attribute_value WHERE component_id = $1 "+
		"AND attribute_def_id = $2", decode(t, ids.Component, nell), decode(t, ids.AttributeDef, h.trust)).
		Scan(&value); err != nil || value != "4" {
		t.Errorf("the component in the trash has the value %s, %v, want the 4 that it had", value, err)
	}
	r.must(undo...)
	r.wantState("the restoration is undone", before, false)
}

// TestRestoreElseAlone checks that the undo of a restoration is refused where
// it would leave a branch an else and no conditional output, which no command
// does (PRD FR-EDIT-04): where the undo brings back the else that the
// restoration deleted, and the branch's last conditional output was deleted
// since, and where it takes the conditional output that the restoration
// brought back, and the branch was given an else since.
//
// Verifies: FR-SNAP-05/AC2
func TestRestoreElseAlone(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	id := func(k ids.Kind) string { return ids.Encode(k, ids.New()) }
	cmd := func(typ string, kv ...any) wireCommand { return wireCommand{Type: typ, Payload: obj(kv...)} }
	board, tide, when, otherwise, later := id(ids.Board), id(ids.Node), id(ids.BranchOutput), id(ids.BranchOutput),
		id(ids.BranchOutput)
	r.must(cmd("board.create", "id", board, "name", "Harbour"),
		cmd("node.create", "id", tide, "board_id", board, "type", "branch", "position", map[string]int{"x": 0, "y": 0}),
		cmd("branch_output.create", "id", when, "node_id", tide, "condition", "true"))
	release := r.release()

	r.must(cmd("branch_output.create", "id", otherwise, "node_id", tide, "else", true))
	undo := undoOf(t, r.restore(release))
	r.must(cmd("branch_output.delete", "id", when))
	r.refused("an undo that brings back the else of a branch with no conditional output", r.send(undo...),
		http.StatusUnprocessableEntity, api.CodeValidationFailed, "command_id", readUndoState(t, r.conn, r.project))

	undo = undoOf(t, r.restore(release))
	r.must(cmd("branch_output.create", "id", later, "node_id", tide, "else", true))
	r.refused("an undo that takes the last conditional output of a branch with an else", r.send(undo...),
		http.StatusUnprocessableEntity, api.CodeValidationFailed, "command_id", readUndoState(t, r.conn, r.project))
	// Once the else is deleted, the undo has what it needs.
	r.must(cmd("branch_output.delete", "id", later))
	r.must(undo...)
}

// TestRestoreSettlesKinds checks that the undo of a restoration leaves a branch
// whose outputs have changed since with an if first and elseifs after it, as
// every change of its outputs does (PRD FR-EDIT-04): one that the restoration
// put in the trash comes back before one that was added since.
//
// Verifies: FR-SNAP-05/AC2
func TestRestoreSettlesKinds(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	h, create := newHarbour()
	cmd := func(typ string, kv ...any) wireCommand { return wireCommand{Type: typ, Payload: obj(kv...)} }
	r.must(create...)
	r.must(cmd("branch_output.delete", "id", h.unless))
	release := r.release()
	r.must(cmd("branch_output.restore", "id", h.unless))
	undo := undoOf(t, r.restore(release))
	late := ids.Encode(ids.BranchOutput, ids.New())
	r.must(cmd("branch_output.create", "id", late, "node_id", h.tide, "condition", "water > 5"),
		cmd("branch_output.delete", "id", h.when, "confirm", true))
	r.must(undo...)
	state := readUndoState(t, r.conn, r.project)
	for id, want := range map[string]string{h.unless: "if", late: "elseif", h.otherwise: "else"} {
		o := state["branch_output/"+decode(t, ids.BranchOutput, id).String()]
		if !o.live || o.content["kind"] != want {
			t.Errorf("once the restoration is undone, the output is %v, outside the trash %t, want it there as an %s",
				o.content, o.live, want)
		}
	}
	r.wantDerived("the restoration is undone")
}

// TestRestoreMissingImages checks a restoration from a release that names a
// cover and a component's image that the project does not have, as one of a
// project that was imported without its assets does: it restores the rest,
// and leaves both out, though the diff of the draft into the release lists
// them still (PRD FR-SNAP-05).
func TestRestoreMissingImages(t *testing.T) {
	t.Parallel()
	r, _, _ := newRestoringProject(t)
	h, create := newHarbour()
	image := upload(t, r.h, r.owner, r.p, testPNG(t, 8, 8), http.StatusCreated).ID
	r.must(create...)
	r.must(wireCommand{Type: "node.update", Payload: obj("id", h.quay, "cover_asset_id", image)},
		wireCommand{Type: "component.set_image", Payload: obj("id", h.elara, "image_asset_id", image)})
	release := r.release()
	if _, err := r.conn.Exec(context.Background(), "DELETE FROM asset WHERE id = $1", decode(t, ids.Asset, image)); err !=
		nil {
		t.Fatal(err)
	}
	r.must(wireCommand{Type: "node.update", Payload: obj("id", h.quay, "title", "The quay")})
	r.restore(release)
	left := r.preview(release)
	var fields []string
	for _, b := range left.Boards {
		for _, c := range b.Changes {
			for _, f := range c.Fields {
				fields = append(fields, c.Kind+" "+f.Field)
			}
		}
	}
	for _, c := range left.Project.Components {
		for _, f := range c.Fields {
			fields = append(fields, c.Kind+" "+f.Field)
		}
	}
	if want := []string{"node cover", "component image"}; !slices.Equal(fields, want) {
		t.Errorf("once restored, the draft differs from the release in %v, want %v", fields, want)
	}
}

// TestRestoreRefusals checks what a restoration, and its undo, refuse,
// changing nothing: a snapshot that the project does not have, or that is not
// ready, or whose names and texts, as one that was imported may, are longer
// than the draft's may be or hold a NUL character; a payload that is not one;
// an undo of what is no restoration, or of one that the compaction dropped
// from the operation log, whose rows of what it replaced go with it, or of
// what the trash was purged of, or whose names others have; a stale undo; a
// project that is archived, or in the trash; and an API token without
// project:write.
func TestRestoreRefusals(t *testing.T) {
	t.Parallel()
	r, s, d := newRestoringProject(t)
	h, create := newHarbour()
	r.must(create...)
	release := r.release()
	hash := r.preview(release).From.ContentHash
	restore := func(id, hash string) wireCommand {
		return wireCommand{Type: "draft.restore", Payload: obj("snapshot_id", id, "draft_hash", hash)}
	}
	revert := func(id string) wireCommand {
		return wireCommand{Type: "draft.revert", Payload: obj("command_id", id)}
	}
	other := newRestoring(t, s.main, r.conn, r.owner, r.ws, createProject(t, s.main, r.owner, r.ws, "Pier").ID)
	ws := decode(t, ids.Workspace, r.ws)
	before := readUndoState(t, r.conn, r.project)
	for _, c := range []struct {
		what     string
		cmd      wireCommand
		status   int
		code     api.Code
		location string
	}{
		{"a snapshot that no project has", restore(ids.Encode(ids.Snapshot, ids.New()), hash),
			http.StatusUnprocessableEntity, api.CodeValidationFailed, "snapshot_id"},
		{"another project's snapshot", restore(other.release(), hash), http.StatusUnprocessableEntity,
			api.CodeValidationFailed, "snapshot_id"},
		{"a node's ID as a snapshot's", restore(h.quay, hash), http.StatusUnprocessableEntity,
			api.CodeValidationFailed, "snapshot_id"},
		{"a snapshot that is building", restore(addSnapshot(t, r.conn, ws, r.project, "8.0.0", "building", ids.UUID{},
			nil), hash), http.StatusConflict, api.CodeSnapshotNotReady, "snapshot_id"},
		{"a snapshot that failed", restore(addSnapshot(t, r.conn, ws, r.project, "8.0.1", "failed", ids.UUID{}, nil),
			hash), http.StatusConflict, api.CodeSnapshotNotReady, "snapshot_id"},
		{"no hash", restore(release, "sha256"), http.StatusUnprocessableEntity, api.CodeValidationFailed,
			"draft_hash"},
		{"the undo of no command", revert(ids.New().String()), http.StatusUnprocessableEntity,
			api.CodeValidationFailed, "command_id"},
		{"the undo of no UUID", revert("harbour"), http.StatusUnprocessableEntity, api.CodeValidationFailed,
			"command_id"},
	} {
		r.refused(c.what, r.send(c.cmd), c.status, c.code, c.location, before)
	}
	files, _ := unzip(t, call(r.h, http.MethodGet, projectPath(r.p)+"/draft/export", nil, r.owner.header(false)).body)
	for path, data := range files {
		files[path] = bytes.ReplaceAll(data, []byte(`"Harbour"`), []byte(`"`+strings.Repeat("Harbour", 20)+`"`))
	}
	long := addSnapshot(t, r.conn, ws, r.project, "8.0.2", "ready", ids.UUID{}, files)
	r.refused("a snapshot of a board whose name is too long", r.send(restoreCommand(long, r.preview(long))),
		http.StatusUnprocessableEntity, api.CodeValidationFailed, "snapshot_id", before)
	files, _ = unzip(t, call(r.h, http.MethodGet, projectPath(r.p)+"/draft/export", nil, r.owner.header(false)).body)
	for path, data := range files {
		files[path] = bytes.ReplaceAll(data, []byte(`"Quay"`), []byte(`"Qu\\\u0000ay"`))
	}
	null := addSnapshot(t, r.conn, ws, r.project, "8.0.3", "ready", ids.UUID{}, files)
	r.refused("a snapshot with a NUL character in a title", r.send(restoreCommand(null, r.preview(null))),
		http.StatusUnprocessableEntity, api.CodeValidationFailed, "snapshot_id", before)
	files, _ = unzip(t, call(r.h, http.MethodGet, projectPath(r.p)+"/draft/export", nil, r.owner.header(false)).body)
	for path, data := range files {
		files[path] = bytes.ReplaceAll(data, []byte(`" waits, "`), []byte(`"`+strings.Repeat("waits ", 20_000)+`"`))
	}
	text := addSnapshot(t, r.conn, ws, r.project, "8.0.4", "ready", ids.UUID{}, files)
	r.refused("a snapshot of an element whose text is too long", r.send(restoreCommand(text, r.preview(text))),
		http.StatusUnprocessableEntity, api.CodeValidationFailed, "snapshot_id", before)

	r.must(wireCommand{Type: "variable.rename", Payload: obj("id", h.water, "key", "level")},
		wireCommand{Type: "board.set_slug", Payload: obj("id", h.board, "slug", "quayside")},
		wireCommand{Type: "node.delete", Payload: obj("id", h.back)})
	undo := undoOf(t, r.restore(release))
	loose := []wireCommand{{Type: undo[0].Type, Payload: undo[0].Payload}}
	// A change since of what the restoration changed.
	r.must(wireCommand{Type: "node.update", Payload: obj("id", h.back, "title", "Return")})
	before = readUndoState(t, r.conn, r.project)
	r.refused("a stale undo", r.send(undo...), http.StatusConflict, api.CodeRevisionConflict, "", before)
	wantProblem := func(what string, code api.Code, status int) {
		t.Helper()
		before := readUndoState(t, r.conn, r.project)
		r.refused(what, r.send(loose...), status, code, "command_id", before)
	}
	taken := ids.Encode(ids.Variable, ids.New())
	r.must(wireCommand{Type: "variable.create", Payload: obj("id", taken, "key", "level", "type", "int", "scope",
		"global")})
	wantProblem("an undo whose key another variable has", api.CodeKeyTaken, http.StatusConflict)
	pier := ids.Encode(ids.Board, ids.New())
	r.must(wireCommand{Type: "variable.delete", Payload: obj("id", taken)},
		wireCommand{Type: "board.create", Payload: obj("id", pier, "name", "Quayside", "slug", "quayside")})
	wantProblem("an undo whose slug another board has", api.CodeSlugTaken, http.StatusConflict)
	r.must(wireCommand{Type: "board.set_slug", Payload: obj("id", pier, "slug", "pier")},
		wireCommand{Type: "node.delete", Payload: obj("id", h.back)})
	r.purge(s)
	wantProblem("an undo of what the trash was purged of", api.CodeValidationFailed, http.StatusUnprocessableEntity)

	// An archived project changes nothing, and a token needs project:write.
	r.must(wireCommand{Type: "project.archive"})
	before = readUndoState(t, r.conn, r.project)
	r.refused("a restoration of an archived project's draft", r.send(restoreCommand(release, r.preview(release))),
		http.StatusConflict, api.CodeProjectArchived, "", before)
	r.must(wireCommand{Type: "project.unarchive"})
	cmd := restoreCommand(release, r.preview(release))
	// One that another command of the batch restores only after it.
	r.must(wireCommand{Type: "project.delete"})
	before = readUndoState(t, r.conn, r.project)
	r.refused("a restoration of the draft of a project in the trash", r.send(cmd, wireCommand{Type: "project.restore"}),
		http.StatusUnprocessableEntity, api.CodeValidationFailed, "draft_hash", before)
	r.must(wireCommand{Type: "project.restore"})
	before = readUndoState(t, r.conn, r.project)
	for _, held := range scope.All() {
		tok := makeToken(t, r.h, r.owner, projectTokensPath(r.p), string(held))
		if held == scope.ProjectWrite || !strings.HasPrefix(string(held), "project:") {
			continue
		}
		r.refused("a restoration with a "+string(held)+" token", call(r.h, http.MethodPost, commandsPath(r.p),
			commandBatch(t, cmd), bearer(tok.Secret)), http.StatusForbidden, api.CodeInsufficientScope, "", before)
	}
	undo = undoOf(t, r.must(cmd))

	// The compaction drops what the restoration replaced with its operation.
	rows := func() (n int) {
		if err := r.conn.QueryRow(context.Background(), "SELECT count(*) FROM draft_restoration WHERE project_id = $1",
			r.project).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if rows() == 0 {
		t.Error("the restorations kept nothing of what they replaced")
	}
	if _, err := r.conn.Exec(context.Background(), "UPDATE operation SET created_at = now() - interval '1 year' "+
		"WHERE project_id = $1", r.project); err != nil {
		t.Fatal(err)
	}
	if _, err := commands.Compact(context.Background(), d.Open(t)); err != nil {
		t.Fatal(err)
	}
	if n := rows(); n != 0 {
		t.Errorf("the compaction left %d rows of what the restorations replaced", n)
	}
	before = readUndoState(t, r.conn, r.project)
	r.refused("the undo of a restoration that the compaction dropped", r.send(undo...),
		http.StatusUnprocessableEntity, api.CodeValidationFailed, "command_id", before)
}
