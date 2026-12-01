package httpserver

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
)

// contractFixtures is the directory of the API's contract fixtures.
var contractFixtures = filepath.Join("..", "..", "..", "schema", "api", "v1", "fixtures")

// contractFixture is an exchange of the API, a request and its answer, which
// a client written by hand, as the Godot addon's HTTP layer, is tested
// against (schema/api/v1/fixtures/README.md).
type contractFixture struct {
	Description string `json:"description"`
	Operation   string `json:"operation"`
	Request     struct {
		Method string `json:"method"`
		Path   string `json:"path"`
	} `json:"request"`
	Response struct {
		Status  int               `json:"status"`
		Headers map[string]string `json:"headers"`
		Body    json.RawMessage   `json:"body"`
	} `json:"response"`
}

// TestAPIContractFixtures checks that each of the API's contract fixtures is
// an exchange that the OpenAPI document describes (PRD FR-API-02): its
// request is of its operation, by the operation's method and a path that its
// path's template matches, and its answer has a status that the operation
// documents, with a body of the documented schema, and, for an error, the
// envelope of a registered code of that status, with the request's ID, as
// the server answers every error (FR-API-04 AC1). So a change of the API that
// a fixture no longer describes fails here, and the fixture changes with it,
// and with it the tests of the clients that read it.
func TestAPIContractFixtures(t *testing.T) {
	t.Parallel()
	s := newServer(loadConfig(t, nil), slog.New(slog.DiscardHandler))
	doc := s.main.OpenAPI()
	registry := doc.Components.Schemas
	type documented struct {
		method, path string
		op           *huma.Operation
	}
	operations := map[string]documented{}
	for path, item := range doc.Paths {
		for method, op := range api.Operations(item) {
			operations[op.OperationID] = documented{method: method, path: path, op: op}
		}
	}

	entries, err := os.ReadDir(contractFixtures)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		if e.IsDir() || filepath.Ext(e.Name()) != ".json" {
			continue
		}
		names = append(names, e.Name())
		data, err := os.ReadFile(filepath.Join(contractFixtures, e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		dec := json.NewDecoder(bytes.NewReader(data))
		dec.DisallowUnknownFields()
		var f contractFixture
		if err := dec.Decode(&f); err != nil {
			t.Errorf("%s: %v", e.Name(), err)
			continue
		}
		where := e.Name()
		if strings.TrimSpace(f.Description) == "" {
			t.Errorf("%s: the fixture does not say what it is", where)
		}
		d, ok := operations[f.Operation]
		if !ok {
			t.Errorf("%s: the document has no operation %q", where, f.Operation)
			continue
		}
		if f.Request.Method != d.method || !pathTemplate(d.path).MatchString(f.Request.Path) {
			t.Errorf("%s: the request %s %s is not of %s, %s %s", where, f.Request.Method, f.Request.Path,
				f.Operation, d.method, d.path)
		}
		header := http.Header{}
		for k, v := range f.Response.Headers {
			header.Set(k, v)
		}
		status := f.Response.Status
		if status >= 400 {
			schema, err := documentedError(d.op, status)
			if err != nil {
				t.Errorf("%s: %s %v", where, f.Operation, err)
				continue
			}
			checkEnvelopeOf(t, where, registry, schema, status, header, f.Response.Body)
			continue
		}
		r := d.op.Responses[strconv.Itoa(status)]
		if r == nil || r.Content["application/json"] == nil {
			t.Errorf("%s: %s documents no JSON answer of %d", where, f.Operation, status)
			continue
		}
		if ct := header.Get("Content-Type"); ct != "application/json" {
			t.Errorf("%s: Content-Type %q, want application/json", where, ct)
		}
		var v any
		if err := json.Unmarshal(f.Response.Body, &v); err != nil {
			t.Errorf("%s: the body is not JSON: %v", where, err)
			continue
		}
		res := &huma.ValidateResult{}
		huma.Validate(registry, r.Content["application/json"].Schema, huma.NewPathBuffer([]byte{}, 0),
			huma.ModeReadFromServer, v, res)
		for _, err := range res.Errors {
			t.Errorf("%s: the body does not match the documented answer: %v", where, err)
		}
	}
	if !slices.Contains(names, "whoami-workspace-token.json") {
		t.Errorf("the fixtures %q lack whoami-workspace-token.json: is %s their directory?", names, contractFixtures)
	}
}

// pathTemplate returns the expression of the paths that the template of an
// operation's path, as /api/v1/projects/{project_id}, matches: each of its
// parameters a segment of one character or more.
func pathTemplate(template string) *regexp.Regexp {
	parts := strings.Split(template, "/")
	for i, p := range parts {
		if strings.HasPrefix(p, "{") && strings.HasSuffix(p, "}") {
			parts[i] = "[^/]+"
		} else {
			parts[i] = regexp.QuoteMeta(p)
		}
	}
	return regexp.MustCompile("^" + strings.Join(parts, "/") + "$")
}
