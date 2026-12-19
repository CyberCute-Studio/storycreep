package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/annotation"
	"github.com/CyberCute-Studio/storycreep/server/internal/authoring"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/node"
)

func newAnnotationID() string { return ids.Encode(ids.Annotation, ids.New()) }

func annotationPath(project, id string) string { return projectPath(project) + "/annotations/" + id }

func boardAnnotationsPath(project, board string) string {
	return boardPath(project, board) + "/annotations"
}

// createAnnotation returns the command that creates the annotation id, of the
// kind, at x, y, 400 by 300, with the text of one paragraph.
func createAnnotation(id, board, kind string, x, y int, text string) wireCommand {
	return wireCommand{Type: "annotation.create", Payload: map[string]any{"id": id, "board_id": board, "kind": kind,
		"position": map[string]int{"x": x, "y": y}, "size": map[string]int{"width": 400, "height": 300},
		"text": paragraph(text)}}
}

// annotation adds a frame to the project's board board, as the superuser, and
// returns its ID.
func (f *rolesFixture) annotation(t *testing.T, project string) string {
	t.Helper()
	id := ids.New()
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO annotation (id, workspace_id, project_id, board_id,
		kind, text, x, y, width, height) VALUES ($1, $2, $3, $4, 'frame', $5, 0, 0, 400, 300)`, id,
		decode(t, ids.Workspace, f.ws), decode(t, ids.Project, project), decode(t, ids.Board, f.board(t, project)),
		string(paragraph("Act one"))); err != nil {
		t.Fatal(err)
	}
	return ids.Encode(ids.Annotation, id)
}

// deletedAnnotation adds an annotation as annotation does, deleted to the
// project's trash.
func (f *rolesFixture) deletedAnnotation(t *testing.T, project string) string {
	t.Helper()
	id := f.annotation(t, project)
	if _, err := f.admin.Exec(context.Background(), "UPDATE annotation SET deleted_at = now() WHERE id = $1",
		decode(t, ids.Annotation, id)); err != nil {
		t.Fatal(err)
	}
	return id
}

// annotationsOf returns the annotations that the board's list shows.
func annotationsOf(t *testing.T, h http.Handler, si signedIn, project, board string) []annotation.Annotation {
	t.Helper()
	res := call(h, http.MethodGet, boardAnnotationsPath(project, board), nil, si.header(false))
	if res.status != http.StatusOK {
		t.Fatalf("list the board's annotations: %d %s", res.status, res.body)
	}
	var page struct {
		Items []annotation.Annotation `json:"items"`
	}
	if err := json.Unmarshal(res.body, &page); err != nil {
		t.Fatal(err)
	}
	return page.Items
}

// wireJSON returns v as JSON, as the API writes it.
func wireJSON(t *testing.T, v any) string {
	t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// TestAnnotations checks the commands of a board's annotations and the routes
// that read them: a frame and a note are created, read back with their
// geometry as a node's is written, changed, and deleted; the undo of each sets
// the board back as it was; and an annotation in the trash, itself or with its
// board, is read by none.
//
// Verifies: FR-EDIT-12/AC2
func TestAnnotations(t *testing.T) {
	t.Parallel()
	s, _, owner, ws := inviteServer(t, "open", nil)
	h := s.main
	p := createProject(t, h, owner, ws, "Harbour").ID
	board := ids.Encode(ids.Board, ids.New())
	inside, outside := newNodeID(), newNodeID()
	nodeAt := func(id string, x, y int) wireCommand {
		return wireCommand{Type: "node.create", Payload: map[string]any{"id": id, "board_id": board, "type": "element",
			"position": map[string]int{"x": x, "y": y}}}
	}
	sendBatch(t, h, owner, p, wireCommand{Type: "board.create", Payload: map[string]any{"id": board, "name": "Quay"}},
		nodeAt(inside, 40, 40), nodeAt(outside, 900, 40))
	undo := func(res response) {
		t.Helper()
		steps := resultFrom(t, res).Undo
		cmds := make([]wireCommand, len(steps))
		for i, st := range steps {
			cmds[i] = wireCommand{Type: st.Type, Payload: st.Payload, ExpectedRev: st.ExpectedRev}
		}
		resultFrom(t, call(h, http.MethodPost, commandsPath(p), commandBatch(t, cmds...), owner.header(true)))
	}
	send := func(cmds ...wireCommand) response {
		t.Helper()
		res := call(h, http.MethodPost, commandsPath(p), commandBatch(t, cmds...), owner.header(true))
		resultFrom(t, res)
		return res
	}
	nodeNow := func(id string) node.Node {
		t.Helper()
		var n node.Node
		res := call(h, http.MethodGet, nodePath(p, id), nil, owner.header(false))
		if err := json.Unmarshal(res.body, &n); res.status != http.StatusOK || err != nil {
			t.Fatalf("read the node %s: %d %s", id, res.status, res.body)
		}
		return n
	}

	frame, note := ids.New(), ids.New()
	if bytes.Compare(frame[:], note[:]) > 0 {
		frame, note = note, frame
	}
	frameID, noteID := ids.Encode(ids.Annotation, frame), ids.Encode(ids.Annotation, note)
	created := createAnnotation(noteID, board, "note", 20, 60, "Is the **quay** lit?")
	created.Payload.(map[string]any)["position"] = map[string]any{"x": json.RawMessage("20.125"), "y": 60}
	res := send(createAnnotation(frameID, board, "frame", 0, 0, "Act one"), created)
	list := annotationsOf(t, h, owner, p, board)
	if len(list) != 2 || list[0].ID != frameID || list[0].Kind != "frame" || list[0].BoardID != board ||
		list[1].ID != noteID || list[1].Kind != "note" || list[1].Rev != 1 {
		t.Fatalf("the board's annotations are %+v, want the frame and the note", list)
	}
	if got := wireJSON(t, list[1].Position) + wireJSON(t, list[1].Size); got !=
		`{"x":20.13,"y":60}{"width":400,"height":300}` {
		t.Errorf("the note is at %s", got)
	}

	// The frame moves with the node and the note inside it, as one command,
	// and one operation, whose undo moves all of them back.
	before := []string{wireJSON(t, nodeNow(inside).Position), wireJSON(t, annotationsOf(t, h, owner, p, board))}
	place := func(id string, x, y int) map[string]any {
		return map[string]any{"id": id, "position": map[string]int{"x": x, "y": y}}
	}
	move := wireCommand{Type: "annotation.move", Payload: map[string]any{
		"annotations": []any{place(frameID, 100, 10), place(noteID, 120, 70)}, "nodes": []any{place(inside, 140, 50)}}}
	moved := send(move)
	result := resultFrom(t, moved)
	changed := make([]string, len(result.Revisions))
	for i, r := range result.Revisions {
		changed[i] = r.ID
	}
	slices.Sort(changed)
	want := []string{frameID, noteID, inside}
	slices.Sort(want)
	if !slices.Equal(changed, want) || len(result.Undo) != 1 || result.Undo[0].Type != string(annotation.Move) {
		t.Errorf("the frame's move changed %v, and its undo is %+v, want %v and one command", changed, result.Undo, want)
	}
	if at := wireJSON(t, nodeNow(inside).Position); at != `{"x":140,"y":50}` {
		t.Errorf("the node inside the frame is at %s", at)
	}
	if at := wireJSON(t, nodeNow(outside).Position); at != `{"x":900,"y":40}` {
		t.Errorf("the node outside the frame is at %s", at)
	}
	undo(moved)
	if at := wireJSON(t, nodeNow(inside).Position); at != before[0] {
		t.Errorf("after the undo, the node is at %s, want %s", at, before[0])
	}
	for i, a := range annotationsOf(t, h, owner, p, board) {
		if a.Rev != 3 || wireJSON(t, a.Position) != wireJSON(t, list[i].Position) {
			t.Errorf("after the undo, the annotation is %+v, want it at %s, at its third revision", a,
				wireJSON(t, list[i].Position))
		}
	}

	// A move that leaves the annotations where they are, and moves a node, is
	// undone by a move of the node alone.
	res = send(wireCommand{Type: "annotation.move", Payload: map[string]any{"annotations": []any{place(frameID, 0, 0)},
		"nodes": []any{place(inside, 48, 40)}}})
	if steps := resultFrom(t, res).Undo; len(steps) != 1 || steps[0].Type != string(node.Move) {
		t.Errorf("the undo of a move of a node alone is %+v, want a node.move", steps)
	}
	undo(res)

	// Its text and its size, each alone.
	res = send(wireCommand{Type: "annotation.update", Payload: map[string]any{"id": frameID,
		"text": paragraph("Act two")}})
	var got annotation.Annotation
	read := func(id string) response {
		return call(h, http.MethodGet, annotationPath(p, id), nil, owner.header(false))
	}
	if r := read(frameID); r.status != http.StatusOK || json.Unmarshal(r.body, &got) != nil ||
		!strings.Contains(wireJSON(t, got.Text), "Act two") || wireJSON(t, got.Size) != `{"width":400,"height":300}` {
		t.Errorf("the relabelled frame is %+v", got)
	}
	undo(res)
	res = send(wireCommand{Type: "annotation.update", Payload: map[string]any{"id": frameID,
		"size": map[string]int{"width": 640, "height": 480}}})
	if r := read(frameID); json.Unmarshal(r.body, &got) != nil || !strings.Contains(wireJSON(t, got.Text), "Act one") ||
		wireJSON(t, got.Size) != `{"width":640,"height":480}` {
		t.Errorf("the resized frame is %+v", got)
	}
	undo(res)

	// A deletion takes the frame alone, and its undo brings it back.
	res = send(wireCommand{Type: "annotation.delete", Payload: map[string]string{"id": frameID}})
	wantCode(t, "a deleted annotation", read(frameID), http.StatusNotFound, "not_found")
	if list := annotationsOf(t, h, owner, p, board); len(list) != 1 || list[0].ID != noteID {
		t.Errorf("after the frame's deletion the board has %+v", list)
	}
	if n := nodeNow(inside); n.ID != inside {
		t.Errorf("the node inside the deleted frame is %+v", n)
	}
	undo(res)
	if list := annotationsOf(t, h, owner, p, board); len(list) != 2 {
		t.Errorf("after the undo of the frame's deletion the board has %+v", list)
	}

	// The board takes its annotations to the trash with it, and brings them
	// back.
	res = send(wireCommand{Type: "board.delete", Payload: map[string]any{"id": board}})
	wantCode(t, "an annotation of a deleted board", read(noteID), http.StatusNotFound, "not_found")
	wantCode(t, "the annotations of a deleted board", call(h, http.MethodGet, boardAnnotationsPath(p, board), nil,
		owner.header(false)), http.StatusNotFound, "not_found")
	undo(res)
	if list := annotationsOf(t, h, owner, p, board); len(list) != 2 {
		t.Errorf("after the undo of the board's deletion it has %+v", list)
	}
}

// TestAnnotationRefusals checks how the API answers a command of an annotation
// that it refuses: one whose text holds what an annotation of its kind does
// not, or whose geometry or IDs are none, at the payload's field, and one of
// an annotation, or with a node, that the project does not have, or has in its
// trash; and that a conflict answers with the annotation as it is.
func TestAnnotationRefusals(t *testing.T) {
	t.Parallel()
	s, _, owner, ws := inviteServer(t, "open", nil)
	h := s.main
	p := createProject(t, h, owner, ws, "Harbour").ID
	board, gone := ids.Encode(ids.Board, ids.New()), ids.Encode(ids.Board, ids.New())
	frame, note, trashed, withBoard, n := newAnnotationID(), newAnnotationID(), newAnnotationID(), newAnnotationID(),
		newNodeID()
	gold := ids.Encode(ids.Variable, ids.New())
	sendBatch(t, h, owner, p,
		wireCommand{Type: "board.create", Payload: map[string]any{"id": board, "name": "Quay"}},
		wireCommand{Type: "board.create", Payload: map[string]any{"id": gone, "name": "Pier"}},
		wireCommand{Type: "variable.create", Payload: map[string]any{"id": gold, "key": "gold", "type": "int",
			"scope": "global"}},
		wireCommand{Type: "node.create", Payload: map[string]any{"id": n, "board_id": board, "type": "element",
			"position": map[string]int{"x": 0, "y": 0}}},
		createAnnotation(frame, board, "frame", 0, 0, "Act one"), createAnnotation(note, board, "note", 0, 0, "Lit?"),
		createAnnotation(trashed, board, "note", 0, 0, "Gone"), createAnnotation(withBoard, gone, "note", 0, 0, "Gone"))
	sendBatch(t, h, owner, p, wireCommand{Type: "annotation.delete", Payload: map[string]string{"id": trashed}},
		wireCommand{Type: "board.delete", Payload: map[string]string{"id": gone}})

	doc := func(content string) json.RawMessage {
		return json.RawMessage(`{"type":"doc","content":[` + content + `]}`)
	}
	with := func(kind string, edit map[string]any) wireCommand {
		cmd := createAnnotation(newAnnotationID(), board, kind, 0, 0, "Act one")
		maps.Copy(cmd.Payload.(map[string]any), edit)
		return cmd
	}
	update := func(id string, edit map[string]any) wireCommand {
		payload := map[string]any{"id": id}
		maps.Copy(payload, edit)
		return wireCommand{Type: "annotation.update", Payload: payload}
	}
	place := func(id string) map[string]any {
		return map[string]any{"id": id, "position": map[string]int{"x": 8, "y": 8}}
	}
	move := func(annotations, nodes []any) wireCommand {
		payload := map[string]any{"annotations": annotations}
		if nodes != nil {
			payload["nodes"] = nodes
		}
		return wireCommand{Type: "annotation.move", Payload: payload}
	}
	bold := doc(`{"type":"paragraph","content":[{"type":"text","text":"Act ","marks":[]},{"type":"text","text":"one","marks":[{"type":"bold"}]}]}`)
	value := doc(`{"type":"paragraph","content":[{"type":"text","text":"Gold: "},{"type":"valueRef","attrs":{"ref":"` + gold + `"}}]}`)
	for name, c := range map[string]struct {
		cmd   wireCommand
		field string
	}{
		"a label of two paragraphs": {with("frame", map[string]any{"text": doc(
			`{"type":"paragraph"},{"type":"paragraph"}`)}), "text"},
		"a label with a mark":          {with("frame", map[string]any{"text": bold}), "text.content[0].content[1]"},
		"a label past its length":      {with("frame", map[string]any{"text": paragraph(strings.Repeat("a", 201))}), "text"},
		"a note past its length":       {with("note", map[string]any{"text": paragraph(strings.Repeat("a", 10_001))}), "text"},
		"a note with a value":          {with("note", map[string]any{"text": value}), "text.content[0].content[1]"},
		"a frame given a note's text":  {update(frame, map[string]any{"text": bold}), "text.content[0].content[1]"},
		"an update to a value":         {update(note, map[string]any{"text": value}), "text.content[0].content[1]"},
		"no width":                     {with("note", map[string]any{"size": map[string]int{"width": 0, "height": 10}}), "size.width"},
		"a position past the canvas's": {with("note", map[string]any{"position": map[string]int{"x": 1_000_000_001, "y": 0}}), "position.x"},
		"another kind's ID":            {with("note", map[string]any{"id": newNodeID()}), "id"},
		"an ID that is taken":          {with("note", map[string]any{"id": frame}), "id"},
		"a board in the trash":         {with("note", map[string]any{"board_id": gone}), "board_id"},
		"no annotation of the project": {update(newAnnotationID(), map[string]any{"text": paragraph("x")}), "id"},
		"one in the trash":             {update(trashed, map[string]any{"text": paragraph("x")}), "id"},
		"one of a board in the trash":  {update(withBoard, map[string]any{"text": paragraph("x")}), "id"},
		"the deletion of one of a board in the trash": {wireCommand{Type: "annotation.delete",
			Payload: map[string]string{"id": withBoard}}, "id"},
		"the restoration of one of a board in the trash": {wireCommand{Type: "annotation.restore",
			Payload: map[string]string{"id": withBoard}}, "id"},
		"a move of no annotation":             {move([]any{}, []any{place(n)}), "annotations"},
		"a move of one twice":                 {move([]any{place(frame), place(frame)}, nil), "annotations[1].id"},
		"a move of one in the trash":          {move([]any{place(frame), place(trashed)}, nil), "annotations[1].id"},
		"a move with no node":                 {move([]any{place(frame)}, []any{place(newNodeID())}), "nodes[0].id"},
		"a move with an annotation as a node": {move([]any{place(frame)}, []any{place(note)}), "nodes[0].id"},
	} {
		res := call(h, http.MethodPost, commandsPath(p), commandBatch(t, c.cmd), owner.header(true))
		wantCode(t, name, res, http.StatusUnprocessableEntity, "validation_failed")
		if !strings.Contains(string(res.body), `"location":"body.commands[0].payload.`+c.field+`"`) {
			t.Errorf("%s is refused as %s, want at %s", name, res.body, c.field)
		}
	}
	// Nothing of any of them was written.
	for _, a := range annotationsOf(t, h, owner, p, board) {
		if a.Rev != 1 {
			t.Errorf("a refused command changed %+v", a)
		}
	}

	// A change that expects an older revision answers with the annotation as
	// it is now.
	sendBatch(t, h, owner, p, update(note, map[string]any{"text": paragraph("Lit, by now.")}))
	stale := update(note, map[string]any{"text": paragraph("Dark?")})
	stale.ExpectedRev = map[string]int64{note: 1}
	res := call(h, http.MethodPost, commandsPath(p), commandBatch(t, stale), owner.header(true))
	wantCode(t, "a stale change", res, http.StatusConflict, "revision_conflict")
	states, _ := res.details(t)["states"].(map[string]any)
	if now, _ := states[note].(map[string]any); now["rev"] != 2.0 || now["kind"] != "note" ||
		!strings.Contains(string(res.body), "Lit, by now.") {
		t.Errorf("the conflict's state of the note is %v", states[note])
	}
}

// TestAnnotationsNeverPublished checks that no file of a release, of its
// export, or of the draft's export holds anything of the board's frames and
// notes, and that the draft's export without them is the same.
//
// Verifies: FR-EDIT-12/AC1
func TestAnnotationsNeverPublished(t *testing.T) {
	t.Parallel()
	f := newAuthoringFixture(t)
	h := f.s.main
	if list := annotationsOf(t, h, f.owner, f.project, f.board); len(list) != 2 {
		t.Fatalf("the board has %+v, want a frame and a note", list)
	}
	draft := func() map[string][]byte {
		return exportFiles(t, h, f.owner, projectPath(f.project)+"/draft/export")
	}
	with := draft()
	for what, files := range map[string]map[string][]byte{"the release": exportFiles(t, h, f.owner,
		snapshotsPath(f.project)+"/"+f.release.ID+"/export"), "the draft": with} {
		if len(files) == 0 {
			t.Fatalf("%s has no files", what)
		}
		for name, data := range files {
			for _, held := range []string{"ann_", "annotation", frameLabel, noteText} {
				if bytes.Contains(data, []byte(held)) {
					t.Errorf("%s's %s holds %q of the board's annotations", what, name, held)
				}
			}
		}
	}
	sendBatch(t, h, f.owner, f.project,
		wireCommand{Type: "annotation.delete", Payload: map[string]string{"id": f.frame}},
		wireCommand{Type: "annotation.delete", Payload: map[string]string{"id": f.note}})
	without := draft()
	// The manifest says when the draft was exported, and of which seq.
	delete(with, "storycreep.json")
	delete(without, "storycreep.json")
	if len(with) == 0 || !maps.EqualFunc(with, without, bytes.Equal) {
		t.Errorf("the draft's export differs without the annotations: %v and %v", slices.Sorted(maps.Keys(with)),
			slices.Sorted(maps.Keys(without)))
	}
}

// TestImportAnnotations checks that an archive whose annotations section holds
// a frame and a note now imports, with both as they were, whichever IDs the
// import gives them, on the boards that the archive has them on; and that one
// whose annotation its commands would refuse is refused, naming the section,
// and writes nothing.
//
// Verifies: FR-EDIT-12/AC3, FR-DATA-01/AC1, FR-DATA-01/AC5
func TestImportAnnotations(t *testing.T) {
	t.Parallel()
	f := newAuthoringFixture(t)
	openMaintenance(t, f.s, f.d)
	files := exportedArchive(t, f)
	held := items[authoring.Annotation](t, files, "annotations.json")
	if len(held) != 2 {
		t.Fatalf("the archive holds %+v, want the frame and the note", held)
	}
	for policy, want := range map[string]string{"": authoring.PolicyRemap, "remap": authoring.PolicyRemap} {
		i := runImportTo(t, f.s, f.owner, f.ws, zipOf(t, files), policy)
		if i.Report == nil || i.Report.Policy != want || i.Report.Annotations != 2 {
			t.Fatalf("the import is %+v, with the failure %+v, want 2 annotations by %s", i.Report, i.Failure, want)
		}
		var boards struct {
			Items []struct {
				ID string `json:"id"`
			} `json:"items"`
		}
		if err := json.Unmarshal(call(f.s.main, http.MethodGet, projectPath(i.ProjectID)+"/boards", nil,
			f.owner.header(false)).body, &boards); err != nil || len(boards.Items) != 1 {
			t.Fatalf("the imported boards are %+v (%v)", boards, err)
		}
		was, now := annotationsOf(t, f.s.main, f.owner, f.project, f.board),
			annotationsOf(t, f.s.main, f.owner, i.ProjectID, boards.Items[0].ID)
		if len(now) != len(was) {
			t.Fatalf("the import has the annotations %+v, want %+v", now, was)
		}
		for j, a := range now {
			b := was[j]
			if a.ID == b.ID || a.BoardID != boards.Items[0].ID || a.ProjectID != i.ProjectID {
				t.Errorf("the imported annotation is %+v, want IDs of its own project", a)
			}
			if a.Kind != b.Kind || wireJSON(t, a.Text) != wireJSON(t, b.Text) ||
				wireJSON(t, a.Position) != wireJSON(t, b.Position) || wireJSON(t, a.Size) != wireJSON(t, b.Size) {
				t.Errorf("the annotation was imported as %s, want %s", wireJSON(t, a), wireJSON(t, b))
			}
		}
	}

	for name, c := range map[string]struct {
		edit  func(a *authoring.Annotation)
		check string
	}{
		"of a board that the archive lacks": {func(a *authoring.Annotation) {
			a.BoardID = ids.Encode(ids.Board, ids.New())
		}, "board_id"},
		"without a width": {func(a *authoring.Annotation) { a.Geometry.Width = "0" }, "size.width"},
		"whose label is of two paragraphs": {func(a *authoring.Annotation) {
			a.Text = authoring.Text(`{"type":"doc","content":[{"type":"paragraph"},{"type":"paragraph"}]}`)
		}, "text"},
		"of another kind's ID": {func(a *authoring.Annotation) { a.ID = newNodeID() }, "id"},
	} {
		edited := maps.Clone(files)
		list := items[authoring.Annotation](t, files, "annotations.json")
		i := slices.IndexFunc(list, func(a authoring.Annotation) bool { return a.Kind == "frame" })
		c.edit(&list[i])
		data, err := json.Marshal(authoring.Items[authoring.Annotation]{Items: list})
		if err != nil {
			t.Fatal(err)
		}
		resealSection(t, edited, "annotations.json", data, len(list))
		got := failedImport(t, f.s, f.owner, f.ws, zipOf(t, edited))
		if got.Code != authoring.FailContentInvalid || got.Section != "annotations" || got.Check != c.check {
			t.Errorf("an annotation %s: %+v, want content_invalid of annotations at %s", name, got, c.check)
		}
	}
}
