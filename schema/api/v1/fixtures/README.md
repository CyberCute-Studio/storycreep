# API contract fixtures

Exchanges of the REST API, each a request and the server's answer to it, which a client of the API that is written by hand is tested against (PRD FR-API-02). The web app's client is generated from the [OpenAPI document](../openapi.json), and the Godot addon's HTTP layer is not: its GUT tests serve these answers from a test server, over plain HTTP and over HTTPS, and hold the addon to what it does with each (`godot/test/support/fake_instance.gd`).

Each file is one exchange, as JSON:

- `description` says what the exchange is.
- `operation` is the `operationId` of the operation in the OpenAPI document.
- `request` has the request's `method` and `path`, with the values of its path's parameters.
- `response` has the answer's `status`, its `headers` that a client reads, by name, and its `body`.

`TestAPIContractFixtures` (`server/internal/httpserver`) holds each to the document: the request is of its operation, by its method and a path that the operation's template matches, and the answer has a status that the operation documents, with a body of its schema, and, for an error, the envelope of a registered code of that status, with the `request_id` of its `X-Request-ID` header (FR-API-04). So a change of the API that a fixture no longer describes fails that test, and then the fixture changes with it, and with the fixture the tests of the clients that read it.

A client that calls another operation, or reads another answer of one, adds a fixture of it here, with the IDs of the fixtures that it goes with: the tokens of `whoami-*.json` are of the workspace of `get-workspace.json`, and `whoami-project-token.json`'s is narrowed to the project of `get-project.json`, whose workspace `get-workspace-not-found.json` answers as its guest reads it.
