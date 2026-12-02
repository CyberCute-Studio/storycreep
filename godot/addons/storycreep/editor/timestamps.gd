@tool
extends RefCounted

## The API's timestamps, as the dock shows them (PRD FR-GODOT-01,
## FR-GODOT-02): RFC 3339 ones, as the API writes them, in UTC or with an
## offset, shown in UTC, which the dock says, since Godot tells the offset of
## the machine's time zone now and not on the timestamp's date.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).


## Returns the date in UTC, as 2027-02-28, of timestamp, an RFC 3339 one, or ""
## if it is not one.
static func utc_date(timestamp: String) -> String:
	var unix := _unix(timestamp)
	if unix.is_empty():
		return ""
	return Time.get_date_string_from_unix_time(unix[0])


## Returns the date and the time to the minute in UTC, as 2026-11-29 17:45, of
## timestamp, an RFC 3339 one, or "" if it is not one.
static func utc_minute(timestamp: String) -> String:
	var unix := _unix(timestamp)
	if unix.is_empty():
		return ""
	return Time.get_datetime_string_from_unix_time(unix[0], true).substr(0, 16)


# _unix returns the Unix time of timestamp, the seconds that it names, as an
# Array of the one number, or an empty one if timestamp is not an RFC 3339
# one.
static func _unix(timestamp: String) -> Array:
	var m := RegEx.create_from_string(
			"^(\\d{4})-(\\d{2})-(\\d{2})[Tt](\\d{2}):(\\d{2}):(\\d{2})(\\.\\d+)?([Zz]|([+-])(\\d{2}):(\\d{2}))\\z") \
			.search(timestamp)
	if m == null:
		return []
	var year := m.get_string(1).to_int()
	var month := m.get_string(2).to_int()
	var day := m.get_string(3).to_int()
	var leap := (year % 4 == 0 and year % 100 != 0) or year % 400 == 0
	var days := [31, 29 if leap else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
	# Time reports an error of a value out of its range, so none reaches it.
	if month < 1 or month > 12 or day < 1 or day > days[month - 1] or m.get_string(4).to_int() > 23 \
			or m.get_string(5).to_int() > 59 or m.get_string(6).to_int() > 59 or m.get_string(10).to_int() > 23 \
			or m.get_string(11).to_int() > 59:
		return []
	var unix := Time.get_unix_time_from_datetime_dict({"year": year, "month": month, "day": day,
		"hour": m.get_string(4).to_int(), "minute": m.get_string(5).to_int(), "second": m.get_string(6).to_int()})
	var offset := (m.get_string(10).to_int() * 60 + m.get_string(11).to_int()) * 60
	unix += -offset if m.get_string(9) == "+" else offset
	return [unix]
