package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

// The API of the deprecations' tests, whose operations hold a Leaf at each
// place where a schema may hold another.
type (
	depLeaf struct {
		Name string `json:"name"`
		Old  string `json:"old,omitempty" doc:"The name before"`
		Must string `json:"must"`
	}
	depHolder struct {
		Leaves []depLeaf          `json:"leaves"`
		ByKey  map[string]depLeaf `json:"by_key,omitempty"`
	}
	depFar struct {
		Holder *depHolder `json:"holder"`
	}
	depPlain struct {
		Colour string `json:"colour"`
	}
	depHeld struct {
		Leaf depLeaf `json:"leaf" doc:"A leaf of its own"`
	}
	depList struct {
		Sort string `query:"sort" doc:"The order"`
		All  bool   `query:"all" required:"true"`
	}
	depTagged struct {
		IfNoneMatch string `header:"If-None-Match"`
	}
	depAnswer[T any] struct{ Body T }
	depTake[T any]   struct{ Body T }
)

// depMux returns a Mux with the operations of the deprecations' tests, whose
// Authenticator refuses every request without an Authorization header, and
// whose rate limit refuses every request while refuse is set.
func depMux(t *testing.T, refuse *error) *Mux {
	t.Helper()
	m := NewMux(MuxOptions{
		RateLimit: refusing{refuse},
		Authenticate: func(ctx huma.Context, _ scope.Scope) (context.Context, error) {
			if ctx.Header("Authorization") == "" {
				return nil, NewError(CodeUnauthenticated)
			}
			return ctx.Context(), nil
		},
	})
	op := func(id, method, path string) huma.Operation {
		return huma.Operation{OperationID: id, Method: method, Path: path, Description: "It is " + id + "."}
	}
	Register(m, Public, op("getPlain", http.MethodGet, "/api/plain"),
		func(context.Context, *struct{}) (*depAnswer[depPlain], error) { return &depAnswer[depPlain]{}, nil })
	Register(m, Public, op("listPlain", http.MethodGet, "/api/plains"),
		func(context.Context, *depList) (*depAnswer[depPlain], error) { return &depAnswer[depPlain]{}, nil })
	Register(m, OwnAccount, op("tagged", http.MethodGet, "/api/tagged"),
		func(_ context.Context, in *depTagged) (*depAnswer[depPlain], error) {
			switch in.IfNoneMatch {
			case `"a"`:
				return nil, NotModified(`"a"`)
			case "fail":
				return nil, errors.New("a failure")
			}
			return &depAnswer[depPlain]{}, nil
		}, SessionOnly())
	Register(m, Public, op("getFar", http.MethodGet, "/api/far"),
		func(context.Context, *struct{}) (*depAnswer[depFar], error) { return &depAnswer[depFar]{}, nil })
	Register(m, Public, op("putHeld", http.MethodPut, "/api/held"),
		func(context.Context, *depTake[depHeld]) (*struct{}, error) { return nil, nil })
	return m
}

type refusing struct{ err *error }

func (l refusing) Take(huma.Context, Bucket) error { return *l.err }
func (refusing) Doc(Bucket, Callers) string        { return "" }

// mark returns the mark of a deprecation of 0.3.0 with the sunset.
func mark(sunset string) DeprecationMark {
	return DeprecationMark{Since: "0.3.0", Date: "2027-03-01", Sunset: sunset}
}

// TestDeprecate checks that each answer of an operation that is deprecated,
// or that takes or answers a deprecated part, wherever its schemas hold it,
// has the Deprecation and Sunset headers, whether the operation answers, or
// it or what runs before it refuses the request, and that no other operation
// has them; and that the OpenAPI document marks each part, and documents the
// headers.
//
// Verifies: FR-API-05/AC1
func TestDeprecate(t *testing.T) {
	var refuse error
	m := depMux(t, &refuse)
	tagged, listed := Route{http.MethodGet, "/api/tagged"}, Route{http.MethodGet, "/api/plains"}
	m.Deprecate(
		Deprecation{Route: tagged, DeprecationMark: mark("2027-12-01"), Instead: "Use `GET /api/plain` instead."},
		Deprecation{Route: listed, Parameter: "sort", DeprecationMark: mark("2027-11-01"), Instead: "Sort it yourself."},
		Deprecation{Schema: "DepLeaf", Property: "old", DeprecationMark: mark("2027-10-01"), Instead: "Read `name`."},
	)

	const day = "@1803859200" // 2027-03-01T00:00:00Z
	oct, nov, dec := "Fri, 01 Oct 2027 00:00:00 GMT", "Mon, 01 Nov 2027 00:00:00 GMT", "Wed, 01 Dec 2027 00:00:00 GMT"
	signedIn := http.Header{"Authorization": {"x"}}
	with := func(h http.Header, name, value string) http.Header {
		h = h.Clone()
		h.Set(name, value)
		return h
	}
	for _, c := range []struct {
		name, method, path string
		header             http.Header
		body               string
		limited            bool
		status             int
		sunset             string
	}{
		{"an operation", http.MethodGet, "/api/tagged", signedIn, "", false, 200, dec},
		{"a HEAD of it", http.MethodHead, "/api/tagged", signedIn, "", false, 200, dec},
		{"its 304", http.MethodGet, "/api/tagged", with(signedIn, "If-None-Match", `"a"`), "", false, 304, dec},
		{"its failure", http.MethodGet, "/api/tagged", with(signedIn, "If-None-Match", "fail"), "", false, 500, dec},
		{"without credentials", http.MethodGet, "/api/tagged", nil, "", false, 401, dec},
		{"over its limit", http.MethodGet, "/api/tagged", signedIn, "", true, 429, dec},
		{"a parameter that the request has", http.MethodGet, "/api/plains?all=true&sort=a", nil, "", false, 200, nov},
		{"a parameter that it does not", http.MethodGet, "/api/plains?all=true", nil, "", false, 200, nov},
		{"a request that is not valid", http.MethodGet, "/api/plains?all=x", nil, "", false, 422, nov},
		{"a field deep in an answer", http.MethodGet, "/api/far", nil, "", false, 200, oct},
		{"a field deep in a request", http.MethodPut, "/api/held", nil, `{"leaf":{"name":"a","must":"b"}}`, false, 204, oct},
		{"an operation without any", http.MethodGet, "/api/plain", nil, "", false, 200, ""},
		{"a method that no operation takes", http.MethodPost, "/api/tagged", nil, "", false, 405, ""},
	} {
		refuse = nil
		if c.limited {
			refuse = NewError(CodeRateLimited)
		}
		res := serveWith(m, c.method, c.path, c.header, c.body)
		want := []string{day}
		wantSunset := []string{c.sunset}
		if c.sunset == "" {
			want, wantSunset = nil, nil
		}
		if res.status != c.status || fmt.Sprint(res.header.Values(DeprecationHeader)) != fmt.Sprint(want) ||
			fmt.Sprint(res.header.Values(SunsetHeader)) != fmt.Sprint(wantSunset) {
			t.Errorf("%s: %d, Deprecation %q, Sunset %q; want %d, %q, %q", c.name, res.status,
				res.header.Values(DeprecationHeader), res.header.Values(SunsetHeader), c.status, want, wantSunset)
		}
	}

	doc := m.OpenAPI()
	op := doc.Paths["/api/tagged"].Get
	wantNote := "**Deprecated** since 0.3.0, and supported until 2027-12-01, and in the two minor releases after " +
		"0.3.0, at least. Use `GET /api/plain` instead.\n\nIt is tagged."
	if !op.Deprecated || op.Extensions[deprecationExtension] != mark("2027-12-01") || op.Description != wantNote {
		t.Errorf("the operation is documented as %v, %v, %q", op.Deprecated, op.Extensions, op.Description)
	}
	for _, p := range doc.Paths["/api/plains"].Get.Parameters {
		if want := p.Name == "sort"; p.Deprecated != want || (p.Extensions[deprecationExtension] != nil) != want ||
			strings.HasSuffix(p.Description, "Sort it yourself. The order") != want {
			t.Errorf("the parameter %s is documented as %v, %v, %q", p.Name, p.Deprecated, p.Extensions, p.Description)
		}
	}
	for name, p := range doc.Components.Schemas.Map()["DepLeaf"].Properties {
		if want := name == "old"; p.Deprecated != want || (p.Extensions[deprecationExtension] != nil) != want ||
			strings.HasSuffix(p.Description, "Read `name`. The name before") != want {
			t.Errorf("the field %s is documented as %v, %v, %q", name, p.Deprecated, p.Extensions, p.Description)
		}
	}
	for path, item := range doc.Paths {
		for method, op := range Operations(item) {
			for status, r := range op.Responses {
				for _, name := range []string{DeprecationHeader, SunsetHeader} {
					if want := path != "/api/plain"; (r.Headers[name] != nil) != want {
						t.Errorf("%s %s documents %s with %s: %v, want %v", method, path, name, status, !want, want)
					}
				}
			}
		}
	}
	if d := doc.Paths["/api/far"].Get.Responses["200"].Headers[SunsetHeader].Schema.Description; !strings.Contains(d,
		"may lack the field `DepLeaf.old`, 2027-10-01") {
		t.Errorf("the Sunset header of an operation that answers a deprecated field does not name it: %q", d)
	}
}

// serveWith is serve with header, and body as JSON.
func serveWith(m http.Handler, method, path string, header http.Header, body string) response {
	return serve(withHeader(m, header), method, path, "application/json", []byte(body))
}

func withHeader(h http.Handler, header http.Header) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for name, values := range header {
			r.Header[name] = values
		}
		h.ServeHTTP(w, r)
	})
}

// TestDeprecateFirstSunset checks which deprecation's headers an operation
// with several sends: its own, or else its parts' whose sunset comes first,
// in whatever order they are declared.
func TestDeprecateFirstSunset(t *testing.T) {
	far := Route{http.MethodGet, "/api/far"}
	own := Deprecation{Route: far, DeprecationMark: mark("2028-01-01"), Instead: "Stop."}
	old := Deprecation{Schema: "DepLeaf", Property: "old", DeprecationMark: mark("2027-10-01"), Instead: "Stop."}
	leaves := Deprecation{Schema: "DepHolder", Property: "leaves", DeprecationMark: mark("2027-11-01"), Instead: "Stop."}
	for _, c := range []struct {
		declared []Deprecation
		want     string
	}{
		{[]Deprecation{leaves, old}, "01 Oct 2027"},
		{[]Deprecation{old, leaves}, "01 Oct 2027"},
		{[]Deprecation{old, own, leaves}, "01 Jan 2028"},
	} {
		var refuse error
		m := depMux(t, &refuse)
		m.Deprecate(c.declared...)
		if got := serve(m, http.MethodGet, "/api/far", "", nil).header.Get(SunsetHeader); !strings.Contains(got, c.want) {
			t.Errorf("Sunset %q, want %s", got, c.want)
		}
	}
}

// TestDeprecateRefuses checks that a mistake in the declaration of a
// deprecation panics, and says what it is.
func TestDeprecateRefuses(t *testing.T) {
	plains := Route{http.MethodGet, "/api/plains"}
	good := mark("2027-10-01")
	for _, c := range []struct {
		name string
		d    Deprecation
		want string
	}{
		{"no part", Deprecation{DeprecationMark: good, Instead: "Stop."}, "names neither"},
		{"two parts", Deprecation{Route: plains, Schema: "DepLeaf", Property: "old", DeprecationMark: good, Instead: "Stop."},
			"names neither"},
		{"a schema alone", Deprecation{Schema: "DepLeaf", DeprecationMark: good, Instead: "Stop."}, "names neither"},
		{"a property alone", Deprecation{Property: "old", DeprecationMark: good, Instead: "Stop."}, "names neither"},
		{"an unknown operation", Deprecation{Route: Route{http.MethodPost, "/api/plains"}, DeprecationMark: good, Instead: "Stop."},
			"registered no such operation"},
		{"an unknown parameter", Deprecation{Route: plains, Parameter: "order", DeprecationMark: good, Instead: "Stop."},
			"no such parameter"},
		{"a parameter that is required", Deprecation{Route: plains, Parameter: "all", DeprecationMark: good, Instead: "Stop."},
			"make it optional first"},
		{"an unknown schema", Deprecation{Schema: "DepNone", Property: "old", DeprecationMark: good, Instead: "Stop."},
			"no such field"},
		{"an unknown field", Deprecation{Schema: "DepLeaf", Property: "new", DeprecationMark: good, Instead: "Stop."},
			"no such field"},
		{"a field that a request requires", Deprecation{Schema: "DepLeaf", Property: "must", DeprecationMark: good, Instead: "Stop."},
			"make it optional first, in a schema of the request's own where an answer has this one too"},
		{"a date that is no day", Deprecation{Route: plains, DeprecationMark: DeprecationMark{Since: "0.3.0",
			Date: "2027-02-30", Sunset: "2027-10-01"}, Instead: "Stop."}, `date "2027-02-30" is not a day`},
		{"no sunset", Deprecation{Route: plains, DeprecationMark: mark(""), Instead: "Stop."}, `sunset "" is not a day`},
		{"a sunset on its date", Deprecation{Route: plains, DeprecationMark: mark("2027-03-01"), Instead: "Stop."}, "is not after"},
		{"no word of what to do instead", Deprecation{Route: plains, DeprecationMark: good, Instead: " "}, "instead"},
		{"a part twice", Deprecation{Route: Route{http.MethodGet, "/api/plain"}, DeprecationMark: good, Instead: "Stop."},
			"deprecated already"},
	} {
		t.Run(c.name, func(t *testing.T) {
			var refuse error
			m := depMux(t, &refuse)
			m.Deprecate(Deprecation{Route: Route{http.MethodGet, "/api/plain"}, DeprecationMark: good, Instead: "Stop."},
				// Every answer has it, which keeps no client from ignoring it.
				Deprecation{Schema: "DepPlain", Property: "colour", DeprecationMark: good, Instead: "Stop."})
			defer func() {
				if got := fmt.Sprint(recover()); !strings.Contains(got, c.want) {
					t.Errorf("Deprecate panicked with %q, want %q", got, c.want)
				}
			}()
			m.Deprecate(c.d)
		})
	}
}
