package httpserver

import "github.com/CyberCute-Studio/storycreep/server/internal/api"

// deprecations are the parts of the API that are deprecated (PRD FR-API-05,
// plan note N147): operations, query and header parameters, and fields of
// requests and answers, each with the release that deprecates it, the day
// from which it holds, its sunset, and what a client does instead. This list
// is the only place that deprecates one: api.Mux's Deprecate marks each in
// the OpenAPI document, and has every operation that it concerns send the
// Deprecation and Sunset headers. CONTRIBUTING.md, "Deprecating a part of
// the API", says how to add one, and when a release may lack the part, whose
// entry then goes with it.
//
//	{
//		Route:           api.Route{Method: http.MethodGet, Pattern: "/api/v1/things"},
//		Parameter:       "sort",
//		DeprecationMark: api.DeprecationMark{Since: "0.3.0", Date: "2027-03-01", Sunset: "2027-10-01"},
//		Instead:         "Use `order` instead.",
//	},
var deprecations = []api.Deprecation{}
