package cli

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/authoring"
)

// TestDescribeReport checks that what import prints of an import names every
// count of its report, so that a count added to the report, as the quests'
// was, is not left out of what the command line says.
func TestDescribeReport(t *testing.T) {
	r := &authoring.ImportReport{Policy: "preserve", ProjectName: "Harbour"}
	v := reflect.ValueOf(r).Elem()
	for i := range v.NumField() {
		if v.Field(i).Kind() == reflect.Int {
			v.Field(i).SetInt(int64(100 + i))
		}
	}
	got := describeReport(r)
	for i := range v.NumField() {
		if v.Field(i).Kind() == reflect.Int && !strings.Contains(got, fmt.Sprint(100+i)) {
			t.Errorf("the description does not hold the report's %s:\n%s", v.Type().Field(i).Name, got)
		}
	}
	for _, want := range []string{`"Harbour"`, "policy preserve", fmt.Sprintf("%d quests", r.Quests)} {
		if !strings.Contains(got, want) {
			t.Errorf("the description lacks %q:\n%s", want, got)
		}
	}
	r.MissingAssets = 0
	if got := describeReport(r); strings.Contains(got, "holds no assets") {
		t.Errorf("the description of an import without missing assets says that there are some:\n%s", got)
	}
}
