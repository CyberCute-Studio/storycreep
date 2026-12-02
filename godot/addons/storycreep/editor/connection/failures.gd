@tool
extends RefCounted

## The failures of the dock's calls of the Storycreep API (PRD FR-GODOT-01
## AC2, FR-GODOT-02), and what the dock shows of each, with what to do about
## it: the HTTP layer's (http.gd), the API client's (api_client.gd), and the
## API's refusals, by their codes, which of reads every tab's call's answer
## into. Each tab names its own failures of a resource that is not found, as
## the Connection tab's project that the token does not read, and shows them
## itself; text shows the others.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The failures of a call that the HTTP layer's and the API client's do not
## name: the token's owner left its workspace, which the server answers as an
## invalid token, or another refusal of the token; the token lacks the scope
## that the call needs; the instance limits the token's requests; the
## instance failed; an answer is not of the API; and the call was cancelled.
const UNAUTHENTICATED := "unauthenticated"
const INSUFFICIENT_SCOPE := "insufficient_scope"
const RATE_LIMITED := "rate_limited"
const SERVER_ERROR := "server_error"
const NOT_STORYCREEP := "not_storycreep"
const CANCELLED := "cancelled"

## The tabs that text writes for, whose messages say where the developer
## does what they say: the Connection tab's controls are above them, and the
## other tabs' in the Connection tab.
const IN_CONNECTION_TAB := "connection"
const IN_OTHER_TAB := "other"


## Returns the failure of a call that failed with answer, as the API client
## gives one (api_client.gd): {"ok": false, "error": the failure, "call":
## answer}, and, for INSUFFICIENT_SCOPE, "scope", the scope that the call
## lacks. A refusal of the API is named by its code, and a 404 not_found is
## the failure not_found, which the caller names: a resource that the token
## does not read, or NOT_STORYCREEP of a route that an older instance lacks.
## Another failure is the call's own error.
static func of(answer: Dictionary, not_found: String) -> Dictionary:
	var out := {"ok": false, "error": String(answer.error), "call": answer}
	if answer.error != "api_error":
		return out
	match String(answer.code):
		"unauthenticated":
			out.error = UNAUTHENTICATED
		"insufficient_scope":
			out.error = INSUFFICIENT_SCOPE
			out.scope = String(answer.details.get("scope", "")) if typeof(answer.details.get("scope")) == TYPE_STRING \
					else ""
		"not_found":
			out.error = not_found
		"rate_limited":
			out.error = RATE_LIMITED
		_:
			out.error = SERVER_ERROR
	return out


## Returns what a tab shows, in messages, of a call to the instance, as
## ConnectionSettings.instance_of returns it, that failed with r, as of
## returns a failure, whose requests had timeout_seconds each, for the tab
## where, IN_CONNECTION_TAB or IN_OTHER_TAB: a failure that this script does
## not name, as a tab's own, is shown by its code.
static func text(messages, r: Dictionary, instance: Dictionary, timeout_seconds: float, where: String) -> String:
	var answer: Dictionary = r.get("call", {})
	var args := {"host": instance.host, "url": instance.url, "tab": where}
	match String(r.error):
		"no_token":
			return messages.t("connection.error.no_token", {"tab": where})
		"insecure":
			return messages.t("connection.error.insecure", args)
		"cant_resolve":
			return messages.t("connection.error.cant_resolve", args)
		"cant_connect":
			return messages.t("connection.error.cant_connect", args)
		"connection_lost":
			return messages.t("connection.error.connection_lost", args)
		"tls":
			return messages.t("connection.error.tls", args)
		"timeout":
			return messages.t("connection.error.timeout", {"url": instance.url, "seconds": int(timeout_seconds)})
		"redirect":
			return messages.t("connection.error.redirect", {"url": instance.url,
				"location": String(answer.get("location", ""))})
		"too_large", NOT_STORYCREEP:
			return messages.t("connection.error.not_storycreep", {"url": instance.url})
		"http_status":
			# An answer of another status than 2xx without the API's envelope,
			# as a proxy's page of 502 where the instance is down.
			var status := int(answer.get("status", 0))
			return messages.t("connection.error.http_status", {"url": instance.url, "status": status,
				"server": "yes" if status >= 500 else "no"})
		UNAUTHENTICATED:
			return messages.t("connection.error.unauthenticated", {"tab": where})
		INSUFFICIENT_SCOPE:
			return messages.t("connection.error.insufficient_scope", {"scope": String(r.get("scope", ""))})
		RATE_LIMITED:
			return messages.t("connection.error.rate_limited", {"seconds": int(answer.get("retry_after", 0))})
		SERVER_ERROR:
			# An envelope, as a proxy's, may lack its message or its request's
			# ID, which the message then leaves out.
			var message := String(answer.get("message", ""))
			var request := String(answer.get("request_id", ""))
			return messages.t("connection.error.server", {"status": int(answer.get("status", 0)),
				"said": "yes" if message != "" else "no", "message": message,
				"logged": "yes" if request != "" else "no", "request": request})
	return messages.t("connection.error.failed", {"url": instance.url, "code": str(answer.get("code", r.error))})
