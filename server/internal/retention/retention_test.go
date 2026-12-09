package retention

import (
	"slices"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/input"
)

func intp(v int) *int { return &v }

// TestDefaults checks the defaults of PRD FR-GDPR-03 and §9.6: the operation
// log for 180 days, the trash for 30, and the idempotency records for 24
// hours, and that a workspace whose settings hold none, or hold something
// that no code writes, follows them.
func TestDefaults(t *testing.T) {
	want := Settings{OperationLogDays: 180, TrashDays: 30, IdempotencyHours: 24}
	if Default != want {
		t.Errorf("Default = %+v, want %+v", Default, want)
	}
	if Default.OperationLog() != 180*24*time.Hour || Default.Trash() != 30*24*time.Hour ||
		Default.Idempotency() != 24*time.Hour {
		t.Errorf("the durations of the defaults = %v, %v, %v", Default.OperationLog(), Default.Trash(),
			Default.Idempotency())
	}
	for _, doc := range []string{"", "null", "{}", "[]", `"days"`, `{"trash_days": "7"}`, `{"trash_days": 7.5}`} {
		if got := Decode([]byte(doc)).Settings(); got != Default {
			t.Errorf("the settings of %q = %+v, want the defaults", doc, got)
		}
	}
}

// TestStoredSettings checks that a workspace's stored settings apply those
// that it sets within their bounds, and the default of each other, as of one
// stored outside its bounds by hand.
func TestStoredSettings(t *testing.T) {
	got := Decode([]byte(`{"operation_log_days": 30, "trash_days": 400, "idempotency_hours": 168}`)).Settings()
	if want := (Settings{OperationLogDays: 30, TrashDays: 30, IdempotencyHours: 168}); got != want {
		t.Errorf("Settings = %+v, want %+v", got, want)
	}
	got = Decode([]byte(`{"trash_days": 1}`)).Settings()
	if want := (Settings{OperationLogDays: 180, TrashDays: 1, IdempotencyHours: 24}); got != want {
		t.Errorf("Settings = %+v, want %+v", got, want)
	}
	// A setting that is not a whole number, or is null, follows its default
	// alone, and a key that this release does not know is passed over.
	got = Decode([]byte(`{"operation_log_days": "90", "trash_days": 7, "idempotency_hours": null,
		"comment_days": 10}`)).Settings()
	if want := (Settings{OperationLogDays: 180, TrashDays: 7, IdempotencyHours: 24}); got != want {
		t.Errorf("Settings of one bad setting = %+v, want %+v", got, want)
	}
	if s := Decode([]byte(`{"trash_days": 7, "idempotency_hours": null}`)); s.IdempotencyHours != nil {
		t.Errorf("a null setting decodes as %d, want none set", *s.IdempotencyHours)
	}
}

// TestApply checks that a change sets the settings that it sets, and leaves
// the others as they were, set or not, and that Equal compares the values
// that two stored settings hold, rather than where they are.
func TestApply(t *testing.T) {
	was := Stored{TrashDays: intp(7)}
	got := was.Apply(Stored{OperationLogDays: intp(90)})
	if !got.Equal(Stored{OperationLogDays: intp(90), TrashDays: intp(7)}) {
		t.Errorf("Apply = %+v", got)
	}
	if !got.Apply(Stored{}).Equal(got) {
		t.Errorf("an empty change changed %+v", got)
	}
	if got.Equal(was) || !was.Equal(Stored{TrashDays: intp(7)}) || was.Equal(Stored{TrashDays: intp(8)}) ||
		was.Equal(Stored{}) || !(Stored{}).Equal(Stored{}) {
		t.Errorf("Equal compares other than the values")
	}
}

// TestCheck checks that each setting is refused outside its bounds, at the
// field of the object that the caller names, and allowed at them.
func TestCheck(t *testing.T) {
	ok := Stored{OperationLogDays: intp(30), TrashDays: intp(365), IdempotencyHours: intp(24)}
	if errs := ok.Check("retention"); errs != nil {
		t.Errorf("Check at the bounds = %v", errs)
	}
	ok = Stored{OperationLogDays: intp(3650), TrashDays: intp(1), IdempotencyHours: intp(168)}
	if errs := ok.Check("retention"); errs != nil {
		t.Errorf("Check at the bounds = %v", errs)
	}
	bad := Stored{OperationLogDays: intp(29), TrashDays: intp(0), IdempotencyHours: intp(169)}
	want := input.FieldErrors{
		{Field: "retention.operation_log_days", Message: "must be from 30 to 3650"},
		{Field: "retention.trash_days", Message: "must be from 1 to 365"},
		{Field: "retention.idempotency_hours", Message: "must be from 24 to 168"},
	}
	if got := bad.Check("retention"); !slices.Equal(got, want) {
		t.Errorf("Check = %v, want %v", got, want)
	}
	bad = Stored{OperationLogDays: intp(3651), TrashDays: intp(366), IdempotencyHours: intp(23)}
	if got := bad.Check("retention"); len(got) != 3 {
		t.Errorf("Check above and below the bounds = %v, want 3 problems", got)
	}
}

// TestBoundsOutlastTheRecords checks that the operation log is always kept
// for longer than any idempotency record, so that a batch sent again while
// its record is kept is answered with its undo (PRD FR-EDIT-08).
func TestBoundsOutlastTheRecords(t *testing.T) {
	if time.Duration(MinOperationLogDays)*24*time.Hour <= time.Duration(MaxIdempotencyHours)*time.Hour {
		t.Errorf("the shortest retention of the log, %d days, is not longer than the longest of the records, %d "+
			"hours", MinOperationLogDays, MaxIdempotencyHours)
	}
}
