@tool
extends RefCounted

## Which IP addresses are private: those that a connection to stays on the
## machine or its local network, so that plain HTTP to one of them does not
## carry an API token across the internet, which the addon allows without an
## opt-in, with a warning (PRD NFR-SEC-18, FR-GODOT-01 AC3). They are the
## addresses that Go's net.IP calls loopback, private, or link-local unicast:
## IPv4 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, and
## 169.254.0.0/16, IPv6 ::1, fc00::/7, and fe80::/10, and IPv4 addresses of
## those ranges mapped into IPv6, as ::ffff:192.168.1.20. Every other
## address, the unspecified ones 0.0.0.0 and :: and the shared address space
## of carrier-grade NAT, 100.64.0.0/10, among them, is not.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).


## Whether address, an IPv4 or IPv6 address as Godot's resolver writes one,
## with or without an IPv6 zone, as fe80::1%eth0, is private. A text that is
## not an address is not.
static func is_private(address: String) -> bool:
	var v4 := ipv4(address)
	if not v4.is_empty():
		return _private4(v4)
	var v6 := ipv6(address)
	if v6.is_empty():
		return false
	var mapped := true
	for i in range(10):
		mapped = mapped and v6[i] == 0
	if mapped and v6[10] == 0xff and v6[11] == 0xff:
		return _private4(v6.slice(12, 16))
	var loopback := true
	for i in range(15):
		loopback = loopback and v6[i] == 0
	if loopback and v6[15] == 1:
		return true
	return (v6[0] & 0xfe) == 0xfc or (v6[0] == 0xfe and (v6[1] & 0xc0) == 0x80)


## Whether text is an IPv4 or IPv6 address, as is_private reads one.
static func is_address(text: String) -> bool:
	return not ipv4(text).is_empty() or not ipv6(text).is_empty()


## Whether address is an IPv6 link-local address, of fe80::/10, which a
## connection reaches only through the interface that its zone names, and
## Godot's resolver gives no zone.
static func is_link_local6(address: String) -> bool:
	var v6 := ipv6(address)
	return not v6.is_empty() and v6[0] == 0xfe and (v6[1] & 0xc0) == 0x80


## Returns the four numbers of the IPv4 address text in dotted decimal, as
## 192.168.1.20, or [] if it is not one: each number from 0 to 255, of one to
## three digits, without a leading zero, which some readers take for octal.
static func ipv4(text: String) -> Array:
	var parts := text.split(".")
	if parts.size() != 4:
		return []
	var out := []
	for p in parts:
		if p.length() < 1 or p.length() > 3 or (p.length() > 1 and p.begins_with("0")):
			return []
		for c in p:
			if c < "0" or c > "9":
				return []
		var n := p.to_int()
		if n > 255:
			return []
		out.append(n)
	return out


## Returns the 16 bytes of the IPv6 address text, as fd00::1:5 or
## ::ffff:192.168.1.20, without its zone, or [] if it is not one. An IPv4
## address in it is its last 32 bits alone, after a "::" if it has one.
static func ipv6(text: String) -> Array:
	var s := text.get_slice("%", 0)
	if s.find(":") < 0:
		return []
	var halves := s.split("::")
	if halves.size() > 2:
		return []
	var head = _groups(halves[0], halves.size() == 1)
	var tail = _groups(halves[1], true) if halves.size() == 2 else []
	if head == null or tail == null:
		return []
	var groups: Array = head + tail
	if halves.size() == 2:
		if groups.size() > 7:
			return []
		var filled: Array = head.duplicate()
		for i in range(8 - groups.size()):
			filled.append(0)
		groups = filled + tail
	elif groups.size() != 8:
		return []
	var out := []
	for g in groups:
		out.append(g >> 8)
		out.append(g & 0xff)
	return out


## Returns the IPv6 address text written whole, its eight groups in
## lowercase hex, without leading zeros or "::", as 0:0:0:0:0:0:0:1 for ::1,
## and without its zone, or "" if it is not one. Godot's HTTP client refuses
## a host shorter than four characters, as ::1, and takes this form of it.
static func ipv6_full(text: String) -> String:
	var b := ipv6(text)
	if b.is_empty():
		return ""
	var groups := PackedStringArray()
	for i in range(8):
		groups.append("%x" % ((int(b[2 * i]) << 8) | int(b[2 * i + 1])))
	return ":".join(groups)


## Returns the IPv6 address text as browsers write it, and as RFC 5952 does
## but for an IPv4 address mapped into IPv6, whose last 32 bits RFC 5952
## writes in dotted decimal, and browsers in hex, as ::ffff:c0a8:114: its
## groups in lowercase hex without leading zeros, the first of its longest
## runs of two zero groups or more as "::", and without its zone, as fd00::5
## for FD00:0:0:0:0:0:0:0005, or "" if it is not one.
static func ipv6_text(text: String) -> String:
	var b := ipv6(text)
	if b.is_empty():
		return ""
	var groups := []
	for g in range(8):
		groups.append((int(b[2 * g]) << 8) | int(b[2 * g + 1]))
	var start := -1
	var length := 0
	var at := 0
	while at < 8:
		var end := at
		while end < 8 and groups[end] == 0:
			end += 1
		if end - at >= 2 and end - at > length:
			start = at
			length = end - at
		at = end if end > at else at + 1
	var parts := PackedStringArray()
	for g in groups:
		parts.append("%x" % g)
	if start < 0:
		return ":".join(parts)
	return ":".join(parts.slice(0, start)) + "::" + ":".join(parts.slice(start + length))


# _groups returns the 16-bit groups of part, a side of an IPv6 address's
# "::", or the whole address, whose last group may be an IPv4 address, which
# is two, if last is set, as it is for the side that ends the address, or
# null if it is not one.
static func _groups(part: String, last: bool):
	if part == "":
		return []
	var out := []
	var items := part.split(":")
	for i in range(items.size()):
		var item: String = items[i]
		if last and i == items.size() - 1 and item.find(".") >= 0:
			var v4 := ipv4(item)
			if v4.is_empty():
				return null
			out.append((v4[0] << 8) | v4[1])
			out.append((v4[2] << 8) | v4[3])
			continue
		if item.length() < 1 or item.length() > 4:
			return null
		for c in item.to_lower():
			if not (c >= "0" and c <= "9" or c >= "a" and c <= "f"):
				return null
		out.append(item.hex_to_int())
	return out


# _private4 reports whether the IPv4 address of the four numbers v4 is
# private.
static func _private4(v4: Array) -> bool:
	var a: int = v4[0]
	var b: int = v4[1]
	return a == 127 or a == 10 or (a == 172 and b >= 16 and b <= 31) or (a == 192 and b == 168) \
			or (a == 169 and b == 254)
