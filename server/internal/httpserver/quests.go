package httpserver

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/quest"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

type questsInput struct {
	ProjectID string `path:"project_id" doc:"The project's ID"`
	api.PageParams
}

type questsOutput struct {
	Body api.Page[quest.QuestSummary]
}

type questInput struct {
	ProjectID string `path:"project_id" doc:"The project's ID"`
	QuestID   string `path:"quest_id" doc:"The quest's ID"`
}

type questOutput struct {
	Body quest.Quest
}

// questChangesDoc says, in the description of an operation that reads
// quests, how they and their tasks are changed.
const questChangesDoc = " They change through the project's command endpoint, POST " +
	"/api/v1/projects/{project_id}/commands, whose commands of the types quest.* and quest_task.* create, rename, " +
	"rekey, describe, move, delete, and restore them, and say whether a quest completes itself and whether a task " +
	"is optional."

// registerQuests registers the routes that read a project's quests, with
// their tasks (PRD FR-QUEST-01), which change through the command endpoint
// (registerCommands).
func registerQuests(m *api.Mux, quests *quest.Service) {
	api.Register(m, api.ReadProject, huma.Operation{
		OperationID: "listQuests",
		Method:      http.MethodGet,
		Path:        "/api/v1/projects/{project_id}/quests",
		Summary:     "List a project's quests",
		Description: "Lists the project's quests that are not in its trash, each with its tasks that are not, in the " +
			"order of their IDs, oldest first (PRD FR-QUEST-01). " +
			fmt.Sprintf("A project has at most %d, and a quest at most %d tasks. ", quest.MaxQuests, quest.MaxTasks) +
			"Each names its folder and its place among the folder's children, from which a client builds the tree of " +
			"folders of quests (GET /api/v1/projects/{project_id}/folders?kind=quest), but not its description, " +
			"which the quest's own read returns." + questChangesDoc + projectNotFoundDoc + tokenNotFoundDoc +
			tokenAuthDoc(scope.ProjectRead),
		Tags: []string{"Quests"},
	}, func(ctx context.Context, in *questsInput) (*questsOutput, error) {
		id, actor, err := projectActor(ctx, in.ProjectID)
		if err != nil {
			return nil, err
		}
		after, err := cursorID(in.Cursor)
		if err != nil {
			return nil, err
		}
		list, err := quests.Quests(ctx, actor, id, after, in.Fetch())
		if err != nil {
			return nil, questError(err)
		}
		page, err := api.NewPage(in.PageParams, list, func(u quest.QuestSummary) idKey {
			return uuidKey(ids.Quest, u.ID)
		})
		if err != nil {
			return nil, err
		}
		return &questsOutput{Body: page}, nil
	}, api.TokenScope(scope.ProjectRead))
	api.Register(m, api.ReadProject, huma.Operation{
		OperationID: "getQuest",
		Method:      http.MethodGet,
		Path:        "/api/v1/projects/{project_id}/quests/{quest_id}",
		Summary:     "Get a quest",
		Description: "Returns a quest of the project, with its description and its tasks that are not in the project's " +
			"trash, in their order." + questChangesDoc + projectNotFoundDoc + tokenNotFoundDoc + " A quest that the " +
			"project does not have, or that is in its trash, is answered with 404 not_found." +
			tokenAuthDoc(scope.ProjectRead),
		Tags: []string{"Quests"},
	}, func(ctx context.Context, in *questInput) (*questOutput, error) {
		id, actor, err := projectActor(ctx, in.ProjectID)
		if err != nil {
			return nil, err
		}
		questID, err := ids.Decode(ids.Quest, in.QuestID)
		if err != nil {
			return nil, err
		}
		u, err := quests.Quest(ctx, actor, id, questID)
		if err != nil {
			return nil, questError(err)
		}
		return &questOutput{Body: u}, nil
	}, api.TokenScope(scope.ProjectRead))
}

// questError returns the error that the API answers err with, an error of
// package quest or of the project that it reads the quests of (projectError),
// or err itself if it is none of them.
func questError(err error) error {
	if errors.Is(err, quest.ErrNotFound) {
		return api.NewError(api.CodeNotFound)
	}
	return projectError(err)
}
