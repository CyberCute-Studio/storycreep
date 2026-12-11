package config

import (
	"errors"
	"net/url"
	"strings"
)

// parseTracesURL parses the value of STORYCREEP_OTLP_TRACES_URL, an http or
// https URL with a host and a path other than /, which the exporter sends its
// spans to as it is written. It holds no user or password, which a URL shown
// by validate-config would show, and which OTLP does not read: a collector's
// credentials go in the exporter's headers. Nor does it hold a query, which
// the exporter would drop, and which may hold a service's key, as
// validate-config would show it. What is around an @ or a ? of a value may
// be a password or a key, whatever else is wrong with the value, as a port
// that is not a number, which url.Parse refuses before it reads the user or
// the query, or a scheme left out, which makes the user the scheme: so every
// error for a value with either is a hiddenValueError, after which Load does
// not quote the value.
func parseTracesURL(v string) (string, error) {
	hide := strings.ContainsAny(v, "@?")
	fail := func(msg string) (string, error) {
		if hide {
			return "", hiddenValueError{errors.New(msg)}
		}
		return "", errors.New(msg)
	}
	u, err := url.Parse(v)
	switch {
	case err != nil:
		// The parser's explanation would quote the value.
		return fail("not a URL")
	case u.User != nil:
		return fail("must not hold a user or a password; send a collector's credentials as headers, with " +
			"OTEL_EXPORTER_OTLP_TRACES_HEADERS")
	case u.RawQuery != "" || u.ForceQuery:
		return fail("must not have a query (?…), which the exporter does not send; send what a service asks " +
			"for as headers, with OTEL_EXPORTER_OTLP_TRACES_HEADERS")
	case u.Scheme != "http" && u.Scheme != "https":
		return fail("must be an http or https URL, such as http://otel-collector:4318/v1/traces")
	case u.Host == "" || u.Hostname() == "":
		return fail("has no host")
	case u.Fragment != "" || strings.HasSuffix(v, "#"):
		return fail("must not have a fragment (#…)")
	case u.Path == "" || u.Path == "/":
		// The exporter sends to the path as it is written, and to the root
		// where it has none, so a collector's base URL, as
		// OTEL_EXPORTER_OTLP_ENDPOINT takes it, with a slash at its end or
		// without, would have every export refused (404), which only the
		// log's warnings say.
		return fail("has no path: name the traces endpoint's, such as /v1/traces in " +
			"http://otel-collector:4318/v1/traces")
	}
	return v, nil
}

// checkDSN checks the value of STORYCREEP_ERROR_REPORTING_DSN, a Sentry DSN:
// an http or https URL whose user is the project's public key, with a host,
// and whose last segment of the path is the project's ID, as the Sentry SDK
// reads it. Its errors never repeat the value, which is a secret.
func checkDSN(v string) error {
	u, err := url.Parse(v)
	switch {
	case err != nil, u.Scheme != "http" && u.Scheme != "https":
		return hiddenValueError{errors.New("is not a Sentry DSN, which is an http or https URL such as " +
			"https://<key>@<host>/<project>")}
	case u.User == nil || u.User.Username() == "":
		return hiddenValueError{errors.New("has no key: a Sentry DSN names its project's public key as its user, " +
			"as in https://<key>@<host>/<project>")}
	case u.Hostname() == "":
		return hiddenValueError{errors.New("has no host")}
	case u.Path[strings.LastIndex(u.Path, "/")+1:] == "":
		return hiddenValueError{errors.New("has no project: a Sentry DSN ends with its project's ID, as in " +
			"https://<key>@<host>/<project>")}
	}
	return nil
}
