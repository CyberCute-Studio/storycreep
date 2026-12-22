package api

import (
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
)

// The headers of a deprecation (PRD FR-API-05): Deprecation, the day from
// which it holds (RFC 9745), and Sunset, the day from which a release may
// lack what is deprecated (RFC 8594).
const (
	DeprecationHeader = "Deprecation"
	SunsetHeader      = "Sunset"
)

// deprecationExtension is the key of the OpenAPI document under which each
// deprecated part has a DeprecationMark, beside OpenAPI's own deprecated.
// Package apicontract reads it, to tell when a release may lack the part.
const deprecationExtension = "x-deprecation"

// Deprecation is the deprecation of a part of the API, which Mux.Deprecate
// declares (PRD FR-API-05, plan note N147). The part is one of three: an
// operation, named by its Route; a query or header parameter of one, by its
// Route and Parameter; or a field of a request or an answer, by the name of
// its Schema in the OpenAPI document and its Property.
type Deprecation struct {
	Route Route
	// Parameter is the name of a query or header parameter of Route, as the
	// OpenAPI document writes it.
	Parameter string
	// Schema and Property name a field, wherever the API takes or answers
	// the schema.
	Schema, Property string
	DeprecationMark
	// Instead says, in a sentence or more, what a client does instead, with
	// code in backticks, as "Use `GET /api/v1/projects` instead."
	Instead string
}

// DeprecationMark is what the OpenAPI document says of a deprecation for a
// program to read.
type DeprecationMark struct {
	// Since is the release that deprecates the part, the next one, as 0.3.0.
	Since string `json:"since"`
	// Date is the day from which the part is deprecated, as 2027-03-01.
	Date string `json:"date"`
	// Sunset is the day from which a release may lack the part, at least 6
	// months after the release that deprecates it. Package apicontract holds
	// a deprecation to that, and the part to the two minor releases after
	// Since.
	Sunset string `json:"sunset"`
}

// part names what d deprecates, as the descriptions and the errors do.
func (d Deprecation) part() string {
	switch {
	case d.Schema != "":
		return fmt.Sprintf("the field `%s.%s`", d.Schema, d.Property)
	case d.Parameter != "":
		return fmt.Sprintf("the parameter `%s` of `%s`", d.Parameter, d.Route)
	}
	return fmt.Sprintf("the operation `%s`", d.Route)
}

// note is what the description of the deprecated part says first.
func (d Deprecation) note() string {
	return fmt.Sprintf("**Deprecated** since %s, and supported until %s, and in the two minor releases after %s, "+
		"at least. %s", d.Since, d.Sunset, d.Since, strings.TrimSpace(d.Instead))
}

// describe returns the description of the deprecated part, whose own is
// description, with note before it, after sep.
func (d Deprecation) describe(description, sep string) string {
	if description == "" {
		return d.note()
	}
	return d.note() + sep + description
}

// extended returns extensions with d's mark, as a map of its own.
func (d Deprecation) extended(extensions map[string]any) map[string]any {
	out := maps.Clone(extensions)
	if out == nil {
		out = map[string]any{}
	}
	out[deprecationExtension] = d.DeprecationMark
	return out
}

// day returns midnight UTC of a day that a DeprecationMark gives.
func day(s string) (time.Time, error) {
	return time.Parse(time.DateOnly, s)
}

// deprecationNotice are the values of the headers that a route's operation
// answers with, both empty unless it, or a part of it, is deprecated.
type deprecationNotice struct {
	deprecation, sunset string
}

// send is middleware for an operation, its outermost, that sets the headers
// of its deprecation on every answer of the operation, those of its other
// middleware, which refuse a request, among them.
func (n *deprecationNotice) send(ctx huma.Context, next func(huma.Context)) {
	if n.deprecation != "" {
		ctx.SetHeader(DeprecationHeader, n.deprecation)
		ctx.SetHeader(SunsetHeader, n.sunset)
	}
	next(ctx)
}

// Deprecate declares that parts of the API are deprecated (PRD FR-API-05),
// once every operation is registered, and before the Mux serves a request or
// renders its Document. The OpenAPI document marks each part as deprecated,
// with its DeprecationMark, and its description starts with what the
// deprecation says. Every operation that is deprecated, or that takes a
// deprecated parameter, or takes or answers a deprecated field, wherever its
// schemas hold it and whether or not the request or the answer has it, sends
// the Deprecation and Sunset headers with every answer, which the document
// says too. The headers are those of the operation's own deprecation, or
// else, of its parts', those of the one whose sunset comes first.
//
// It panics on a mistake in the declaration: a part that the document does
// not have, or that it has as required in a request, which a client could
// not stop sending before the part goes; a part deprecated twice; a day that
// is not one, or a sunset that is not after the date; or no word of what to
// do instead.
func (m *Mux) Deprecate(deprecations ...Deprecation) {
	for _, d := range deprecations {
		if err := m.markDeprecated(d); err != nil {
			panic(fmt.Sprintf("api: the deprecation of %s: %v", d.part(), err))
		}
		m.deprecations = append(m.deprecations, d)
	}
	for route, notice := range m.notices {
		op := m.operation(route)
		if op == nil {
			continue
		}
		d, ok := m.deprecationOf(route, op)
		if !ok {
			continue
		}
		// markDeprecated has checked the days.
		date, _ := day(d.Date)
		sunset, _ := day(d.Sunset)
		notice.deprecation = "@" + strconv.FormatInt(date.Unix(), 10)
		notice.sunset = sunset.Format(http.TimeFormat)
		documentDeprecation(op, d)
	}
}

// operation returns the route's operation in the OpenAPI document, or nil if
// it has none, as a hidden one.
func (m *Mux) operation(r Route) *huma.Operation {
	item := m.api.OpenAPI().Paths[r.Pattern]
	if item == nil {
		return nil
	}
	return Operations(item)[r.Method]
}

// markDeprecated marks what d deprecates in the OpenAPI document, or says
// what is wrong with d.
func (m *Mux) markDeprecated(d Deprecation) error {
	date, err := day(d.Date)
	if err != nil {
		return fmt.Errorf("its date %q is not a day, as 2027-03-01", d.Date)
	}
	sunset, err := day(d.Sunset)
	switch {
	case err != nil:
		return fmt.Errorf("its sunset %q is not a day, as 2027-10-01", d.Sunset)
	case !sunset.After(date):
		return fmt.Errorf("its sunset, %s, is not after its date, %s", d.Sunset, d.Date)
	case strings.TrimSpace(d.Instead) == "":
		return errors.New("it does not say what a client does instead")
	case (d.Route == Route{}) == (d.Schema == "") || (d.Schema == "") != (d.Property == "") ||
		d.Schema != "" && d.Parameter != "":
		return errors.New("it names neither a route, with or without a parameter, nor a schema and its property")
	case slices.ContainsFunc(m.deprecations, func(o Deprecation) bool { return o.part() == d.part() }):
		return errors.New("it is deprecated already")
	}
	if d.Schema != "" {
		return m.markProperty(d)
	}
	op := m.operation(d.Route)
	if op == nil || m.notices[d.Route] == nil {
		return errors.New("Register registered no such operation of the OpenAPI document")
	}
	if d.Parameter == "" {
		op.Deprecated = true
		op.Description = d.describe(op.Description, "\n\n")
		op.Extensions = d.extended(op.Extensions)
		return nil
	}
	i := slices.IndexFunc(op.Parameters, func(p *huma.Param) bool { return p.Name == d.Parameter })
	switch {
	case i < 0:
		return errors.New("the operation has no such parameter")
	case op.Parameters[i].Required:
		return errors.New("the operation requires it, so no client could stop sending it: make it optional first")
	}
	p := *op.Parameters[i]
	p.Deprecated = true
	p.Description = d.describe(p.Description, " ")
	p.Extensions = d.extended(p.Extensions)
	// A list of its own, as operations may share one.
	op.Parameters = slices.Clone(op.Parameters)
	op.Parameters[i] = &p
	return nil
}

// markProperty marks the field that d deprecates.
func (m *Mux) markProperty(d Deprecation) error {
	schema := m.api.OpenAPI().Components.Schemas.Map()[d.Schema]
	if schema == nil || schema.Properties[d.Property] == nil {
		return errors.New("the OpenAPI document has no such field")
	}
	if slices.Contains(schema.Required, d.Property) {
		for route := range m.notices {
			if op := m.operation(route); op != nil && op.RequestBody != nil &&
				m.schemasOf(mediaSchemas(op.RequestBody.Content))[d.Schema] {
				return errors.New("a request requires it, so no client could stop sending it: make it optional first, in a " +
					"schema of the request's own where an answer has this one too, as an answer's field may not become optional")
			}
		}
	}
	// A copy, as a type that writes its own schema may give the same one to
	// several fields.
	p := *schema.Properties[d.Property]
	p.Deprecated = true
	p.Description = d.describe(p.Description, " ")
	p.Extensions = d.extended(p.Extensions)
	schema.Properties[d.Property] = &p
	return nil
}

// deprecationOf returns the deprecation that the route's operation, op,
// sends the headers of, or false if neither it nor a part of it is
// deprecated.
func (m *Mux) deprecationOf(route Route, op *huma.Operation) (Deprecation, bool) {
	var schemas []*huma.Schema
	for _, p := range op.Parameters {
		schemas = append(schemas, p.Schema)
	}
	if op.RequestBody != nil {
		schemas = append(schemas, mediaSchemas(op.RequestBody.Content)...)
	}
	for _, r := range op.Responses {
		schemas = append(schemas, mediaSchemas(r.Content)...)
	}
	reached := m.schemasOf(schemas)
	var first Deprecation
	found := false
	for _, d := range m.deprecations {
		switch {
		case d.Route == route && d.Parameter == "":
			return d, true
		case d.Route != route && !reached[d.Schema]:
		case !found || d.Sunset < first.Sunset:
			first, found = d, true
		}
	}
	return first, found
}

// mediaSchemas returns the schemas of a body's media types.
func mediaSchemas(content map[string]*huma.MediaType) []*huma.Schema {
	var out []*huma.Schema
	for _, mt := range content {
		out = append(out, mt.Schema)
	}
	return out
}

// schemasOf returns the names of the schemas of the OpenAPI document that
// schemas refer to, directly or through others.
func (m *Mux) schemasOf(schemas []*huma.Schema) map[string]bool {
	registry := m.api.OpenAPI().Components.Schemas
	names := map[string]bool{}
	var visit func(s *huma.Schema)
	visit = func(s *huma.Schema) {
		if s == nil {
			return
		}
		if s.Ref != "" {
			name := s.Ref[strings.LastIndex(s.Ref, "/")+1:]
			if !names[name] {
				names[name] = true
				visit(registry.SchemaFromRef(s.Ref))
			}
			return
		}
		visit(s.Items)
		if values, ok := s.AdditionalProperties.(*huma.Schema); ok {
			visit(values)
		}
		for _, p := range s.Properties {
			visit(p)
		}
		for _, members := range [][]*huma.Schema{s.OneOf, s.AnyOf, s.AllOf} {
			for _, member := range members {
				visit(member)
			}
		}
	}
	for _, s := range schemas {
		visit(s)
	}
	return names
}

// documentDeprecation documents the headers of the deprecation d on every
// response of op.
func documentDeprecation(op *huma.Operation, d Deprecation) {
	header := func(description string) *huma.Header {
		return &huma.Header{Schema: &huma.Schema{Type: huma.TypeString, Description: description}}
	}
	headers := map[string]*huma.Header{
		DeprecationHeader: header(fmt.Sprintf("The day from which %s is deprecated, %s, as RFC 9745 writes it: @ and "+
			"the seconds from 1970-01-01T00:00:00Z to its start. An answer to a request that is refused before it "+
			"reaches the operation, as with 503 not_ready, has neither this header nor Sunset", d.part(), d.Date)),
		SunsetHeader: header(fmt.Sprintf("The day from which a release may lack %s, %s, as an HTTP date (RFC 8594)",
			d.part(), d.Sunset)),
	}
	for status, res := range op.Responses {
		// A copy, as operations may share a response.
		documented := *res
		documented.Headers = maps.Clone(res.Headers)
		if documented.Headers == nil {
			documented.Headers = map[string]*huma.Header{}
		}
		maps.Copy(documented.Headers, headers)
		op.Responses[status] = &documented
	}
}
