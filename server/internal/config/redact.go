package config

import "regexp"

// userInfoPattern is the user and the password of a URL: what comes between
// the scheme and the authority's last @, before the path, the query, the
// fragment, or white space, as url.Parse reads a password with an @ that is
// not escaped.
var userInfoPattern = regexp.MustCompile(`(://)[^/?#\s]+@`)

// RedactCredentials returns s with the user and the password of each URL in
// it replaced by <redacted>, as a value of the configuration that is not a
// secret key may hold, such as a database's URL, or an error may quote: the
// support bundle and the instance admin screens show what is left (PRD
// FR-ADMIN-03 AC2, NFR-OBS-05).
func RedactCredentials(s string) string {
	return userInfoPattern.ReplaceAllString(s, "${1}<redacted>@")
}
