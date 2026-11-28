package realtime

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/santhosh-tekuri/jsonschema/v6"

	"github.com/CyberCute-Studio/storycreep/server/internal/apicontract"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

var update = flag.Bool("update", false, "rewrite the real-time messages' JSON Schema from their Go types")

// schemaFile is the messages' JSON Schema in the repository.
var schemaFile = filepath.Join("..", "..", "..", filepath.FromSlash(SchemaPath))

// typeScriptFile is the web app's TypeScript module of the messages' types,
// which its real-time client reads them with (PRD FR-API-02 AC2).
var typeScriptFile = filepath.Join("..", "..", "..", "web", "shared", "src", "realtime", "v1.gen.ts")

// typeScriptHeader starts the messages' TypeScript module.
const typeScriptHeader = "// Generated from " + SchemaPath + ". Do not edit; run\n" +
	"// \"go test ./internal/realtime -run TestSchemaFile -update\" in server/ instead.\n"

// TestSchemaFile checks that the real-time messages' JSON Schema in the
// repository is the one that Schema generates from their types, so that the
// documented messages cannot drift from those that the hub reads and writes,
// and that its $id names its version. Run go test ./internal/realtime -run
// TestSchemaFile -update in server/ to write it again.
func TestSchemaFile(t *testing.T) {
	want := Schema()
	var doc struct {
		Defs json.RawMessage `json:"$defs"`
	}
	if err := json.Unmarshal(want, &doc); err != nil {
		t.Fatal(err)
	}
	ts, err := apicontract.SchemasTypeScript(doc.Defs, typeScriptHeader)
	if err != nil {
		t.Fatalf("the messages' TypeScript: %v", err)
	}
	for path, want := range map[string][]byte{schemaFile: want, typeScriptFile: ts} {
		if *update {
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, want, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%s is not what Schema generates; run go test ./internal/realtime -run TestSchemaFile -update",
				filepath.ToSlash(path))
		}
	}
	if !strings.Contains(SchemaID, "/v1/") || !strings.HasSuffix(SchemaID, SchemaPath) {
		t.Errorf("the schema's $id %s does not name the version at %s", SchemaID, SchemaPath)
	}
}

// TestMessagesMatchSchema checks that a message of each type that the server
// sends, as the hub writes it, is a ServerMessage of the schema, and only
// that, that the messages that a client sends are ClientMessages, and that
// the schema refuses what the hub refuses of a client.
func TestMessagesMatchSchema(t *testing.T) {
	c := jsonschema.NewCompiler()
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(Schema()))
	if err != nil {
		t.Fatal(err)
	}
	if err := c.AddResource(SchemaID, doc); err != nil {
		t.Fatal(err)
	}
	compile := func(def string) *jsonschema.Schema {
		s, err := c.Compile(SchemaID + "#/$defs/" + def)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	client, server := compile("ClientMessage"), compile("ServerMessage")
	project := ids.Encode(ids.Project, ids.New())
	since := int64(3)
	// The second command supersedes one that the project refused (PRD
	// FR-OFF-04).
	op := commands.Operation{Seq: 4, CreatedAt: time.Now(), Commands: []commands.LoggedCommand{{ID: ids.New(),
		Type: "node.create", Payload: json.RawMessage(`{"id": "nd_1"}`)}, {ID: ids.New(), Type: "node.update",
		Payload: json.RawMessage(`{"id": "nd_1"}`), Supersedes: ids.New()}},
		Revisions: []commands.Revision{{Ref: commands.Ref{Kind: ids.Node, ID: ids.New()}, Rev: 1}}}
	if msg := operationMessage(project, op); msg.Commands[0].Supersedes != "" ||
		msg.Commands[1].Supersedes != op.Commands[1].Supersedes.String() {
		t.Errorf("the operation's message has the commands %+v, want the second alone to supersede %s",
			msg.Commands, op.Commands[1].Supersedes)
	}
	sent := []any{
		SubscribedMessage{Type: typeSubscribed, ProjectID: project, Seq: 3},
		ResyncRequiredMessage{Type: typeResyncRequired, ProjectID: project, Seq: 0},
		operationMessage(project, op),
		operationMessage(project, commands.Operation{Seq: 1, Commands: op.Commands, Revisions: []commands.Revision{}}),
		UnsubscribedMessage{Type: typeUnsubscribed, ProjectID: project, Reason: "not_found"},
		SubscriptionFailedMessage{Type: typeSubscriptionFailed, ProjectID: "prj_x", Code: "invalid_id"},
		SubscriptionFailedMessage{Type: typeSubscriptionFailed, ProjectID: project, Code: "rate_limited",
			RetryAfter: 12},
		invalidMessage,
		HeartbeatMessage{Type: typeHeartbeat},
		NotificationsMessage{Type: typeNotifications},
	}
	for _, msg := range sent {
		v := instance(t, msg)
		if err := server.Validate(v); err != nil {
			t.Errorf("%T is not a ServerMessage: %v", msg, err)
		}
		if client.Validate(v) == nil {
			t.Errorf("%T is a ClientMessage too", msg)
		}
	}
	for _, msg := range []any{
		SubscribeMessage{Type: typeSubscribe, ProjectID: project, Since: &since},
		SubscribeMessage{Type: typeSubscribe, ProjectID: project},
		UnsubscribeMessage{Type: typeUnsubscribe, ProjectID: project},
	} {
		if err := client.Validate(instance(t, msg)); err != nil {
			t.Errorf("%T is not a ClientMessage: %v", msg, err)
		}
	}
	for _, raw := range []string{
		`{"type": "subscribe", "project_id": "prj_x", "since": -1}`,
		`{"type": "subscribe", "project_id": "prj_x", "seq": 1}`,
		`{"type": "subscribe"}`,
		`{"type": "ping"}`,
	} {
		v, err := jsonschema.UnmarshalJSON(strings.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		if client.Validate(v) == nil {
			t.Errorf("the schema takes %s, which the hub refuses", raw)
		}
	}
}

// instance returns msg as the validator reads JSON.
func instance(t *testing.T, msg any) any {
	t.Helper()
	data, err := json.Marshal(msg)
	if err != nil {
		t.Fatal(err)
	}
	v, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	return v
}
