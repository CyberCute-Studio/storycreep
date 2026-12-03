extends RefCounted

# The bounds of time of the addon's tests, as FR-GODOT-03 AC4's five seconds
# and the moment that Cancel waits at most, are bounds on the reference
# desktop of PRD §9.1. A CI runner that CI's matrix says is slower than it
# sets STORYCREEP_TEST_TIME_FACTOR to how many times, and its bounds are that
# many times as long, so that they still fail a diff gone quadratic: GitHub's
# macOS runner on Intel runs GDScript three to seven times slower than CI's
# other runners. A factor that is not a number of 1 or more is 1.


# factor returns STORYCREEP_TEST_TIME_FACTOR, or 1.
static func factor() -> float:
	var s := OS.get_environment("STORYCREEP_TEST_TIME_FACTOR")
	if s.is_valid_float() and s.to_float() >= 1.0:
		return s.to_float()
	return 1.0


# bound returns the bound msec, in milliseconds, of the reference desktop on
# the machine that runs the tests.
static func bound(msec: float) -> float:
	return msec * factor()
