//go:build synthetic_schema

package authoring

// A build with the synthetic_schema tag, which no release sets, declares a
// section that no importer handles, against which FR-DATA-01 AC12 is checked
// (TestImportSyntheticSection in package httpserver).
func init() {
	declaredSections = []Section{{Name: "test_only", Path: "test_only.json"}}
}
