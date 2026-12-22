package httpserver

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/apicontract"
)

// deprecatedFieldBody is the answer of a route of TestDeprecatedRoute, with a
// field that the test deprecates.
type deprecatedFieldBody struct {
	New string `json:"new"`
	Old string `json:"old"`
}

// currentBody is the answer of its other routes, a schema of the test's own,
// as deprecations may have a field of the server's.
type currentBody struct {
	Status string `json:"status"`
}

// TestDeprecatedRoute checks that a deprecated route of the server answers
// with both headers, through the server's own middleware, whether it answers
// the request or the authenticator refuses it, and that no other route does;
// and that the OpenAPI document that the server then has is one that package
// apicontract, and so CI, accepts. The routes and what they answer are the
// test's own, so that it holds whatever deprecations has, but for a field of
// the error envelope, which every operation answers.
//
// Verifies: FR-API-05/AC1
func TestDeprecatedRoute(t *testing.T) {
	s, _ := pendingServer(t, nil)
	op := func(id, path string) huma.Operation {
		return huma.Operation{OperationID: id, Method: http.MethodGet, Path: path, Summary: "A route of the test"}
	}
	type (
		fieldsOutput  struct{ Body deprecatedFieldBody }
		currentOutput struct{ Body currentBody }
	)
	answer := func(context.Context, *struct{}) (*currentOutput, error) {
		return &currentOutput{Body: currentBody{Status: "ok"}}, nil
	}
	api.Register(s.main, api.Public, op("getOldThing", "/api/v1/old-thing"), answer)
	api.Register(s.main, api.OwnAccount, op("getOldOwnThing", "/api/v1/old-own-thing"), answer, api.SessionOnly())
	api.Register(s.main, api.Public, op("getOldField", "/api/v1/old-field"),
		func(context.Context, *struct{}) (*fieldsOutput, error) { return &fieldsOutput{}, nil })
	api.Register(s.main, api.Public, op("getNewThing", "/api/v1/new-thing"), answer)
	api.Register(s.main, api.OwnAccount, op("getNewOwnThing", "/api/v1/new-own-thing"), answer, api.SessionOnly())
	mark := api.DeprecationMark{Since: "0.3.0", Date: "2027-03-01", Sunset: "2027-10-01"}
	s.main.Deprecate(
		api.Deprecation{Route: api.Route{Method: http.MethodGet, Pattern: "/api/v1/old-thing"}, DeprecationMark: mark,
			Instead: "Use `GET /api/v1/new-thing` instead."},
		api.Deprecation{Route: api.Route{Method: http.MethodGet, Pattern: "/api/v1/old-own-thing"}, DeprecationMark: mark,
			Instead: "Use `GET /api/v1/new-thing` instead."},
		api.Deprecation{Schema: "DeprecatedFieldBody", Property: "old", DeprecationMark: mark, Instead: "Read `new`."},
	)

	for _, c := range []struct {
		path       string
		status     int
		deprecated bool
	}{
		{"/api/v1/old-thing", http.StatusOK, true},
		{"/api/v1/old-own-thing", http.StatusUnauthorized, true},
		{"/api/v1/old-field", http.StatusOK, true},
		{"/api/v1/new-thing", http.StatusOK, false},
		{"/api/v1/new-own-thing", http.StatusUnauthorized, false},
	} {
		w := httptest.NewRecorder()
		s.main.ServeHTTP(w, httptest.NewRequest(http.MethodGet, c.path, nil))
		deprecation, sunset := "", ""
		if c.deprecated {
			deprecation, sunset = "@1803859200", "Fri, 01 Oct 2027 00:00:00 GMT"
		}
		if got := w.Result().Header; w.Code != c.status || got.Get("Deprecation") != deprecation || got.Get("Sunset") != sunset {
			t.Errorf("GET %s: %d, Deprecation %q, Sunset %q; want %d, %q, %q", c.path, w.Code, got.Get("Deprecation"),
				got.Get("Sunset"), c.status, deprecation, sunset)
		}
	}

	doc, err := s.main.Document()
	if err != nil {
		t.Fatal(err)
	}
	d, err := apicontract.Load(doc)
	if err != nil {
		t.Fatal(err)
	}
	old := d.Paths["/api/v1/old-thing"].Get
	want := apicontract.Deprecation(mark)
	if !old.Deprecated || old.Deprecation == nil || *old.Deprecation != want {
		t.Errorf("the document has the deprecated operation as %v, %+v; want %+v", old.Deprecated, old.Deprecation, want)
	}
	if got := d.Components.Schemas["DeprecatedFieldBody"].Properties["old"].Deprecation; got == nil || *got != want {
		t.Errorf("the document has the deprecated field with %+v; want %+v", got, want)
	}
}
