# Storycreep — Product Requirements Document

| Field | Value |
| --- | --- |
| Document version | 2.19 |
| Date | 2027-01-01 |
| Status | Approved for implementation |
| Product | Storycreep — branching narrative design tool for games |
| License | AGPL-3.0-only (see ADR-011) |
| Primary audience of this document | AI coding agents implementing the system; the maintainer reviewing their output |

**How to read this document.** Section 4 is the contract: every functional requirement has a stable ID, a MoSCoW priority, a target phase, explicit dependencies, and acceptance criteria written so they can be turned into automated tests. Sections 5–10 define the models and architecture that the requirements assume. Section 11 records the decisions that are expensive to reverse. When this document and an implementation disagree, this document wins until it is amended.

**Originality.** Storycreep is designed from the problem statement in §1.1, not from any existing product. Its data model, JSON format, expression language, UI, and documentation are its own. No code, asset, UI design, copy, or schema from any third-party tool may be copied into this project, and no feature is specified here by reference to a competitor. Migration from other tools is served by the documented import format (FR-DATA-01), which any third party can target; Storycreep ships no importer for a specific commercial product.

---

## 1. Summary, goals, and non-goals

### 1.1 Summary

Storycreep is a web application for designing branching game narratives — dialogue trees, quests, and the logic connecting them — plus a Godot 4 addon that pulls the authored narrative into a game as deterministic JSON and executes it at runtime.

The problem it exists to solve is **cross-conversation dependency**. In a game of any size, a conversation with character B only becomes available because of something the player did in a conversation with character A; an individual dialogue option appears because a quest flag was set in a third place entirely. Authors currently track this in spreadsheets, comments, or their own memory, and the game code drifts away from the design. Storycreep makes those dependencies first-class: every variable knows where it is written and where it is read, every board knows which other boards it depends on, and the game consumes exactly the data the author designed — never a hand-maintained copy of it.

Storycreep ships as an open-source, self-hostable application (one container image plus PostgreSQL) and is architected so that a multi-tenant hosted service with real-time collaboration can be added later without rewriting storage, permissions, or sync.

### 1.2 Goals

| ID | Goal | How it is measured |
| --- | --- | --- |
| G1 | An author can design a complete branching narrative — conversations, quests, conditions, variables — in one place. | A 2,000-node, 30-board project can be authored, validated, and published without external tooling. |
| G2 | Cross-conversation dependencies are visible and maintainable, not discovered by playtesting. | For any variable, the author can see every write and read in ≤2 interactions; publishing is blocked on dangling references. |
| G3 | The game runs exactly the data the author designed. | The Godot runtime and the web play mode pass the same shared conformance test suite (§8.6). |
| G4 | The game is never changed by accident. | Every change to game data requires an explicit human action in the Godot editor, preceded by a diff. |
| G5 | Self-hosting is genuinely easy. | `docker compose up` on a clean host yields a usable instance in under 5 minutes with no email, Redis, or object-storage configuration. |
| G6 | The tool is usable on an Android tablet, including offline. | Reference-device performance targets in §9.1 are met; a pinned project can be edited with no network and reconciled on reconnect. |
| G7 | The MVP does not foreclose the hosted, collaborative future. | Every decision in §11 is implemented in the MVP codebase, including the ones the MVP UI does not expose. |
| G8 | The data is open. | Versioned JSON Schema, documented migrations, full export/import, and a documented REST API — all usable without the web UI. |

### 1.3 Non-goals

| ID | Non-goal | Note |
| --- | --- | --- |
| NG1 | Being a general-purpose flowchart, mind-map, or diagramming tool. | The canvas is specialised for narrative flow. Generic diagram features are rejected by default. |
| NG2 | Being a game engine, scripting language, or behaviour-tree editor. | The expression language is deliberately small and total (§5.8). Game logic beyond narrative state belongs in the engine. |
| NG3 | Shipping engine integrations beyond Godot in the MVP. | Unity/Unreal/web runtimes are possible later; the JSON format and REST API are the integration contract, so third parties can build their own. |
| NG4 | Voice/audio production, localisation vendor workflows, or asset pipelines. | Text export (FR-TEXT-05) is the seam to those tools. |
| NG5 | Real-time co-editing in the MVP. | Architecture supports it (ADR-004, ADR-005); UI arrives in the Collaboration phase. |
| NG6 | Supporting any database other than PostgreSQL. | ADR-001. No SQLite, no MySQL, including for self-hosting. |
| NG7 | A visual scripting system for gameplay. | Conditions and assignments only. |
| NG8 | Telemetry or phone-home of any kind. | ADR-026. Adoption is measured through public, non-invasive signals (§14). |

### 1.4 Product pillars (traceability)

| Pillar | Primary requirements | Primary ADRs |
| --- | --- | --- |
| One codebase, two deployment modes | FR-ADMIN-01…06, FR-ENT-01…03, FR-PUB-04 | ADR-019, ADR-010 |
| Public presentation + the tool | FR-PUB-01…09, FR-OFF-01 | ADR-012 |
| Narrative model with logic | FR-EDIT-*, FR-COMP-*, FR-VAR-*, FR-EXPR-*, FR-QUEST-* | ADR-014, ADR-020 |
| Dependency visibility | FR-DEP-01…06 | ADR-004 |
| Play mode / simulator | FR-PLAY-01…07 | ADR-014 |
| Godot integration | FR-GODOT-01…11 | ADR-022 |
| Safe, versioned sync | FR-SNAP-*, FR-SYNC-* | ADR-015, ADR-016, ADR-025 |
| Open data | FR-DATA-01…05, FR-API-01…05 | ADR-016, ADR-017 |

---

## 2. Target users and personas

### 2.1 P1 — Solo indie developer ("Tomáš")

Builds a narrative-heavy RPG in Godot 4 alone or with one artist. Comfortable with git, docker-compose, and GDScript. Currently keeps dialogue in a mix of JSON files and a spreadsheet of quest flags, and loses an afternoon every time a flag is renamed.

- **Needs:** authoring and the game in one loop; no silent changes to the game; data in git; no vendor lock-in; works offline on a train.
- **Success:** a conversation is designed, published, pulled, and running in the game within one session; renaming a flag updates every reference and the game picks it up on the next pull.
- **Blockers if unaddressed:** having to run Redis and object storage; a proprietary binary format; an editor that cannot handle 2,000 nodes.

### 2.2 P2 — Writer without coding skills ("Hana")

Writes dialogue and quest text for a small studio. Does not read code and will not open a terminal. Works on a Windows laptop and an Android tablet, often in a café with bad Wi-Fi.

- **Needs:** writing-first surfaces (script/outline view), plain-language conditions, immediate playthrough of her own scene, a way to see *why* an option is hidden, and comments to discuss lines with the designer.
- **Success:** writes and playtests a gated conversation without asking a developer what a variable is; understands "this option needs `met_elara` to be true, which is set in *Elara — First Meeting*".
- **Blockers if unaddressed:** an expression box with raw syntax errors and no help; a canvas that requires a mouse; any workflow that requires publishing to see her own text.

### 2.3 P3 — Small team (2–8 people: designer, writer, developer)

One instance, one workspace, several projects. Roles matter: the writer should not be able to publish a release; a contractor should see exactly one project.

- **Needs:** invites, roles, comments, visible history of who changed what, confidence that two people editing the same board will not lose work, and a single place the build pulls from.
- **Success:** the developer pins a release for the current milestone while the writer continues on the draft; the build is reproducible.
- **Blockers if unaddressed:** last-write-wins overwrites; no audit trail; no way to stop a draft reaching the game.

### 2.4 P4 — Studio on the hosted service (later phase)

10–60 people, several concurrent projects, EU-based, needs SSO, auditability, guaranteed backups, and a DPA. Pays per seat.

- **Needs:** real-time co-editing with presence, SSO/OIDC, workspace-level audit and retention policy, uptime and support, usage limits that are clear before they are hit.
- **Success:** procurement passes on the DPA and sub-processor list; two writers edit the same board at once without coordination.
- **Blockers if unaddressed:** tenancy that cannot be audited; no data-export story; a collaboration model bolted on after launch.

### 2.5 Secondary: self-hosting admin

Often the same person as P1 or the P3 developer. Cares about upgrade safety, backup/restore, and not being surprised by outbound network calls.

---

## 3. Key end-to-end user journeys

Each journey lists the requirements it exercises; a journey is "done" for a phase when all of its MVP-phase requirements pass their acceptance criteria.

### J1 — Visitor discovers Storycreep, signs up, lands in the tool

1. A visitor arrives at `/` from a search result or a forum link. The page is server-rendered static HTML: what Storycreep is, the dependency problem it solves, three annotated screenshots, a short demo video or interactive sample, links to GitHub and docs, and "Try the hosted service" / "Self-host it" paths. No tool JavaScript is downloaded. (FR-PUB-01, FR-PUB-02)
2. They open `/docs/self-hosting`, copy the docker-compose snippet, and keep reading. (FR-PUB-06)
3. They click **Sign up** (hosted mode), enter email + password, and verify the email. (FR-AUTH-01, FR-AUTH-03)
4. First login creates a personal workspace named after them and offers: create a blank project, or open the sample project *The Lighthouse Keeper*. (FR-TEN-01, FR-PROJ-05)
5. They pick the sample; the tool shell loads and the board canvas opens. (FR-PROJ-04, FR-EDIT-01)
6. On the next visit, `/` detects the session and redirects straight to the last opened project. Marketing pages are never shown to an authenticated user unless explicitly navigated to. (FR-PUB-05)

*Self-hosted variant:* `/` is a login screen; step 1–2 do not exist unless the admin enabled the presentation. (FR-PUB-04)

### J2 — Designing a conversation gated by an event

1. Hana opens project *Harbour*, creates board **Elara — First Meeting**, and adds four elements with dialogue text, speaker `Elara`. (FR-PROJ-02, FR-EDIT-02, FR-TEXT-01)
2. She connects them and labels two outgoing connections "Ask about the lighthouse" and "Say nothing" — connection labels are the player's choices. (FR-EDIT-03)
3. On the last element she adds an on-exit assignment `met_elara = true`. The variable does not exist yet; the editor offers "create global bool `met_elara`" inline. (FR-VAR-01, FR-EXPR-01)
4. She opens play mode from the first node, walks the conversation, and watches `met_elara` flip to true in the variable inspector. (FR-PLAY-01, FR-PLAY-02)
5. She leaves a comment on the second node: "@tomas does the lighthouse exist yet?" (FR-COMMENT-01, FR-COMMENT-02)

### J3 — Adding an option that depends on another conversation

1. On board **Harbourmaster**, Hana adds a connection labelled "The keeper sent me." (FR-EDIT-03)
2. She sets a condition on that connection: `met_elara == true`. Autocomplete lists the variable with its description and the note "written in *Elara — First Meeting*". (FR-EXPR-01, FR-DEP-01)
3. The board header now shows "depends on 1 other board"; the dependency view draws **Harbourmaster → requires → Elara — First Meeting**. (FR-DEP-02)
4. She runs play mode on **Harbourmaster** with a clean state: the option is hidden, and in author view it is listed as hidden with the reason "`met_elara == true` is false". She toggles `met_elara` in the inspector and the option appears. (FR-PLAY-03)
5. Validation reports no warnings. Had she misspelled the variable, publishing would be blocked with an error pointing at the connection. (FR-DEP-03, FR-DEP-04)

### J4 — Publishing a snapshot

1. Tomáš opens **Releases**, clicks **Publish**, and sees the validation report: 0 errors, 2 warnings (one variable written but never read). (FR-SNAP-01, FR-DEP-04)
2. He writes a changelog note "Harbour intro + keeper gate", changes the proposed patch version `1.3.1` to `1.4.0` because the release adds a conversation, and publishes. (FR-SNAP-01)
3. The snapshot is built asynchronously, becomes immutable, and appears in the list with author, timestamp, note, entity counts, and a download link. (FR-SNAP-01, FR-SNAP-02, FR-SNAP-03)
4. He compares `1.4.0` with `1.3.0` in the web diff: 12 nodes added, 3 modified, 1 variable added. (FR-SNAP-04)

### J5 — Pulling into Godot and reviewing the diff

1. In Godot, Tomáš opens the **Storycreep** dock. The instance URL and project are already in `res://storycreep/connection.json`; his token lives in his personal editor settings, not in the project. (FR-GODOT-01)
2. He clicks **Check for updates**. The dock shows "Release 1.4.0 available — currently pinned to 1.3.0". Nothing has been downloaded into the project. (FR-SYNC-03, FR-GODOT-02)
3. He clicks **Review changes**. The addon downloads 1.4.0 into its cache outside the project and computes the diff locally. The diff panel lists, grouped by board: added/removed/modified nodes, changed choice labels and conditions, added/removed/retyped variables, and a prominent section "3 files in res://storycreep/ were modified locally and will be overwritten". (FR-SYNC-04, FR-SYNC-08, FR-GODOT-03)
4. He clicks **Apply**. Files are written atomically, the pin moves to `1.4.0`, the previous snapshot stays in the local cache, and Godot re-imports. (FR-SYNC-05, FR-GODOT-03)
5. He runs the game; the new conversation is live. (FR-GODOT-05, FR-GODOT-06)

### J6 — Rolling back

1. A bug appears in `1.4.0` the evening before a demo. In the dock, Tomáš selects `1.3.0` from version history and clicks **Roll back**. (FR-SYNC-05)
2. The same diff screen appears, now describing the reverse change. He confirms; `1.3.0` is restored from the local cache without network access, and the pin moves back. (FR-SYNC-05, FR-SYNC-08)
3. A saved game created against `1.4.0` is loaded: the runtime reports that two variables no longer exist, drops them, applies defaults for anything new, and continues. (FR-GODOT-07)

### J7 — Offline editing on a tablet

*Precondition:* the instance is served over HTTPS (always true when hosted; on a self-hosted instance, via a TLS-terminating proxy), because browsers only allow service workers and persistent storage in a secure context (FR-OFF-01).

1. Before a flight, Hana marks project *Harbour* **Available offline**; the PWA caches it. (FR-OFF-02)
2. Offline, she edits text, adds nodes, and runs play mode locally. Edits queue as commands. (FR-OFF-03, FR-OFF-05)
3. On reconnect, queued commands replay. Edits that do not collide are applied silently; one node whose text the designer also changed lands in a review queue showing both versions side by side. She keeps hers. Nothing is discarded without a decision. (FR-OFF-04)

### J8 — Inviting a collaborator and co-editing a board (Collaboration phase)

1. Tomáš invites `hana@example.com` as **Editor** on the workspace and **Commenter** on one project. (FR-TEN-02, FR-TEN-03, FR-TEN-04)
2. Both open the same board. Presence avatars and live cursors appear; selections are shown per user. (FR-RT-03)
3. They type in the same node's text at the same time; the text merges character-by-character with no conflict dialog. Structural edits (moving nodes, rewiring connections) remain serialised through the command pipeline. (FR-RT-04)
4. The activity feed records every change with author and time; the audit log is exportable. (FR-TEN-08, FR-TEN-09)

### J9 — Writing a quest that a conversation opens (v1.1)

1. Hana opens **Quests** and creates *Bring the oil*, with the tasks *Buy clean oil* and *Take it to Elara*. She leaves **Completes itself** on. (FR-QUEST-01, FR-QUEST-06)
2. As its **Available when**, she enters `visited(node("…"))`, and chooses the node of **Elara — First Meeting** where Elara says that the lamp is dark. (FR-QUEST-02)
3. On board **Harbourmaster**, she gives the choice "Any work for me?" the condition `quest.bring_the_oil.available`. The node that it leads to sets `quest.bring_the_oil.status = "active"` on enter, and two later nodes each set a task done. (FR-QUEST-04)
4. In play mode, the choice is hidden until she has walked Elara's conversation, and the panel says why. After the second task, the quest is `completed`, which opens Elara's thanks. (FR-QUEST-05, FR-QUEST-07)
5. The dependency view draws **Harbourmaster** as depending on **Elara — First Meeting** through the quest, and the validation has no warning of it. (FR-QUEST-08)
6. She publishes. Tomáš pulls the release, reviews the new quest in the diff, and his game's quest log lists it with `get_quests("active")`. (FR-QUEST-03, FR-QUEST-09)

---

## 4. Functional requirements

### 4.0 Conventions

**Priority (MoSCoW):** `Must` — the target phase is not shippable without it. `Should` — important, may slip one phase. `Could` — included if cheap. `Won't (now)` — explicitly out of the named phase, recorded so it is not re-litigated.

**Phase:** `MVP` · `v1` · `v1.1` (quests) · `Collab` (collaboration phase) · `SaaS` (hosted service phase) · `Later` (no committed phase). Full phase scope is in §12.

**Dependencies:** requirement IDs that must be implemented first. `—` means none. Dependencies define the implementation order; a topological sort of this graph is a valid work plan. The graph must stay acyclic. A documentation check extracts every "Depends on" field and fails on a cycle or on a reference to an unknown ID. When two requirements describe the same flow from different angles, the one that owns the mechanism comes first, and the other depends on it.

**Acceptance criteria** are numbered `AC1…ACn` and written to be directly convertible into automated tests. "The API rejects X" means HTTP 4xx with a documented error code (§10.5), not a UI-level block. Unless stated otherwise, every criterion applies in both self-hosted and hosted mode.

**Standing criteria** (apply to every requirement, not repeated below):
- SC1 — Every mutating operation goes through the command pipeline (§10.4) and is authorised against the actor's effective role (§5.6).
- SC2 — Every tenant-owned read and write is scoped to a workspace and is additionally protected by row-level security (ADR-002).
- SC3 — Every user-facing string is externalised through the i18n layer (FR-I18N-01).
- SC4 — Every new API endpoint appears in the OpenAPI document and has at least one integration test against a real PostgreSQL instance.
- SC5 — No feature introduces an outbound network call from a self-hosted instance (ADR-026).

---

### 4.1 Public presentation (FR-PUB)

#### FR-PUB-01 — Static marketing site
- **Priority:** Must · **Phase:** MVP · **Depends on:** —
- **Requirement:** A statically generated site serves `/` (what Storycreep is, the cross-conversation problem, feature overview with annotated screenshots), `/features`, `/self-hosting`, `/changelog` (generated at build time from the release-note files in the repository, one for each release, `docs/release-notes/<version>.md`), and legal pages: `/legal/licence`, which explains the licences (ADR-011), and `/legal/privacy` and `/legal/terms`, templates clearly marked as templates until FR-GDPR-04 (plan note N115). It is built from the same design tokens and message catalog as the tool but shares no runtime code with it, and runs no script, but the documentation's search page (FR-PUB-06). The build reads its outbound links from its environment: `STORYCREEP_SITE_GITHUB_URL`, `STORYCREEP_SITE_DOCS_URL`, and `STORYCREEP_SITE_HOSTED_URL`, without which the site offers no hosted service.
- **Acceptance criteria:**
  - AC1 — Every marketing route returns complete, readable HTML with JavaScript disabled.
  - AC2 — The tool's JavaScript bundle is not referenced by any marketing page (asserted in a build test over the emitted HTML).
  - AC3 — Marketing pages are served by the Go binary from embedded assets; no Node process exists at runtime.
  - AC4 — All outbound links to GitHub, docs, and the hosted service are configurable at build time, not hardcoded in templates.
  - AC5 — `/changelog` is generated at build time from the release-note files: a build test asserts that every release-note file in the repository appears on the page, and adding a file needs no template change.

#### FR-PUB-02 — SEO fundamentals
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PUB-01
- **Requirement:** Each marketing and docs page has a unique title and meta description, canonical URL, Open Graph and Twitter card metadata, and JSON-LD (`SoftwareApplication` on `/`, `Article` on docs pages). A `sitemap.xml` and `robots.txt` are generated at build time. Tool routes (`/app/*`) are `noindex` and disallowed in `robots.txt`, which disallows the API (`/api/*`) too. The documentation's search page, whose results are no page of their own, is `noindex` and not in the sitemap (plan note N116). The absolute URLs of the pages, the sitemap, and `robots.txt` name the `STORYCREEP_PUBLIC_URL` of the instance that serves them, which the server writes in place of a placeholder origin of the build as it loads the site, so that each instance's sitemap lists pages of its own host (plan note N115).
- **Acceptance criteria:**
  - AC1 — A build-time test asserts unique non-empty `<title>` and `<meta name="description">` on every emitted page.
  - AC2 — `sitemap.xml` lists exactly the public pages and no `/app/*` route.
  - AC3 — Lighthouse (mobile, throttled) scores ≥95 for Performance, SEO, and Best Practices on `/` and on a representative docs page, enforced in CI.
  - AC4 — `/app/*` responses carry `X-Robots-Tag: noindex`.

#### FR-PUB-03 — Interactive demo (editable local-only sandbox)
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-PUB-01, FR-PROJ-05, FR-OFF-03, FR-OFF-05
- **Requirement:** `/demo` loads the real editor against the sample project held entirely in the browser's local store, with server synchronisation disabled. Visitors can edit nodes and text, create connections and conditions, run play mode, and open the dependency view — the full authoring experience, with nothing persisted beyond the browser session. A persistent banner states that nothing is saved and offers sign-up / self-host. Actions that inherently require a server (publishing, invites, uploads, exports to the server) are disabled with a reason. The sandbox reuses the offline store and command queue (FR-OFF-02/03) with the sync transport replaced by a no-op, so it is the same editor, not a mock.

  The demo is the app as it is without a connection (plan note N154): the sample is a project that its page keeps offline, whose changes wait in the command queue, and which nothing ever sends. Everything that works offline works in it: the boards, the variables, the components, and their types, the host functions, play mode, the validation, the dependency view, the explanation of what gates a node or a choice, and undo; and everything that needs a connection there says, in the demo's own words, that it needs a server, among them copy and paste, saved play states, comments, and images. The project's navigation shows the pages that read the server alone (search, statistics, releases, comments, trash, access, and settings) disabled, with why, and each says so itself where an address leads to it. A rename of a key changes the key alone, as the server is what rewrites the expressions that name it (FR-VAR-04), and its dialog says so.

  No server checks a change there, so the demo itself does what of the server's part keeps the project one that play mode and the validation take. It gives a board's slug, and a type's, an attribute's, or a component's key, that the change leaves out one that nothing else has. It refuses, in the form or the dialog that made the change, a blank name, a slug or a key that is none or that is taken, a name of a host function, or of one of its parameters, that is none, that is taken, or that a built-in function has, an enum's options that are too many, too long, or named twice, a string or a text that is too long, and the deletion of a folder that is not empty, or of a type that has components. It converts the components' values as an attribute's type changes. And it lists the uses of a used variable or component before it lets its deletion be forced. Whatever else a server would refuse, it takes as it is.

  A demo is a browser tab's own. It lasts until its visitor clears it or the tab closes, whatever other pages the tab goes to meanwhile, and a reload of the tab, or its return to the demo, offers to resume it or to start over. A demo that the browser does not let the page read is not deleted for it: the page says so, and offers to try again or to start over. It keeps the project in a database whose name holds the demo's ID, and the rest, as the undo's steps, in the tab's session storage under keys that hold it; it writes no cookie and no local storage, and registers no service worker. A second tab, one duplicated from the first among them, has a demo of its own. *Start over* and *Delete and leave* delete all of it, and keep nothing that the page would write after. No browser tells a page that its tab closes, nor another whether a tab that shows another page has a demo to come back to, so the database of a tab that closed stays until a page of the demo's or of the tool's opens in the browser a day or more after the demo was open last, which deletes it a few seconds later; no page shows it meanwhile.

  The server serves the demo while it serves the public site (FR-PUB-04), at `/demo` alone, with `X-Robots-Tag: noindex`: its pages are in the address's fragment, so that a host of static files, which answers `/demo` with `demo.html` of the tool's build, and `/app/assets/` with the build's assets, serves it too. The site's home page leads to it. The banner's *Sign up* leads to the hosted service where the build names one (`STORYCREEP_SITE_HOSTED_URL`), and else to the sign-up page of the instance.
- **Acceptance criteria:**
  - AC1 — `/demo` performs no authenticated API calls and works against a server that has zero projects, and against a static host with the API unreachable.
  - AC2 — Editing, play mode, validation, and the dependency view all work; a page reload offers "resume where you left off" from the local store or "start over".
  - AC3 — Server-only actions are visibly disabled with an explanation rather than failing.
  - AC4 — The demo bundle is lazy-loaded; `/` does not download it, and the landing page remains static HTML.
  - AC5 — Clearing the demo removes all its local data; demo data can never be confused with a real project (separate store namespace, asserted by test).

#### FR-PUB-04 — Presentation toggle for self-hosted instances
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PUB-01, FR-ADMIN-01
- **Requirement:** Config key `STORYCREEP_PUBLIC_SITE` (`on` | `off`, default `off` when `STORYCREEP_MODE=self-hosted`, default `on` in hosted mode). When `off`, `/` serves the login screen, with `X-Robots-Tag: noindex`, marketing routes, the demo (FR-PUB-03), and the documentation return 404, and `robots.txt` disallows everything.
- **Acceptance criteria:**
  - AC1 — With the default self-hosted config, `GET /` returns the login page and `GET /features` returns 404.
  - AC2 — Setting the key to `on` serves the marketing site without a rebuild or a different image.
  - AC3 — The toggle is covered by tests in both states.

#### FR-PUB-05 — Authenticated landing
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-AUTH-02, FR-PROJ-04
- **Requirement:** An authenticated request to `/` or `/login` redirects to the last opened project, or to the project list when there is none, or to the workspace-creation screen when the user has no workspace. Marketing pages remain reachable by direct URL.
- **Acceptance criteria:**
  - AC1 — Authenticated `GET /` returns 302 to `/app/projects/{id}/boards/{boardId}` when a last-opened project exists.
  - AC2 — Authenticated `GET /` returns 302 to `/app/projects` when it does not.
  - AC3 — Anonymous `GET /` is unaffected.
  - AC4 — The redirect adds at most one round trip (no client-side flash of marketing content).

#### FR-PUB-06 — Documentation site
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PUB-01
- **Requirement:** `/docs` contains, at minimum: getting started, self-hosting with docker-compose, backup and restore, the narrative model, the expression language reference, the JSON schema reference (generated from the schema), the Godot addon guide, and the REST API reference (generated from OpenAPI). Docs are versioned per release: `/docs` documents the build's own release, or the main branch's development, and each minor release's documentation is archived in the repository as it releases, which every later build serves at `/docs/<major>.<minor>/`, with a menu of the versions (plan note N116). Search runs in the browser, from an index that the build writes, on a search page of its own, to which the form of every page of the documentation sends its query, the one page of the site that runs a script.
- **Acceptance criteria:**
  - AC1 — The expression reference and JSON schema reference are generated from the implementation's source of truth in CI; a drift between them and the code fails the build.
  - AC2 — Docs are searchable client-side without a third-party service.
  - AC3 — Docs render and are navigable at 360 px width.

#### FR-PUB-07 — Pricing and plan comparison
- **Priority:** Must · **Phase:** SaaS · **Depends on:** FR-PUB-01, FR-ENT-01
- **Requirement:** `/pricing` renders plans, limits, and features from the same entitlement definitions the server enforces.
- **Acceptance criteria:**
  - AC1 — Plan limits shown on the page are generated from the entitlement definition file; a test asserts page content matches server-enforced limits.
  - AC2 — The page states explicitly that self-hosting is free and unlimited.

#### FR-PUB-08 — Localised marketing routes
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-PUB-02, FR-I18N-03
- **Requirement:** Czech versions of marketing and key docs pages under `/cs/*`, with `hreflang` alternates and a language switcher that preserves the current path.
- **Acceptance criteria:**
  - AC1 — Every localised page emits reciprocal `hreflang` links including `x-default`.
  - AC2 — Missing Czech translations fall back to English with the correct `hreflang` and no empty page.

#### FR-PUB-09 — Changelog and release feed
- **Priority:** Could · **Phase:** v1 · **Depends on:** FR-PUB-01
- **Requirement:** An RSS/Atom feed of the release notes that `/changelog` is built from (FR-PUB-01), with each tagged release published automatically on the next site build.
- **Acceptance criteria:** AC1 — Feed validates against the Atom schema. AC2 — A new tagged release appears in the feed after a site rebuild with no manual editing.

---

### 4.2 Identity and authentication (FR-AUTH)

#### FR-AUTH-01 — Account creation
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-01
- **Requirement:** Local accounts with email and password. In hosted mode, open self-service signup. In self-hosted mode, signup is controlled by the policy (`closed`, `invite`, or `open`) that first-run setup chooses and stores with the instance, `closed` if it chooses none, which `STORYCREEP_SIGNUP` overrides for as long as it is set; the first owner account is created by the first-run flow, and registration is refused until that flow completes (FR-ADMIN-02). Under `invite`, only an invitation's link registers an account, which accepts the invitation in the same step, unless the invitation's workspace has as many members as it may have, when an invitation to an address registers the account alone and a link invitation registers none (FR-TEN-02); under `closed`, no one registers, with an invitation or without, so only an account that exists already accepts an invitation. Passwords are hashed with argon2id (documented parameters), minimum 12 characters, checked against a bundled list of the 10k most common passwords. `GET /api/v1/instance` says which policy applies, so that a page offers registration only where anyone may register (plan note N61).
- **Acceptance criteria:**
  - AC1 — Creating an account with an existing email returns the same generic response as a successful signup in hosted mode (no account enumeration) while sending no second account.
  - AC2 — Passwords shorter than 12 characters or present in the common list are rejected with a field-level error.
  - AC3 — With `STORYCREEP_SIGNUP=closed`, `POST /api/v1/auth/register` returns 403 regardless of payload.
  - AC4 — Password hashes are argon2id; a test asserts no endpoint ever returns a hash.

#### FR-AUTH-02 — Sessions
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-AUTH-01
- **Requirement:** Login creates an opaque server-side session stored in PostgreSQL, delivered as an `HttpOnly; SameSite=Lax` cookie. Whether the cookie is `Secure` depends on the configured public base URL (`STORYCREEP_PUBLIC_URL`), not on the scheme of the incoming request, because a TLS-terminating proxy forwards plain HTTP:
  - With an `https://` base URL, the cookie is `__Host-sc_session; Secure; Path=/`. This is always the case in hosted mode.
  - With an `http://` base URL, which self-hosted mode allows, the cookie is `sc_session` without `Secure`. The instance shows the NFR-SEC-15 plain-HTTP warning, and offline features are unavailable (FR-OFF-01).

  Users can list active sessions (device, IP, last seen, created) and revoke any or all. Idle timeout 30 days, absolute lifetime 90 days, both configurable.
- **Acceptance criteria:**
  - AC1 — Revoking a session invalidates it for all app servers on the next request. Session validity is read from PostgreSQL on every authenticated request (one indexed lookup by hash); no process caches whether a session is valid. A test revokes a session through one app server and asserts that the very next request through a second server is rejected.
  - AC2 — Logout deletes the session row and clears the cookie.
  - AC3 — Session identifiers are ≥128 bits from a CSPRNG and stored hashed.
  - AC4 — Changing a password revokes all other sessions of that user.
  - AC5 — Non-GET cookie-authenticated requests require a matching CSRF token; a cross-origin POST without it returns 403.
  - AC6 — An end-to-end test completes first-run setup and login on a self-hosted instance configured with `http://<LAN IP>:8080` and keeps the session across requests. A second run behind a TLS-terminating proxy with an `https://` base URL gets the `__Host-`/`Secure` cookie.
  - AC7 — Hosted mode refuses to start with an `http://` base URL.

#### FR-AUTH-03 — Email verification, password reset, and the no-SMTP path
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-AUTH-01
- **Requirement:** Single-use, expiring tokens (24 h verification, 1 h reset). When SMTP is configured, links are emailed. When it is not, a banner states that email is not configured, and links are surfaced as copyable text to someone who already holds the matching authority:
  - **Invite links** go to the workspace admin who created the invite, or who resends it, which gives it a new link (FR-TEN-02). An invite grants only access to that workspace, which the admin controls anyway. A link invitation, which has no address to email, gives its link to that admin whether or not the instance sends email.
  - **Password-reset and verification links** go only to instance admins (instance admin screens, FR-ADMIN-03) or are printed by `storycreep reset-password` (FR-ADMIN-06). A workspace `owner` or `admin` never sees another user's reset link, because an account spans every workspace the user belongs to, and a reset would hand over access to workspaces that admin does not control.

  A link's token is stored only as a hash, so an instance admin takes a new link for an account when it is needed rather than reading one that a request left, and a request for an emailed link on an instance without SMTP is refused, the same for every address. The SMTP server is the one that first-run setup chose (FR-ADMIN-02), or the one that the configuration sets, which overrides it.

  Hosted mode always has SMTP (`EmailRequired`, §10.3), so in hosted mode no instance admin takes a link as text, and the only copyable link is the one that the operator's `storycreep reset-password` prints, which it prints in either mode, whether or not the instance sends email, because the operator can change any account in the database anyway (FR-ADMIN-06). Hosted mode requires verification before a workspace can be created; self-hosted mode does not by default.
- **Acceptance criteria:**
  - AC1 — With no SMTP configured, an invite can be completed through the inviting admin's copyable link, and a password reset through an instance admin's copyable link or the CLI; no email code path is reached.
  - AC2 — Tokens are single-use; replay returns 400 with code `token_used`.
  - AC3 — Reset requests for unknown emails return the same response and timing class as known ones.
  - AC4 — Reset tokens are invalidated when the password changes by any other route.
  - AC5 — With no SMTP configured, a user who is `admin` of workspace W2 but not an instance admin triggers a reset for a member of W2 who owns workspace W1. No API response or screen available to that admin contains the reset link or token.

#### FR-AUTH-04 — API tokens
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-AUTH-02, FR-TEN-03
- **Requirement:** Users create tokens scoped to a workspace, optionally narrowed to a single project, with a scope set (`project:read`, `project:write`, `snapshot:read`, `snapshot:write`, `export:read`) and an optional expiry. The secret is shown once, prefixed `scp_` for secret scanners, and stored only as a SHA-256 hash. Each token records `last_used_at` and creator. Tokens can be revoked. A token never exceeds the permissions of its owner at the time of use.

  Scopes are defined as follows. A scope grants exactly what its row says. The only implications are the ones listed:

  | Scope | Grants | Implies |
  | --- | --- | --- |
  | `snapshot:read` | List snapshots and their metadata, export `ready` snapshots (FR-SYNC-01), diff two snapshots (FR-SYNC-02). List the token's workspace and its projects, and read a project's name, description, and settings, so that a client that pulls releases finds them (FR-GODOT-02), and read who makes the request, the token's owner and the token itself (`GET /api/v1/auth/whoami`), so that a client shows whose token it holds (FR-GODOT-01). Grants no read of the draft's content. | — |
  | `project:read` | Everything in `snapshot:read`, plus reading draft content, draft export, diffs against the draft, and text export (FR-TEXT-05). | `snapshot:read` |
  | `project:write` | Commands on the draft (FR-API-03). | `project:read` |
  | `snapshot:write` | Publishing snapshots. | `snapshot:read` |
  | `export:read` | The authoring-data export of FR-DATA-01, which can contain comments and personal data. Not implied by any other scope. | — |

  A token that must not see unreleased work, such as a CI token that only pulls releases, holds `snapshot:read` alone.

  Tokens are for content and release automation only. **Account, credential, and administration endpoints are session-only** and reject any API token with 403 `session_required`, whatever its scopes: the session itself and signing out, password change, email verification, session listing and revocation, 2FA enrolment, its recovery codes, and its removal (FR-AUTH-06), API token creation, listing, and revocation, playtest link creation, listing, and revocation (FR-PLAY-07), account deletion, personal-data export, the account's notifications (FR-COMMENT-02), membership, invite, and role management, listing a workspace's members, creating a workspace, a workspace's settings and usage, its audit log and its export (FR-TEN-08), exporting a workspace (FR-DATA-02), creating, deleting, and restoring projects and listing a workspace's trash, and the instance-admin area. A leaked token therefore cannot mint further tokens, change credentials, or change who has access. Tokens for CI are created in the UI, on the account's API tokens screen, of a workspace or of one of its projects, whose dialog shows the secret once (plan note N61), or with `storycreep create-token` (FR-ADMIN-06).
- **Acceptance criteria:**
  - AC1 — The token secret appears in exactly one API response, at creation.
  - AC2 — A `project:read` token is rejected (403, `insufficient_scope`) on any write endpoint.
  - AC3 — A token scoped to project A cannot read project B in the same workspace (404, not 403, to avoid leaking existence).
  - AC4 — Revoking the owner's membership makes the token fail within one request.
  - AC5 — `last_used_at` updates at most once per minute per token (no write amplification).
  - AC6 — A token holding every scope receives 403 `session_required` on each session-only endpoint. A route-enumeration test asserts that every route is classified as token-capable (with its required scope) or session-only.
  - AC7 — A token holding only `snapshot:read` exports a `ready` snapshot and receives 403 `insufficient_scope` on the draft export, on every draft read, and on the authoring-data export. A table-driven test covers every (scope × token-capable route) pair, including the implications in the scope table.

#### FR-AUTH-05 — Brute-force and abuse protection
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-AUTH-02
- **Requirement:** Per-IP and per-account rate limits on login, registration, reset, and token creation, with exponential backoff and a temporary account lock after 10 consecutive failures. Limits are enforced across app servers using PostgreSQL-backed counters.
- **Acceptance criteria:**
  - AC1 — The 11th consecutive failed login within the window returns 429 with `Retry-After`, even when the password is correct.
  - AC2 — Limits hold when requests are spread across two app server processes.
  - AC3 — Successful login resets the counter.

#### FR-AUTH-06 — Two-factor authentication (TOTP)
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-AUTH-02
- **Requirement:** Optional TOTP with recovery codes; workspace owners and admins may require 2FA for all members.

  A signed-in user sets up an authenticator app in two steps, both session-only (FR-AUTH-04) (plan note N136): `POST /api/v1/auth/two-factor/setup` gives the account a new secret, shown once, as text and as an `otpauth://` URI for a QR code, of codes of 6 digits, of HMAC-SHA-1, every 30 seconds (RFC 6238), and `POST /api/v1/auth/two-factor` takes one of its codes within an hour, with the account's password, which makes it the account's, in place of one that it had, gives the account 10 recovery codes, in place of the old ones, shown once, revokes the account's other sessions, and gives the session a new secret, as a password change does (FR-AUTH-02 AC4). The database holds the authenticator's secret, which the server needs to compute its codes, and which nothing shows again, and each recovery code, of 80 random bits, as its SHA-256 hash. Once the account has an authenticator, `POST /api/v1/auth/login` answers its right password with 401 `two_factor_code_required` and starts no session, but a second step of 5 minutes, whose `details.challenge` `POST /api/v1/auth/login/two-factor` completes with a code of the app, of the current 30-second step or one either side of it, or with a recovery code that has not been used. A code signs in once; a wrong one counts as a failed sign-in of the account's address, and the password's step counts as one until the code's step succeeds (FR-AUTH-05); 5 wrong codes, a change of the password or of 2FA, and the account's suspension or deletion end the step. The user replaces the recovery codes, or turns 2FA off, with the account's password; an instance admin turns it off for a user who lost both the app and the codes (FR-ADMIN-03), and so does the operator's `storycreep reset-2fa` (FR-ADMIN-06). A reset of the password leaves 2FA on. The account's own page shows whether 2FA is on, since when, and how many recovery codes are left.

  A workspace's owners and admins require 2FA of its members with `two_factor_required` of `PATCH /api/v1/workspaces/{workspace_id}` (§5.6, "Workspace settings, retention, 2FA policy"), which needs their own account to have it, and which the audit log records (`workspace.two_factor_change`). While it does, a member whose account has not set 2FA up, whatever their role, a guest too, is answered with 403 `two_factor_required` on every route of the workspace and of its projects, and so is every request with their API tokens, but reading the workspace itself, which says that it requires it, the list of their workspaces, and that of the deletions that they may cancel, until they set it up, and their notification centre leaves out the workspace's notifications, whose comments are its projects' content (FR-COMMENT-02); a user whose role there is `none` is answered with 404, as ever (§5.5). An instance admin acting as owner through `InstanceAdminAccess` (§5.5) is not held to it. The web app shows such a member the way to set 2FA up in place of the workspace's pages. The audit log records the setup and its refusals (`auth.two_factor_enable`), the removal (`auth.two_factor_disable`) and an instance admin's or the operator's (`auth.two_factor_reset`), the replacement of the recovery codes (`auth.recovery_codes_regenerate`), and, of a sign-in, a wrong code and whether a code of the app or a recovery code completed it (`auth.login`).
- **Acceptance criteria:** AC1 — Enrolment requires proving one valid code. AC2 — Recovery codes are single-use and hashed. AC3 — When a workspace requires 2FA, members without it are forced into enrolment before any project access.

#### FR-AUTH-07 — OIDC / SSO
- **Priority:** Won't (MVP) · **Phase:** SaaS · **Depends on:** FR-AUTH-02, FR-TEN-03
- **Requirement:** OIDC login with optional just-in-time provisioning and group→role mapping, configurable per workspace (hosted) or per instance (self-hosted).
- **Acceptance criteria:** AC1 — A user can link an OIDC identity to an existing local account without losing membership. AC2 — Instance config can disable password login once OIDC is active.

---

### 4.3 Workspaces, membership, and permissions (FR-TEN)

#### FR-TEN-01 — Workspaces
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-AUTH-01
- **Requirement:** A workspace is the tenant boundary and owns projects, members, tokens, assets, and usage. Every user gets a personal workspace on first login. Users may belong to many workspaces and switch between them. Workspace settings: name, slug, default locale, retention settings, 2FA requirement (v1).
- **Acceptance criteria:**
  - AC1 — Every tenant-owned table has a non-null `workspace_id` with a foreign key; a schema test enumerates tables and fails on omissions. The single documented exception is `audit_entry`: its `workspace_id` is indexed and protected by RLS but has no foreign key, so audit history outlives a hard-deleted workspace (FR-TEN-05 AC2), and it is null for an event that belongs to no workspace (FR-TEN-07).
  - AC2 — Creating a workspace makes the creator its owner.
  - AC3 — Slugs are unique per instance and validated against a reserved-word list.

#### FR-TEN-02 — Invitations and membership
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-01, FR-AUTH-03
- **Requirement:** Admins invite by email with a role; invites expire in 14 days, can be revoked and resent, and work via emailed or copyable link. Accepting creates or links an account and adds a membership. Members can be removed; the last owner cannot be removed or demoted. Removing a member revokes the playtest links that they made in the workspace (FR-PLAY-07) and the workspace's open invitations that the member made, those whose link the member was last given as text, as by resending one, and those to the member's address, so that no link that they hold lets them back in. Changing a member's role revokes the open invitations that the member made or was last given the link of as text whose role the new role may not give (§5.6): every one, for a role that does not manage members, and those as `owner`, for `admin`, so that no link that they hold gives what their role no longer may. The end of an account's instance-admin access (§5.5) revokes in the same way, in every workspace, the open invitations that it made or was last given the link of as text whose role its own role there may not give. Every member with a role in the workspace, which a guest's is not (§5.5), sees the workspace's members and their roles; only owners and admins see the members' email addresses and the invitations (§5.6). An address has one open invitation of a workspace at most, and resending an invitation gives it a new link, in place of the old one, and 14 days more. A workspace emails an address one invitation in 10 minutes at most, so the email of an invitation made or resent sooner after the last one to its address is sent once those 10 minutes have passed, with the latest link, and resending again and again cannot flood an inbox. The instance emails a mailbox 10 invitations at most in each clock hour (UTC), from all workspaces together, counting the addresses that differ only in a +tag, in how their domain is written, or, at Gmail, in dots, as one mailbox, so that an account that owns many workspaces, or invites many addresses of one mailbox, cannot flood one either: the email of an invitation over that limit is not sent, the invitation stays without a link, and its admins send it anew later. Nothing tells a workspace why. An email counts once, in the hour that the instance first tries to send it, so that one sent again after a failure, as while the SMTP server is down, counts nothing more. An emailed invitation names the instance and the role, but neither the workspace nor who invites, whose names their users chose; the page that its link opens shows the workspace. Accepting needs an account: a signed-in user accepts with the link, and someone without an account registers one with it, which accepts the invitation in the same step, under the `invite` and `open` signup policies (FR-AUTH-01), and answers the same whether or not the address has an account already. A workspace that has as many members as its plan, or the instance's cap, allows (FR-ENT-01), guests included, refuses an acceptance with `limit_exceeded` and keeps the invitation open, while registering with the link of an invitation to an address still adds the account, without the membership, and answers the same, so that the answer still does not tell whether the address has an account; the account accepts the invitation once a member has left. A link invitation registers any address, so one that stayed open so would register account after account, where the `invite` policy lets an invitation register one: registering with its link is refused with `limit_exceeded` instead, whatever the address, for as long as the workspace is full, which tells nothing of the address either.
- **Acceptance criteria:**
  - AC1 — Accepting an expired or revoked invite returns 410.
  - AC2 — Removing or demoting the last owner returns 409 with `last_owner`.
  - AC3 — An invite accepted by a different email than addressed is rejected unless the invite was created as a link invite.
  - AC4 — An invitation that an account made, or was last given the link of as text, answers 410 `invite_revoked` once the account is removed from the workspace, and once its role there, after a role change or the end of its instance-admin access (§5.5), may no longer give the invitation's role.

#### FR-TEN-03 — Workspace roles
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-02
- **Requirement:** Roles `owner`, `admin`, `editor`, `commenter`, `viewer`, `guest` exist in the data model and are enforced by the API from the MVP. The permission matrix is §5.6. The MVP UI exposes owner, admin, editor, commenter, viewer at workspace level; `guest` is assigned implicitly by project-level grants.
- **Acceptance criteria:**
  - AC1 — A table-driven test covers every (role × operation) pair in §5.6 with an explicit allow/deny expectation. An operation whose requirement belongs to a later phase (for example restoring a draft from a snapshot, FR-SNAP-05) joins the test in that phase.
  - AC2 — Permission checks happen in the service layer, not in handlers; a lint test asserts no handler writes to a repository directly.
  - AC3 — A `viewer` receives 403 on every mutating endpoint and 200 on reads.
  - AC4 — An `admin` who grants the `owner` role (by role change or by invite), demotes an owner, or removes an owner receives 403 `owner_required`. An `owner` can do all three, subject to the last-owner rule (FR-TEN-02 AC2).

#### FR-TEN-04 — Project-level role overrides
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-03, FR-PROJ-01
- **Requirement:** A membership can carry per-project grants that raise or lower the effective role for that project. Effective role = project grant if present, else workspace role. A `guest` has no workspace-wide access and sees only projects granted explicitly. A grant's role is one of `admin`, `editor`, `commenter`, `viewer`; `owner` cannot be granted per project. A project grant affects only operations on that project. Workspace-scoped operations (§5.6) are always authorised by the workspace role (§5.5), never by a project grant. A grant of an owner's membership replaces the owner's role on its project, so only an `owner` sets or removes one, as only an owner demotes an owner (FR-TEN-03 AC4).
- **Acceptance criteria:**
  - AC1 — An `editor` downgraded to `viewer` on project X can still edit project Y.
  - AC2 — A `guest` listing projects sees only granted ones; a direct URL to another project returns 404.
  - AC3 — Effective-role resolution is a single pure function with unit tests over all combinations.
  - AC4 — A `guest` or a `viewer` with an `admin` grant on project X is refused every workspace-scoped operation: inviting or removing members, changing roles, managing grants, workspace settings, creating or importing projects, managing other members' tokens, and, from v1, the audit log (FR-TEN-08). The `viewer` receives 403. The `guest`, whose workspace role is `none` (§5.5), receives 404 on the workspace's routes, as every user whose role there is `none` does, and 403 on the routes of project X itself, such as deleting it or managing its grants, because the grant shows X to them.
  - AC5 — Creating a grant with role `owner` returns 400.
  - AC6 — A signed-in user with no membership in the workspace receives 404 on every project and workspace route of that workspace, never 500. Unit tests cover the no-membership case in both resolution functions.

#### FR-TEN-05 — Workspace deletion
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-01, FR-JOBS-01
- **Requirement:** An owner can delete a workspace. Deletion is soft for 30 days (configurable), blocks all access immediately, and is then hard-deleted by a background job including assets. Owners can cancel during the grace period.
  The owner confirms the deletion by typing the workspace's slug, which the request carries as `confirm` too. The grace period is the instance's `STORYCREEP_WORKSPACE_DELETION_GRACE`, from 1 hour to a year, 30 days by default, fixed for each deletion as it is requested. While it lasts, every route of the workspace, of its projects, of its API tokens, and of its invitations answers every member, its owners too, as though the workspace did not exist, but for the cancellation, which only an owner may make; its owners find it on a list of the deletions that they may cancel, which nothing else lists. A cancellation is refused (409 `last_owner`) while none of the workspace's owners keeps their account, as when its sole owner deleted it and then their account (FR-GDPR-02), whose hard deletion would leave it without an owner, or without a member; only an instance admin acting as its owner (§5.5) meets the refusal, as any other owner who asks keeps theirs, and the cancellation of an owner's account deletion comes first, as in the instance-admin area (FR-ADMIN-03). Once it has passed, an hourly job deletes the workspace's files from the assets' store, and then, through the maintenance path (§5.4), every row of the workspace but its audit entries, and the accounts of its imported identities (FR-DATA-01) that no other workspace's identity is. The audit log records the deletion (`workspace.delete`), its cancellation (`workspace.restore`), and the hard deletion (`workspace.purge`, without an actor).
- **Acceptance criteria:**
  - AC1 — Immediately after request, all API access to the workspace returns 404 for all members.
  - AC2 — After the grace period, no row referencing the workspace remains in any table except `audit_entry`, and all blobs are deleted; verified by an integration test with a seeded workspace. Snapshots are deleted as whole rows; the immutability in FR-SNAP-01 forbids changing a snapshot, not removing it with its workspace. Audit entries are deliberately kept, because the record of who deleted a workspace must outlive it. They are removed only by the audit retention job when they reach the retention age (FR-TEN-07, FR-GDPR-03).
  - AC3 — Cancelling restores access with all content intact.

#### FR-TEN-06 — Ownership transfer
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-TEN-03
- **Requirement:** An owner can transfer ownership to another member; in hosted mode the new owner inherits billing responsibility.

  An owner hands their own ownership of a workspace over to another member with `POST /api/v1/workspaces/{workspace_id}/members/{membership_id}/transfer-ownership` (plan note N137), session-only (FR-AUTH-04), which the workspace's slug, as `confirm`, confirms, as it confirms a deletion (FR-TEN-05): in one transaction, the member becomes an owner, unless they are one already, and the owner an admin, so that the workspace has an owner whose account is active before, during, and after it (FR-TEN-02 AC2). Only an owner by their own membership may (§5.6): an admin is answered with 403 `owner_required`, and so is an instance admin acting as owner through `InstanceAdminAccess` (§5.5) without an owner's membership, which holds no ownership to hand over. The member is any other member of the workspace, a guest too, whose account is active: one whose account an instance admin suspended (FR-ADMIN-03), or whose deletion is pending (FR-GDPR-02), would hold an ownership that does not count, and is refused with 409 `member_inactive`. A member whom the workspace's requirement of 2FA holds back (FR-AUTH-06) may take it over, and acts as its owner once they set 2FA up. The owner's demotion revokes their open invitations as owner, as every demotion to admin does (FR-TEN-02 AC4). The responsibility for the workspace's billing moves to the member through the entitlement layer's billing hook (FR-ENT-04), in the transfer's transaction, which does nothing until FR-ENT-04 gives the instance a payment provider. The audit log records the transfer (`workspace.ownership_transfer`), with each role change (`membership.role_change`). The web app offers it to an owner on each other member of the member list.
- **Acceptance criteria:** AC1 — Transfer requires confirmation from the current owner and leaves at least one owner at all times.

#### FR-TEN-07 — Audit log (recording)
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-01
- **Requirement:** Security- and tenancy-relevant events are appended to an immutable audit log: login success/failure, session revoke, token create/revoke/use-denied, playtest link create/revoke, membership and role change, invite lifecycle, project/workspace create/delete, snapshot publish, export, import, data deletion. Each entry: actor, workspace, subject, action, result, IP, user agent, timestamp, request ID. An event that belongs to no workspace, such as a login, a session revocation, an account's deletion, or a maintenance run across workspaces (§5.4), is recorded without a workspace, and row-level security lets the application add such an entry only from a transaction that has no workspace.
- **Acceptance criteria:**
  - AC1 — The audit table rejects `UPDATE` and `DELETE` from the application role (enforced by grants); only the retention job may delete.
  - AC2 — Every event type listed is produced by at least one integration test.
  - AC3 — Audit writes occur in the same transaction as the audited change where that change is transactional.

#### FR-TEN-08 — Audit log UI and export
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-TEN-07
- **Requirement:** Admins browse, filter (actor, action, date range, project), and export the audit log as CSV/JSON-Lines.

  A workspace's owners and admins (§5.6, "View audit log") list its audit log with `GET /api/v1/workspaces/{workspace_id}/audit-log` (plan note N138), session-only (FR-AUTH-04): its entries newest first, by when each was made and then by its ID, a page at a time (FR-API-04), each with its action, its result, its actor by ID and by the display name that their account has now, the API token that they acted with, its subject, its project, its IP address, its user agent, its request ID, and its metadata, which name people by ID alone (§9.6); the actor's name, the IP address, and the user agent are personal data, which the page says. `actor`, an account; `action`, one of the actions of a workspace's log; `project`, a project of the workspace; and `from` and `to`, instants with their offset from UTC, `from` inclusive and `to` exclusive, narrow it, each left out keeping every entry. An entry is of a project whose subject it is, or whose metadata's `project_id` names it, as a grant on it, the creation or the revocation of a token narrowed to it, or a release of it do, which the entry keeps as its `project_id` (§5.3); a refused use of such a token names no project, and is of none. `GET /api/v1/workspaces/{workspace_id}/audit-log/export` exports what the same filters keep, in the list's order, as CSV, in UTF-8 with a byte order mark, each cell that a spreadsheet would read as a formula guarded as the text export guards one (FR-TEXT-05 AC4), or as JSON Lines, the list's items unaltered: the server reads and writes a page of 1,000 entries at a time, checks the session, the user's account and role, and the plan's `audit_export` again before each page, and ends an answer that it cannot finish by aborting it, so that a file cut short is never taken for a whole one. The export needs the `audit_export` feature of the workspace's plan (FR-ENT-01), which every workspace of a self-hosted instance has, and is refused otherwise with 403 `feature_unavailable`, whose details name the feature and, in hosted mode, link to the plans; the list needs none. The events that belong to no workspace, as a sign-in, are in no workspace's log. The web app shows the log, its filters, and its export on the workspace's *Audit log* page, which only its owners and admins see.
- **Acceptance criteria:** AC1 — Filtering by actor and date range is correct and paginated. AC2 — Export streams without loading the whole range into memory.

#### FR-TEN-09 — Activity feed
- **Priority:** Should · **Phase:** Collab · **Depends on:** FR-TEN-07, FR-RT-01
- **Requirement:** A per-project, human-readable feed derived from the operation log: who changed what, grouped into sessions of related edits, with links to the affected entities.
- **Acceptance criteria:** AC1 — Consecutive edits by the same actor to the same entity within 5 minutes collapse into one feed item. AC2 — Feed items link to entities that still exist, and degrade gracefully when they do not.

---

### 4.4 Projects and boards (FR-PROJ)

#### FR-PROJ-01 — Project lifecycle
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-01
- **Requirement:** Create, rename, describe, archive, unarchive, duplicate, and soft-delete projects. Duplicating copies all content with new IDs and a recorded `duplicated_from`. Archived projects are read-only and excluded from limits-counting lists.

  A project's content is its draft and its assets, which a copy holds as a content-only authoring export of the draft with its assets holds them (FR-DATA-01): its folders, boards, variables, component types and components, quests (FR-QUEST-01), nodes, connections, and muted findings, outside the trash, and its assets. A copy does not hold the project's comments, play states, canvas annotations, or releases, which are the collaboration and the history of the project that they were made on. Duplicating is one request, `POST /api/v1/projects/{id}/duplicate`, which reads the project and creates the copy in its workspace, so that it needs both (§5.6), and counts against the workspace's `projects` limit as creating a project does. The copy is an import of that archive with `remap` (§5.2), made whole or not at all while the request runs; its name is the request's, and its slug is derived from it, as a new project's is, and its `duplicated_from` names the project until that project is purged, to whoever may read the copy, even to one who may not read that project, whose ID it then tells them. An archived project may be duplicated, and its copy is not archived. A project whose copy the import refuses, as one of more assets than an import takes, is refused with 409 `duplicate_refused`, which says what the import refused.
- **Acceptance criteria:**
  - AC1 — Duplicating a 1,000-entity project completes in <10 s and produces a project whose exported JSON differs from the source only in IDs, names, and timestamps.
  - AC2 — Writing to an archived project returns 409 `project_archived`.
  - AC3 — Soft-deleted projects are restorable for 30 days, or as long as the workspace's retention of its trash says (FR-GDPR-03), and then hard-deleted by a job.

#### FR-PROJ-02 — Boards
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PROJ-01
- **Requirement:** Boards are named canvases inside a project, organised in a folder tree with drag-and-drop reordering. Each board has a slug (unique within the project, auto-derived, editable), description, colour, and an optional entry node marker. A slug is unique among the project's boards, those in its trash included, so that restoring a board never changes it. A colour is none, or a name of a fixed palette. A folder holds boards, or, in a tree of its own kind, variables, components, or quests, and is deleted only once it holds nothing that is not deleted. Deleting a board whose nodes jumpers on the project's other boards target, of those nodes and jumpers that are not in the trash, is refused with the list of those jumpers unless the deletion is confirmed, and a read lists them before it; once it is confirmed, the jumpers keep their targets, dangling (AC2). A board's entry node is a node of the board, in the trash or not.
- **Acceptance criteria:**
  - AC1 — Slug collisions are resolved deterministically and stably (`name`, `name-2`, …) and the slug never changes implicitly after creation.
  - AC4 — Slugs are file-name safe on every platform, because they become file names in the game project (§6.3). They match `[a-z0-9]+(-[a-z0-9]+)*` and are at most 64 characters. Windows reserved device names (`con`, `prn`, `aux`, `nul`, `com0`–`com9`, `lpt0`–`lpt9`, as Microsoft's file-naming rules list them) are rejected when typed, and auto-derivation turns them into `con-board` and so on. The API rejects any other slug with `slug_invalid`.
  - AC2 — Deleting a board that is targeted by jumpers warns with the list of referencing nodes and requires confirmation; references become dangling and are reported by validation, never silently dropped.
  - AC3 — A project supports at least 100 boards with folder nesting depth ≥5 (the documented supported scale, §9.1).

#### FR-PROJ-03 — Project search
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PROJ-02, FR-EDIT-02
- **Requirement:** Full-text search across node titles and text, connection labels, variable keys and descriptions, component names and attributes, quests and their tasks (FR-QUEST-01), and comments, scoped to the current project, with type filters and jump-to-result. Implemented with PostgreSQL full-text search; results respect permissions.

  The search reads a document of each node, connection, variable, component, quest, and comment (FR-COMMENT-01): its title, a node's title, a variable's key, or a component's or a quest's name, which a connection and a comment have none of, and its body, a node's text, a connection's label, a variable's description, a component's key, description, and values of the types `string`, `text`, and `enum` (FR-COMP-01), a quest's key and description and the names and keys of its tasks outside the trash, or a comment's text, as far as the body's first 100,000 characters. A text is searched as its author wrote it: what its value references show and what its mentions name are not its words, which the usage lists find (FR-DEP-01, FR-COMP-04), so that a rename changes no text's words. Words are compared without regard to case or diacritics, through PostgreSQL's `unaccent` dictionary and a configuration that keeps every word whole, since PostgreSQL has no stemmer for many languages, Czech among them, and each word of a query must start a word of a document, so that `ela tru` finds "Elara trusts" and `elar` finds both "Elara" and "Elary"; a query without a word finds nothing. The documents are written in the transaction of the command that changes what they hold (§10.4), and a maintenance job (FR-JOBS-01) writes those that an entity lacks: of content that is there before the index, or of every entity once a version of the server changes what a document holds. The search leaves out the trash (FR-PROJ-06 AC2), and so the comments that are deleted and those of a thread whose target is in the trash, or there with what is, as a node with its board (FR-COMMENT-01 AC2). `GET /api/v1/projects/{id}/search?q=…` lists the results, cursor-paged (FR-API-04), in the order of how well they match, a match in a title above one in a body, then of their kinds and IDs, filtered by kind with `type` (`node`, `connection`, `variable`, `component`, `quest`, or `comment`), each with its kind, its board and its node, by which a client opens it, a connection's node being the node that it leaves, and a comment's board and node those of its thread's target, which the result names too, by its kind and its ID (`target_type`, `target_id`), and its title and a snippet of its body's first 10,000 characters, each in parts with the words that the query matched marked (AC2). A user who may not read the project, as a `guest` without a grant on it, is answered as for a project that does not exist, with no result (AC3).
- **Acceptance criteria:**
  - AC1 — Searching a 5,000-node project returns the first page in <300 ms server-side (p95).
  - AC2 — Results include the entity type, board, and a highlighted snippet.
  - AC3 — A `guest` without access to a project receives no results from it.
  - AC4 — Diacritics-insensitive matching works for Czech text (`unaccent`).

#### FR-PROJ-04 — Last-opened state
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PROJ-02
- **Requirement:** Per user and device, the application remembers the last opened project, board, viewport (pan/zoom), and selection, restoring them on return.
- **Acceptance criteria:** AC1 — Reopening the app restores board and viewport within 1 board-frame of the stored position. AC2 — State is stored per device, not globally, and never blocks startup when stale.

#### FR-PROJ-05 — Sample project
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PROJ-01, FR-DATA-01
- **Requirement:** A bundled sample project (*The Lighthouse Keeper*: 3 boards, ~40 nodes, 6 variables, 4 components, cross-board gating, one quest) importable in one click, used by docs, the demo, and end-to-end tests.

  The archive is the sample's one source: a content-only export of its draft without assets, in `server/internal/sample`, which the server embeds, with a README of what it holds and how to change it, by importing it, changing it in the app, and exporting it again. `POST /api/v1/workspaces/{id}/sample-project` imports it as a new project of the workspace with `remap` (§5.2), each time, under "Import a project" (§5.6); the workspace's page offers it beside creating and importing a project, and so does its empty list of projects, which is what a first sign-in shows (J1). Its one finding is the warning `var_written_never_read` of a variable that its description says is there on purpose (AC1).
- **Acceptance criteria:** AC1 — Importing produces zero validation errors and ≥1 deliberate warning used to demonstrate the validation panel. AC2 — The sample is stored as an export archive in the repository and round-trips through import/export byte-identically after normalisation.

#### FR-PROJ-06 — Trash and restore
- **Priority:** Should · **Phase:** MVP · **Depends on:** FR-PROJ-01
- **Requirement:** Deleted boards, nodes, variables, components, and quests (FR-QUEST-01) go to a project trash for 30 days, or as long as the workspace's retention of its trash says (FR-GDPR-03), with restore-in-place (including reconnecting references where targets still exist). A deleted folder goes to the trash too, so that what is there still names it, but is not listed: restoring what it held restores it, and it is purged once its time there has passed and it holds nothing. A board's variables (FR-VAR-02) are in the trash with their board while it is there, unlisted, come back with it, into their folders, which come back with them, and are purged with it; nothing changes them meanwhile, not even a deletion, so one of them deleted on its own, which was deleted before its board, is listed, and is restored only once its board is. A board's nodes (FR-EDIT-02) are in the trash with it alike: unlisted, nothing changes them meanwhile but the purge of their speakers (FR-EDIT-06), they come back with it, and they are purged with it, while one deleted on its own before its board is listed, and restored only once its board is. A deleted component type and a deleted attribute definition (FR-COMP-01) go to the trash too, unlisted, as a folder does: a type's definitions are in the trash with it, restoring a component restores its type, and a type is purged once its time there has passed and it holds no component, in the trash or not. A deleted task of a quest goes to the trash too, unlisted, as an attribute definition does, and comes back with the undo of its deletion: a quest's tasks are in the trash with it, without being deleted themselves, so that restoring the quest brings back those that its deletion took, and no task that was deleted before it, and they are purged with it. A node's connections (FR-EDIT-03) are in the trash with it alike, and with its board, unlisted, and nothing changes them meanwhile: one comes back once neither of its nodes is in the trash, so that restoring a node, or its board with the nodes that are in the trash with it, reconnects each of their connections whose node at the other end is not, the batch's answer lists the others, each once, with the node that it waits for (AC1, FR-API-03), and the purge of either node deletes it. A connection deleted on its own goes to the trash too, unlisted, as a folder does, and comes back with the undo of its deletion. So does a deleted saved play state (FR-PLAY-05), which the undo of its deletion alone restores, and which is purged once its time there has passed, and so does a deleted canvas annotation (FR-EDIT-12), which is in the trash with its board too, unlisted, and so does a deleted comment (FR-COMMENT-01), but for a thread's first comment, which is purged only once none of its replies is outside the trash or has been in it for less, and deletes them with it; a thread of comments is in the trash with its target, unlisted, and with what the target is there with, as a node with its board, and comes back with it as it was.
- **Acceptance criteria:** AC1 — Restoring a node restores its connections when both endpoints exist, and reports which could not be restored. AC2 — Trash is excluded from search, exports, and snapshots.

---

### 4.5 Canvas and graph editing (FR-EDIT)

#### FR-EDIT-01 — Canvas navigation
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PROJ-02
- **Requirement:** Pan and zoom via mouse drag/wheel, trackpad gestures, touch drag and pinch, keyboard, and a minimap. Zoom range 10%–400% with level-of-detail rendering. "Fit to content" and "zoom to selection" commands. Viewport state is persisted (FR-PROJ-04).
- **Acceptance criteria:**
  - AC1 — Pinch-zoom keeps the point between the fingers stationary within 2 px.
  - AC2 — No navigation action requires a mouse hover or a right-click-only affordance.
  - AC3 — Performance targets in §9.1 are met on the reference tablet with the 2,000-node fixture.
  - AC4 — Below 40% zoom, nodes render as simplified blocks without text layout.

#### FR-EDIT-02 — Elements (nodes)
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-01
- **Requirement:** Create, select (single, additive, rubber-band), move, resize, delete, and duplicate elements. Multi-select supports move, align, distribute, colour, tag, and delete. Positions snap to an 8 px grid by default, toggleable. A node is an element, a branch, or a jumper, as its type, which is fixed once it is created, says. Every node has a title of at most 200 characters, which may be empty, a colour and tags (FR-EDIT-06), a position on its board's canvas, each of its x and y a number from −1,000,000,000 to 1,000,000,000, read as the decimal that it is written as and kept to 2 decimal places, rounded half away from zero (AC4), and a size, a width and a height each from 1 to 100,000 and kept alike, or none, for which the canvas lays the node out by itself. An element and a branch have an on-enter and an on-exit script (§5.8.5, FR-EXPR-03), and a jumper none. Creating a node, changing the fields of one that the change names, its scripts among them, moving a selection of nodes, duplicating a node onto its board, with its scripts, but neither a branch's outputs (FR-EDIT-04) nor its connections, which are entities of their own, deleting one to the trash (FR-PROJ-06), and restoring one are each one command, and so are deleting a selection of nodes to the trash and restoring one, as the undo of a paste does (FR-EDIT-07). A node's connections (FR-EDIT-03) are in the trash with it, so that deleting it deletes them in its command, and restoring it brings them back where their other nodes are not in the trash (AC3).

  What the user typed in a form of the canvas's inspector, of a node, a connection, or an annotation, and has not saved stays in the tab when the form goes, whatever takes it away: another selection, the inspector closing, another page, another session's deletion of the item, or the loss of the right to change the board. Nothing of it is saved until the user saves it. The canvas says, in a line over it, which item has unsaved changes, of this board or of another of the project's, with a button that goes back to it, whose form then holds what was typed, and one that discards it. Of an item that can be saved no more, the line shows the texts that were typed, to be copied. A save that is under way as the form goes ends as it would have, and what a refusal of it leaves unsaved is kept alike. It goes as the tab is reloaded or closed, and as the page is signed in to another account, or signed out, as what a comment's form holds does (FR-COMMENT-01).
- **Acceptance criteria:**
  - AC1 — Creating a node emits exactly one command and one operation-log entry.
  - AC2 — Moving 100 selected nodes emits one batched command, not 100.
  - AC3 — Deleting a node deletes its connections in the same transaction and both are restored together by undo.
  - AC4 — Node positions are persisted as numbers with 2-decimal precision; identical visual states serialise identically.

#### FR-EDIT-03 — Connections and choices
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-02
- **Requirement:** Connections are created by dragging from a node's output port to another node, can be reconnected at either end, deleted, and reordered. A connection carries an optional rich-text label (the player-facing choice), an optional condition expression, and optional on-traverse assignments. Multiple connections from one node form an ordered choice list. Self-connections and duplicate parallel connections are allowed but flagged by validation (`connection_self`, `connection_parallel`, FR-DEP-03). A connection is of a board, the board of both of its nodes: it leaves an element of the board by its port `out`, or a branch of the board by one of the branch's outputs (FR-EDIT-04), and enters a node of the board of any type, the node that it leaves among them. A jumper has no connections out (§5.8.5). The connections that leave a port are ordered by a key, as a folder's children are (FR-PROJ-02), so that reordering one changes its key alone (AC2). A label is a rich-text document (FR-TEXT-01), an empty paragraph for none. A condition and an on-traverse script are expressions (FR-EXPR-03), each optional. Creating a connection, changing its label, its condition, or its on-traverse script, reconnecting either of its ends, or the port that it leaves, to a node of its board, reordering it, deleting it to the trash (FR-PROJ-06), and restoring it are each one command. A connection of an output in the trash is in the trash with it, and comes back with it.
- **Acceptance criteria:**
  - AC1 — The order of choices in play mode and in exported JSON matches the author-defined order exactly.
  - AC2 — Reordering choices emits one command and changes only the `order` field.
  - AC3 — Dropping a connection on empty canvas offers "create node here and connect"; cancelling leaves no partial entity.
  - AC4 — A connection whose condition fails to parse is saved but marked invalid and blocks publishing (FR-DEP-04).

#### FR-EDIT-04 — Branch nodes
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-03, FR-EXPR-02
- **Requirement:** A branch node has an ordered list of outputs: one `if`, zero or more `elseif`, and at most one `else`, each with its own output port. Evaluation picks the first output whose condition is true, else the `else` branch, else the flow ends with a reported dead end. Outputs can be added, removed, and reordered. A branch's conditional outputs, each with its condition (FR-EXPR-03), are ordered by a key, as a folder's children are (FR-PROJ-02), and each has the kind of its place: the first of them that is not in the trash is the branch's `if`, and the others its `elseif`s, so that reordering them never leaves a branch whose first output is no `if`. The `else`, which has no condition, comes after them, and a branch has one only while it has a conditional output. A new branch has no outputs, which the validation reports (`branch_no_outputs`, FR-DEP-03). Creating an output, changing its condition, reordering it, deleting it to the trash (FR-PROJ-06), with the connections that leave it, which come back with it, and restoring it are each one command; the deletion of an output that connections leave is refused with 409 `branch_output_connected`, which lists them, unless the command confirms it (AC3).
- **Acceptance criteria:**
  - AC1 — A branch without an `else` and with all conditions false raises runtime event `dead_end` in both play mode and the Godot runtime.
  - AC2 — Reordering outputs changes evaluation order and is reflected in exported JSON.
  - AC3 — Removing an output with an attached connection requires confirmation and deletes the connection in the same command.

#### FR-EDIT-05 — Jumpers (cross-board references)
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-02, FR-PROJ-02
- **Requirement:** A jumper node targets a node on another board (or the same board). The canvas shows the target board and node title and offers one-click navigation. Incoming jumpers are listed on the target node ("referenced by"). A jumper's target is a node of the project and that node's board, or none. A command sets a target that is a node of the project, in its trash or not, or keeps the one that the jumper has, which may no longer exist. A target that is deleted, or purged, stays as it was, dangling, and the validation reports it (AC1, FR-DEP-03), as it reports a jumper without one. "Referenced by" lists the jumpers that are not in the trash.
- **Acceptance criteria:**
  - AC1 — A jumper whose target was deleted renders as broken, is reported by validation as an error, and blocks publishing.
  - AC2 — "Referenced by" lists every jumper targeting the node, across all boards, within 200 ms for a 5,000-node project.
  - AC3 — Following a jumper in play mode continues the flow on the target board without resetting state.

#### FR-EDIT-06 — Node metadata
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-02, FR-COMP-02
- **Requirement:** Each element has a title, an optional speaker (component reference), colour from a fixed accessible palette, free-form tags, and an optional cover image (uploaded asset). Tags are project-scoped with autocomplete and can filter the board view. Only an element has a kind, a text, a speaker, a cover, and `is_ending`; every node has a title, a colour, and tags. A speaker is a component of the project of any type, in its trash or not, until the purge deletes the component, which leaves the element without one and changes its revision (§5.7), and a cover an asset of the project. The palette is the boards' (FR-PROJ-02). A node has at most 32 tags, each of 1 to 50 characters, kept as they are written and compared without regard to case, so that Quest and quest are one tag, which a node holds once; the autocomplete suggests the project's tags that start as a typed tag does, each in the spelling that most of its nodes use, the most used first.
- **Acceptance criteria:** AC1 — Filtering by tag dims non-matching nodes without changing the graph. AC2 — Deleting a component used as a speaker is blocked with the list of using nodes (FR-COMP-04). AC3 — Cover images are stored via the asset abstraction (FR-ASSET-01) and included in exports when assets are included.

#### FR-EDIT-07 — Clipboard operations
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-02, FR-EDIT-03
- **Requirement:** Copy, cut, paste, and duplicate selections of nodes and their internal connections, including across boards and across projects in the same workspace. Pasted entities get new IDs; references to entities outside the selection (variables, components, jumper targets) are preserved when they resolve in the destination, and reported when they do not.

  A clipboard is a selection of the nodes of one board, at most 1,000, as copied: the nodes, each with every field of it but its board, a branch with its outputs in their order, the connections that leave one of them and enter one of them, in the order of their ports and of each port's choices, and a declaration of each variable, component, and attribute definition, not in the trash, that their texts name by value references and mentions, that their expressions' names name at the board, and that the elements' speakers are, as it was where it was copied: its ID, its key, and its scope, by which a paste resolves it, and what creating one in its place takes. It names its format, `storycreep.clipboard`, and its version, 1, which a change of what it holds increments, with a JSON Schema of its own in `/schema/clipboard` (AC3); a server reads the versions up to the one that it writes, and answers a newer one with 422. `POST /api/v1/projects/{id}/clipboard/copy` answers with the clipboard of nodes, and refuses nodes whose clipboard would pass the bounds that its schema says, or 4 MiB of JSON with the new IDs that a paste of it gives, so that a paste of it fits in a request's body, with a mebibyte for the rest of its batch, and `POST /api/v1/projects/{id}/clipboard/resolve` with what of a clipboard a paste onto a board would resolve to nothing (AC1), once for what a client creates in its place: each variable, as it is declared, once for its key and scope, each component, as it is declared, with the project's component type that one created in its place may be of, its own type, and else the one of its type's key, and each attribute definition, as it is declared, with its name and its default, which creating one takes, that the project's component type that a paste resolves its component by lacks, the type of the component that it resolves to, or the one that the report gives one that resolves to none, with that type, once for the type and its key, the speakers that it does not declare, as one in the trash where it was copied, that the project lacks, the nodes outside the clipboard that its jumpers target or its expressions name that the project lacks, and the cover images that are not the project's; each is a POST, as what it reads does not fit in a URL, and reads project content. One command, `clipboard.paste`, pastes a clipboard onto a board of the project, its nodes' positions moved by an offset, so that they keep their places relative to each other (AC2), with a new ID for each node, output, and connection, which the client makes; deleting the nodes that it created to the trash, with their outputs and connections, as one command, undoes it. A paste resolves a variable to the same variable, where the board reaches it, a global one or one of the board, and else to the one of its key and scope, a global one or one of the board, so that a board's variable never resolves to a global one; a component to the same component, and else to the one of its key; and an attribute definition, for each component that declares it apart, since the components of a type share its definitions, to the same one, of the type of the component that its component resolves to, and else to the one of its key of that type; none of them to what is in the trash. A text names what a reference resolves to, and keeps one that resolves to nothing as it is, which the validation reports (FR-TEXT-02 AC2); an expression's name is written as the shortest name that names what it resolves to at the board, as a rename writes one (FR-VAR-03), with the white space and the comments between its parts, and a variable's qualifier that a comment follows written as the one of the scope of the variable that it resolves to, an attribute's with the key of the definition that it resolves to, and one that resolves to nothing explicitly, as `global.<key>`, `board.<key>`, or `cmp.<component>.<attribute>`, so that it names nothing of another scope or kind meanwhile, but for `<key>.<attribute>` whose key names a variable, which has no attribute (§5.8.3), which is written with the key of the variable that it resolves to, so that it names no component of its key, and stays as it is where that resolves to nothing, as no name names a variable's attribute explicitly; a jumper's target and a node reference that name a node of the clipboard name its copy; a source that does not parse, which names nothing, is pasted as it is, as a rename leaves one; a speaker that resolves to nothing, or that the clipboard does not declare, is kept where the project has it, in its trash or not, as a text's reference is; and a speaker, a jumper's target, and a cover that the project lacks are left out. A paste is refused at a source that the names that it writes would make longer than a source may be. A client creates what the report lists in the batch of the paste, before it (AC1), or in batches before it where it does not fit in the paste's, so that the paste resolves to it.
- **Acceptance criteria:**
  - AC1 — Pasting into another project reports unresolved variables/components and offers to create them.
  - AC2 — Pasting preserves relative positions and connection order.
  - AC3 — The clipboard payload is a documented JSON structure, versioned alongside the project schema.

#### FR-EDIT-08 — Undo/redo
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-02, FR-API-03
- **Requirement:** Undo/redo over the command history, per user and per project, at least 200 steps deep, surviving page reload within a session. Undo of a command whose target was since changed by another user is attempted as an inverse command and refused with an explanation if it would overwrite newer work. A batch's answer holds its undo (FR-API-03): the batch's inverse as the operation log keeps it, from its last command's to its first's, each command with the revisions that it expects, those that the batch left of the entities of the kinds that it touches that its command changed, so that an entity that several of the batch's commands changed is expected by the command that undoes each of them, and one that a command whose undo is several commands changed, as the folders that a restore brought back, which its undo deletes one by one, by each of them that touches its kind, and a part of the undo sent as a batch of its own, wherever the undo is split, expects every entity that it writes back. A command of the batch that changed nothing, as a rename of a board to the name that it has, has nothing to undo, and no command in the undo, which would expect no revision, and so write back what the command found over what another user changed since. The client undoes the batch by sending the undo back as a batch of its own, each command with a new `command_id`; it applies only if none of those entities has changed since, and is otherwise refused whole with `revision_conflict`, which names the entities with their current state. The answer to that batch holds its own undo, which redoes the batch. An undo may still change what the batch did not change, whose revisions it does not expect, as its commands would at any time: the undo of a creation, a deletion, takes to the trash with what it deletes what has been put in it since, as the nodes that another user added to a board that the batch created; the undo of a deletion, a restore, brings back the folders that what it restores is in, and a component's type, which may have gone to the trash since; and the undo of a change of an enum's options or of an attribute definition's type gives the default to a value that a component was given since, of an option or a type that the undo takes away, as those commands do to any value that they cannot keep. The redo sets each of them back. An entity that the client's own undo brings back is at a new revision, so the client moves what the other entries of its undo and redo stacks expect of the entity, from the revision that it had before the undone batch to the new one: the revision that the client's store holds once it has every operation of the project before the batch's `seq`, so that another user's change that came between, which the store had not yet heard of when the batch's answer came, is not taken for the batch's. An undo that is refused for its own undo, which would not fit in a request (FR-API-03), with `validation_failed` whose `details.reason` is `undo_too_large`, is sent in smaller batches, split wherever the client chooses, in its order, each once the one before it has applied, with what it expects of an entity that those before it brought back moved from the revision that the batch left, which the undo expects, to the one that the answer of the last of them that changed the entity gives, and not from the revision that the entity had before the batch, which the undo does not expect, as the stacks move: each is refused, applying nothing, if what it writes back has changed since, though those before it stay applied. A comment's commands, each of which has its undo as any command does, are no steps of the client's undo and redo (FR-COMMENT-01).
- **Acceptance criteria:**
  - AC1 — Every command type has a defined inverse or is explicitly marked non-undoable (publishing, import, deletion past grace).
  - AC2 — A property-based test asserts: apply N random commands, undo N, and the project state equals the original (entity-level deep equality ignoring revisions, timestamps, and authors; an entity that the commands created, which its undo sends to the trash as a deletion does, may stay there).
  - AC3 — Undo after reload restores at least the last 50 steps.
  - AC4 — An undo that would conflict returns a clear message and performs no partial change.

#### FR-EDIT-09 — Touch interaction model
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-01
- **Requirement:** All editing is reachable by touch: long-press (400 ms) opens the context menu for the element under the finger; drag handles are ≥44 px; connection creation uses an explicit port handle that enlarges on touch devices; no interaction depends on hover, right-click, or precise pointer positioning. The on-screen keyboard must never cover the field being edited. The static check of AC2 reads the web app's built CSS, and fails the build on a rule that applies on hover, whose selector mentions `:hover` anywhere, within `:is()`, `:where()`, `:not()`, or `:has()` too, or that is nested in such a rule, or in a `@scope` whose bounds mention it, and sets anything but a colour, a text's decoration, a shadow, or the cursor, which change how a control looks but never whether it is shown, where it is, or how large: a closed list of properties, a custom property not among them (plan note N60).
- **Acceptance criteria:**
  - AC1 — An automated touch-emulation suite (Playwright, tablet viewport, touch enabled) performs: create node, edit text, create connection, set condition, delete node, undo — with no mouse events.
  - AC2 — A static check asserts no CSS `:hover` rule is the sole trigger for an interactive affordance.
  - AC3 — With the on-screen keyboard open (viewport height reduced to 45%), the focused editor remains fully visible.

#### FR-EDIT-10 — Keyboard shortcuts and command palette
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-02, FR-PROJ-03
- **Requirement:** A command palette (`Ctrl/Cmd+K`) exposing every editor action by name, plus documented shortcuts for navigation, creation, connection, play mode, search, and undo/redo. Shortcuts are listed in a help overlay and are remappable in v1.

  The keys of the catalog are each command's defaults. An account may give any command, those of the palette alone among them, keys of its own in place of its defaults, at most 4, or none, which its settings keep, so that they follow the user to every device: `GET /api/v1/auth/account` reads them as `shortcuts`, of each command that the account changed, by its ID, and `PATCH /api/v1/auth/account` replaces those of the commands that it names, and gives those of `reset_shortcuts` their defaults again, leaving the others as they are. The server keeps their shape alone; the web app takes a command's keys of the account only where each of them keeps the rules by which the settings refuse a key, and else gives the command its defaults, saying why in the settings, from which a change of the command's keys there then starts: a key of the page's, which acts wherever the focus is, most also in a field that the user types in, is held with Ctrl or Cmd; a character other than a letter or a digit, which one keyboard types with Shift and another without, is a key of the canvas's alone, without Ctrl or Cmd; no key is a combination that a browser or a system of AC2 keeps, nor, of a key of the page's that acts in a field that the user types in, one that the app's editor of a text takes first there, as Ctrl+Shift+8 of its bulleted list, but one of the command's own defaults; and no two commands share a key, wherever either acts: where two would, the web app takes none of the account's keys, and every command has its defaults until no two do, which the settings say, naming them, while they show the account's keys, from which a change then starts. The settings refuse a key that another command has, naming that command, rather than take it from it: a key that runs another command as it is pressed, on the keyboard that it is pressed on, too, and a command's defaults given back where another command has one of them. The palette, the help overlay, and what assistive technology is told of a control's keys show the account's keys where the web app takes them, while the canvas's help, which describes the defaults, says that the account changed some where the page takes keys of the account's.
- **Acceptance criteria:** AC1 — Every palette entry is a command with an ID used by both the palette and the shortcut table. AC2 — No shortcut conflicts with browser-reserved combinations on Windows, macOS, or ChromeOS.

#### FR-EDIT-11 — Large-board rendering
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-01
- **Requirement:** The renderer culls off-screen content, batches draw calls, and uses level-of-detail for text and connections so performance is bounded by visible content, not total content.
- **Acceptance criteria:**
  - AC1 — Frame time on the reference tablet is within 20% for a 200-node board and a 2,000-node board at the same zoom and viewport.
  - AC2 — Memory does not grow unbounded while panning a 5,000-node fixture for 5 minutes (<10% growth after warm-up).

#### FR-EDIT-12 — Group frames and sticky notes
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-EDIT-02
- **Requirement:** Non-narrative annotation objects: labelled frames that move their contents, and free-floating notes. They are excluded from published snapshots. An annotation is of a board, and is a `note` or a `frame`, both fixed once it is created. A note's text is a rich-text document (FR-TEXT-01) of formatting and links alone, of at most 10,000 characters, and a frame's label is one of one paragraph of plain text, of at most 200; either may be empty, and neither holds a value reference or a mention, so that an annotation is never a usage of a variable or a component (FR-DEP-01), and is no part of the search, the validation, or the writing statistics. Its position and its size, which it always has, are within a node's bounds and kept as a node's are (FR-EDIT-02 AC4). Creating one, changing its text or its size, deleting it to the trash, unlisted (FR-PROJ-06), and restoring it are each one command, under "Edit nodes, connections, text, expressions" (§5.6), and so is a move, which names the annotations and the nodes that it moves. `GET /api/v1/projects/{id}/boards/{id}/annotations` lists a board's, and `GET /api/v1/projects/{id}/annotations/{id}` reads one.

  A frame holds the nodes and the other annotations that lie whole inside it, as the canvas shows the board, which the server does not store: a node without a size of its own has only the canvas's layout to tell how large it is. The client names them in the move, so that an API client that moves a frame alone moves nothing with it. Deleting a frame leaves what it holds. The canvas draws the annotations behind the nodes and the connections, the frames under the notes, and takes a frame by its label's strip and its edges, so that inside it a drag pans, or selects, as on the board beside it. One annotation is selected at a time, in place of nodes, as a connection is; a new frame goes around the nodes selected, if any are. The inspector changes an annotation's text, place, and size without a drag (WCAG 2.5.7), and the canvas's accessibility tree lists it among the nodes (NFR-A11Y-03), a frame with how many nodes it holds. The clipboard (FR-EDIT-07) holds no annotation.
- **Acceptance criteria:** AC1 — Frames and notes never appear in exported game JSON. AC2 — Moving a frame moves contained nodes as one command. AC3 — Frames and notes are written to the `annotations` section of the authoring export and restored by import (FR-DATA-01 AC1, AC5).

#### FR-EDIT-13 — Auto-layout
- **Priority:** Could · **Phase:** v1 · **Depends on:** FR-EDIT-02
- **Requirement:** "Tidy selection" / "tidy board" applies a layered graph layout, preserving author intent where possible, as a single undoable command. The canvas computes it, of what the project's document holds of the board, as it does an alignment, and sends where everything goes as one move (FR-EDIT-02, FR-EDIT-12), so that the API has no command of its own for it.

  The layout goes from the left to the right, as the canvas draws a connection: a node stands in the column after the last of the nodes that connections lead to it from. Of a loop, the connections that lead back do not count, and it starts at the board's entry node where that is in it, or else at a node that a connection from outside the loop enters, or else at any of its nodes, of several the leftmost. The parts that no connection joins go one under another, and under them the nodes without a connection, in rows.

  Of the author's intent, it keeps the top left corner of what it tidies, to the nearest line of the grid of 8 units, which it lays everything out on whether the canvas snaps or not; which of a column's nodes is above which, unless other orders of the columns cross fewer connections in all, between each column and the next; and which of the parts that no connection joins is above which. Of a whole board, a group frame moves as one with what it holds (FR-EDIT-12), which stays as it is inside it, and is laid out by the connections of the nodes in it; two frames that hold a node or an annotation both move as one; and a note that no frame holds goes with the nearest node or frame, where that is within 40 units of it. Of a selection, only the nodes selected move, two or more, by the connections between them, as by a drag of the selection, which may put them over what is not selected, and out of a frame. Tidying again what is tidy already, with nothing changed since, moves nothing, and sends nothing.
- **Acceptance criteria:** AC1 — Layout is deterministic for the same input. AC2 — A single undo restores all previous positions.

---

### 4.6 Text and writing surfaces (FR-TEXT)

#### FR-TEXT-01 — Rich text editing
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-02
- **Requirement:** Node bodies and connection labels are rich text supporting bold, italic, strikethrough, inline code, links, bullet and numbered lists, and line breaks. The document model is a constrained ProseMirror schema (ADR-020) stored as JSON. Pasting from Word/Google Docs is sanitised to the supported subset. The schema's nodes and marks are TipTap's. A document holds at most 100,000 characters of text, nests lists at most 5 deep, links only to `http` and `https` URLs and to `mailto` URLs that name one address, and is stored in a canonical form; `/schema/rich-text/` publishes the schema with these rules. A comment's body (FR-COMMENT-01) is a document of the same schema, whose inline node `memberMention`, a mention of a member of the project by their user ID alone (FR-COMMENT-02), only a comment's body holds: the server refuses one in any other text, a node's body, a connection's label, a component's or a quest's description, or a pasted clipboard's text, with 422 `validation_failed` at its location, beyond the schema, which every text shares, so that no text of the story names a member. A mention of a member is no word of its text, of which no segment, plain text, preview, or count derives anything.
- **Acceptance criteria:**
  - AC1 — The stored document validates against the published rich-text JSON Schema; unknown marks or nodes are rejected at the API boundary.
  - AC2 — Pasting HTML with unsupported structure yields supported marks or plain text, never raw HTML.
  - AC3 — Editing text on a touch device with the on-screen keyboard keeps the caret visible.

#### FR-TEXT-02 — Variable interpolation in text
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEXT-01, FR-VAR-01
- **Requirement:** Text may embed read-only value references as inline atoms (rendered as chips in the editor, serialised as reference nodes with entity IDs). A reference reads one value, a variable or a component's runtime attribute (FR-COMP-03), as an expression's `var` or `attr` leaf does (§5.8.8), and is evaluated as a pure expression (§5.8.5). Insertion is via `{` autocomplete. References survive variable renames because they store IDs. Optional format specifier per reference: the number of digits after the point that a number is shown with, from 0 (an integer) to 6 (e.g. integer, 2-decimal).
- **Acceptance criteria:**
  - AC1 — Renaming a variable updates its display in all text without rewriting the stored documents' references.
  - AC2 — Deleting a referenced variable is blocked (FR-VAR-04); a dangling reference, if it ever occurs, is a validation error.
  - AC3 — The runtime resolves references identically in play mode and in Godot (shared conformance suite).

#### FR-TEXT-03 — Component mentions
- **Priority:** Should · **Phase:** MVP · **Depends on:** FR-TEXT-01, FR-COMP-02
- **Requirement:** `@` inserts a component mention that renders as the component's display name and counts as a usage (FR-COMP-04). A comment's body holds no component mention, and `@` in it mentions a member of the project instead (FR-COMMENT-02).
- **Acceptance criteria:** AC1 — Mentions appear in the component's usage list. AC2 — Export resolves a mention to the component's name at publish time plus a machine-readable reference.

#### FR-TEXT-04 — Script / outline view
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-03, FR-TEXT-01
- **Requirement:** A linear, keyboard-driven view of a board rendering nodes in a stable traversal order as a screenplay-like document: speaker, text, choices as indented lines, conditions shown as readable annotations. Editing text, titles, and choice labels in this view writes through the same commands as the canvas. Structural edits (creating nodes and connections) are supported in a constrained form: "add node after", "add choice".
- **Acceptance criteria:**
  - AC1 — An edit in script view appears on the canvas without reload and produces the same command type as the canvas edit.
  - AC2 — Traversal order is deterministic: breadth-first from the board entry node, then unreachable nodes in creation order, with the rule documented in the UI.
  - AC3 — The view is fully operable with keyboard only and is the accessible alternative to the canvas (§9.3).
  - AC4 — A 500-node board renders in script view in <1 s on the reference tablet.

#### FR-TEXT-05 — Text export for review and voice-over
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEXT-04
- **Requirement:** Export all narrative text of a project or board as CSV and JSON with columns: node ID, board, node title, speaker, text type (body/choice), plain text, condition (human-readable), word count, and a stable hash of the text. Scoped to a snapshot or the draft. A word is a run of characters between white space with at least one letter or number among them, and the hash is the SHA-256 of the plain text, as `/schema/rich-text/` derives both.

  A row is an element's text (`body`) or a connection's label (`choice`), the texts that the writing statistics count (FR-TEXT-06), with the node that holds it or that it leaves, of what is not in the trash; a text without plain text has no row. The speaker is a line of dialogue's, by its component's name: a choice has none, nor has a narration, even one that keeps the speaker that it had as dialogue, as the script view shows it, nor a line whose speaker is in the trash. The condition is a choice's: the source of its connection's condition, as its author wrote it, which reads the same whoever exports it, rather than the localised rendering of FR-EXPR-01. The rows are in one order: the boards by ID, each board's nodes in the script view's order (FR-TEXT-04 AC2), but for those that its entry node does not reach, which are by ID, since a release's files hold no time of creation, and each node's text before its choices, in the order that the flow offers them. So a release exports the rows of the draft that it was published from. The draft's are read from the draft itself, so that a reference of a variable in the trash, which the statistics count by its key, is in them as it is in the statistics. Their word counts add up to the statistics whenever those say that they are complete (FR-TEXT-06): until the job has counted a text that predates the statistics, they leave it out, and the export holds it. `GET /api/v1/projects/{id}/draft/text-export` and `GET /api/v1/projects/{id}/snapshots/{sid}/text-export` take `format` (`csv`, the default, or `json`) and `board`, need `project:read` (FR-AUTH-04), a snapshot's too, and count as exports (NFR-SEC-06). The CSV's guard (AC4) holds for a spreadsheet whose list separator is a comma and for one whose list separator is a semicolon, as Excel's is in many locales, which does not read the file's quoting, and so starts a new cell at each semicolon and line break within a text. So a line of a text that starts with one of the guarded characters, as `- Hello`, has the quote in the CSV too, and the JSON is the format that gives a text back exactly.
- **Acceptance criteria:**
  - AC1 — CSV is RFC 4180 compliant, UTF-8 with BOM for Excel compatibility, and round-trips text containing commas, quotes, and newlines.
  - AC2 — The export of an unchanged project is byte-identical across runs.
  - AC3 — Word count totals match the project statistics shown in the UI.
  - AC4 — **Formula-injection guard:** in the CSV, a single quote (`'`) is written at the start of any text cell whose first character is a carriage return or a line feed, and at the start of a text cell, and after each `;`, carriage return, or line feed within one, wherever what follows, past any double quotes, starts with `=`, `+`, `-`, `@`, or a tab, so a spreadsheet shows it as text and never evaluates it, whether its list separator is a comma or a semicolon. The JSON export is not altered and stays the lossless format. The text hash is always computed over the original text. A fixture containing `=HYPERLINK("http://example.invalid","x")`, `=cmd|' /C calc'!A0`, `+1`, `-1`, and `@SUM(A1)` produces cells that all start with `'`, and `a;=1+1` and a line `- b` within a text each have the quote before the `=` and the `-`.

#### FR-TEXT-06 — Writing statistics
- **Priority:** Could · **Phase:** MVP · **Depends on:** FR-TEXT-01
- **Requirement:** Word and character counts per node, board, and project, plus counts of nodes, choices, and conditions. The texts are each element's text and each connection's label: a word is as the text export counts it (FR-TEXT-05), and a character a code point of what the author wrote, white space among them, a mention counting as its component's name and a value reference as its keys in braces, a variable's or a component's and its attribute's joined by a dot, as the plain text shows them but without the `global.` or `cmp.` that an expression writes where one key shadows another, and not the line breaks, bullets, numbers, and indentation that the plain text writes for paragraphs, list items, and line breaks, as `/schema/rich-text/` derives both. A node's counts are of its text and of the labels of the connections that leave it, a board's of its nodes, and the project's of its boards, of what is not in the trash; a choice is a connection that leaves an element that is not an ending (§5.8.5), and a condition is a connection's or a branch output's that is written, not empty. The server counts each text once, as the batch that changes it, or that renames what it names, applies (§10.4), into `text_statistic`, which a job fills for content that predates it, and a read adds the counts up, saying whether every text that it adds up is counted: `GET /api/v1/projects/{id}/statistics`, of the project and each of its boards, and `GET /api/v1/projects/{id}/nodes/{nid}/statistics`.
- **Acceptance criteria:** AC1 — Counts update within 1 s of an edit without a full project rescan.

#### FR-TEXT-07 — Narrative localisation (multi-language content)
- **Priority:** Won't (MVP) · **Phase:** Later · **Depends on:** FR-TEXT-05, FR-DATA-03
- **Requirement:** Each text field gains per-locale variants with a source locale, translation status, and export/import round-trip (XLIFF or CSV); published JSON carries all locales and the runtime selects one.
- **Acceptance criteria:** AC1 — Adding locales is a schema migration that leaves single-locale projects semantically unchanged. AC2 — The runtime falls back to the source locale per field, not per project.

---

### 4.7 Components (FR-COMP)

#### FR-COMP-01 — Component types
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PROJ-01
- **Requirement:** A project defines component types (defaults: Character, Item, Location, Faction, Custom) with an attribute template: ordered attribute definitions with key, display name, type (`bool`, `int`, `float`, `string`, `text`, `enum`), default value, enum options, and a `runtime` flag indicating whether the attribute is part of game state. A project is created with the default types, without attribute definitions, named in its default locale. A type has a key, unique among the project's types that are not in the trash, a name, and an icon, one of a few names that the web app shows a glyph for. A type has at most 100 attribute definitions that are not in the trash. A value of an attribute is typed as a variable's default is (FR-VAR-01): a `string` has at most 4,096 characters, a `text` is a plain string of several lines of at most 100,000 characters, which is never `runtime`, and an `enum` is one of its definition's options, of which it has 1 to 100, each of 1 to 100 characters; a definition added without a default has its type's zero value, an `enum`'s first option. Each component holds a value of each of its type's definitions: adding a definition gives each component of the type, those in the trash included, its default, and a change of the default leaves the values as they are, giving the new one only to the components created later. A change of an `enum`'s options gives a value that is none of them the default, unless the change gives it another. A type is deleted only once each of its components is in the trash; a deleted type, or a deleted definition, which keeps its components' values, goes to the trash (FR-PROJ-06). A definition's key is how expressions name its attribute of each component of its type (`<component>.<key>`, FR-COMP-03), so changing it is a refactor, as a variable's rename is (AC4, FR-VAR-03).
- **Acceptance criteria:**
  - AC1 — Adding an attribute to a type adds it to all components of that type with the default value, as one command.
  - AC2 — Changing an attribute's type is allowed only with an explicit conversion choice and reports values that cannot be converted before applying. The choice is `convert`, which converts each value as the expression language's `to_int`, `to_float`, and `to_string` do (§5.8.4, §5.8.9), a `bool` as 0 or 1, an `int` or a `float` that is 0 or 1 as a `bool`, and a string that is `true` or `false` as a `bool`, and gives the new default to each value that does not convert, or `reset`, which gives every value the new default; a read of the API lists, before the change applies, the components whose values would not convert, those in the trash included.
  - AC3 — Attribute keys are unique per type and valid identifiers (§5.8).
  - AC4 — Changing an attribute's key is a refactor (FR-VAR-03 semantics apply): one command rewrites every expression that names the definition's attribute of a component of its type, previewed before and undone exactly after, as a variable's rename is.

#### FR-COMP-02 — Components
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-COMP-01
- **Requirement:** Create, edit, delete, and organise components in folders. A component has a name, a project-unique identifier key (auto-derived from the name, editable), a type, an image, a description (rich text), and attribute values. A key is unique among the project's components that are not in the trash, so that a deleted component's key is free, and restoring the component is refused while another has it. A key derived from a name is the name's letters and digits in lowercase ASCII, without their accents, each run of other characters an underscore, with an underscore before a leading digit, or `component` for a name without them, and with `_2`, `_3`, and so on after it while another component has it or it is a reserved word (§5.8.1). A component's type is fixed once it is created, its image is an asset of its project, and restoring it from the trash restores its type, if it was deleted since. Components are listed without their descriptions and values, which a component's own read returns, and are filtered by type and searched by what their names or keys hold, compared without regard to case.
- **Acceptance criteria:** AC1 — Identifier keys are unique per project and validated. AC2 — Renaming the display name does not change the key; changing the key is a refactor (FR-VAR-03 semantics apply). AC3 — Components are listed, searchable, and filterable by type.

#### FR-COMP-03 — Runtime attributes
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-COMP-02, FR-EXPR-02
- **Requirement:** Attributes flagged `runtime` are readable and writable from expressions as `component_key.attribute_key`, an `enum` one read as a `string` and written only one of its options (§5.8.3), are included in published JSON with their defaults, are part of saved game state, and appear in the play-mode inspector and dependency views exactly like variables.
- **Acceptance criteria:**
  - AC1 — `elara.trust += 1` in an on-exit script changes the value in play mode and in the Godot runtime identically.
  - AC2 — Non-`runtime` attributes are rejected by the expression type checker with a clear error.
  - AC3 — Saved state records runtime attributes by component ID and attribute-definition ID (`atr_…`, §8.5), never by key, so a save survives display-name changes and changes to component or attribute keys.

#### FR-COMP-04 — Usage view
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-COMP-02, FR-DEP-01
- **Requirement:** For each component: every node using it as speaker, every text mention, and every expression or text reading or writing its attributes, with jump-to links, each a list of its own, cursor-paged as a variable's usages are (FR-DEP-01): `GET /api/v1/projects/{id}/components/{cid}/usages?use=speaker`, `mention`, `read`, or `write`, a site that reads or writes several of the component's attributes listed once for each. Deletion is blocked while usages exist, with an option to open the list: it is answered with 409 `component_in_use`, with how many usages there are, how many of each use, and the first 100 of them, as the project stands when the deletion applies, the component's own description left out, which goes to the trash with it, and forcing it, and the undo of a creation or a restoration, are as a variable's (FR-VAR-04). A forced deletion leaves the nodes whose speaker the component is with it, in the trash, as their speaker.
- **Acceptance criteria:** AC1 — Deleting a used component returns 409 with the usage count. AC2 — The usage query for a 5,000-node project completes in <300 ms (p95).

---

### 4.8 Variables (FR-VAR)

#### FR-VAR-01 — Global variables
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PROJ-01
- **Requirement:** Project-level variables with key (identifier, unique per scope), type (`bool`, `int`, `float`, `string`), default value, description, and optional folder. Created from the variables panel or inline from the expression editor. A key is unique among the project's global variables, or among a board's, that are not in the trash: a deleted variable's key is free, and restoring the variable is refused while another of its scope has the key. A default is a value of the type: an `int` within ±(2^53 − 1) (§5.8.9), however its JSON is written, and a finite `float`, read as the nearest double, each written with at most 327 characters and an exponent within ±999, more than which no `int` or `float` needs, the longest being `-5e-324` written without an exponent, as the server's database writes a number back, and a `string` of at most 4,096 characters, as a string literal is (§5.8.1), without control characters but line feeds and tabs; a variable created without one has its type's zero value. A variable's key, type, default, scope, and `reset_on_enter` can each be changed; a change of type takes a default of the new type.
- **Acceptance criteria:**
  - AC1 — Keys are validated against the identifier grammar (§5.8) and reserved words.
  - AC2 — Defaults are type-checked at creation; a string default on an int variable is rejected.
  - AC3 — The variable list for a project with 1,000 variables renders and filters in <300 ms on the reference tablet.

#### FR-VAR-02 — Board-scoped variables
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-VAR-01, FR-PROJ-02
- **Requirement:** Variables may be scoped to a board. Inside that board they are referenced by bare key; `board.key` and `global.key` disambiguate explicitly. Board-scoped variables are not readable from other boards; a reference from elsewhere is a compile error. **Board scope controls visibility, not lifetime:** a board-scoped variable persists in save state exactly like a global, so re-entering a conversation remembers what happened last time. `reset_on_enter` is an opt-in per-variable flag, defaulting to `false`, for genuine scratch state.
- **Acceptance criteria:**
  - AC1 — A bare key that exists in both scopes resolves to the board-scoped one, and the editor shows which was chosen.
  - AC2 — Referencing a board-scoped variable from another board fails the type check with a specific error code.
  - AC3 — A board-scoped variable without `reset_on_enter` retains its value across repeated entries to its board, in play mode and in the Godot runtime.
  - AC4 — `reset_on_enter` variables are reset to defaults when the flow enters the board, in both play mode and the Godot runtime.
  - AC5 — The variable editor shows the persistence behaviour in plain language next to the flag.

#### FR-VAR-03 — Safe rename and refactor
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-VAR-01, FR-EXPR-03
- **Requirement:** Renaming a variable key updates every expression's stored source text and every text reference, as a single atomic command, with a preview of affected sites. Because expressions store entity IDs in their AST, semantics never depend on the rename succeeding textually.

  Name resolution (§5.8.3) depends on scope, so a key that is free in one scope may be shadowed or shadow something in another. The rename rewrites source from the stored AST. At every site, each identifier is written in the shortest form that re-resolves to the same ID from that site: the bare key when that is unambiguous, otherwise `global.<key>`, `board.<key>`, or `cmp.<component_key>.<attribute_key>`. This applies to references to the renamed entity and also to references to *other* entities that the new key would now shadow. For example, renaming board B's variable to the key of a global rewrites board B's bare references to that global as `global.<key>`. The preview lists these qualified rewrites separately.

  The rename rewrites every expression of the project, those in its trash among them, each as it is compiled where it is (FR-EXPR-03), and of each only the names that name the renamed entity, or that the new key would take from another: every other name stays as its source writes it, and so does a name that names nothing, which the rename may make name the renamed entity, or one whose name the old key shadowed, as `<key>.<attribute>` of a component whose key a variable renamed away had. A name that the rename rewrites keeps the white space and the comments that its source writes between its parts, and so keeps a qualifier that its shortest form drops, `global.`, `board.`, or `cmp.`, where a comment follows the qualifier, so that a rename loses no comment. A rename that would make a source longer than its 16,384 characters is refused before anything is written. `GET /api/v1/projects/{id}/variables/{vid}/rename-preview?key=…` lists, before the rename, the sites that it would rewrite, each with its source as it is and as rewritten, whether that would pass the 16,384 characters, which refuses the rename, and the names that it rewrites, one list a request, cursor-paged (FR-API-04): `rewrite=renamed`, of the names of the renamed variable, or `rewrite=qualified`, of the names that it qualifies. The undo of a rename writes back each source that the rename rewrote exactly as it was, rather than rewrite it anew, so that a name that the rename shortened, as `global.rep` to `trust`, comes back as its author wrote it, and keeps as it is each expression that the rename left as it was but made name what a name of it did not, as one that named the new key before the variable had it, which then names nothing again, rather than rewrite it as one written since: each where the expression still has the source that the rename gave it, as the rename would write it now from the source as it was, while every other expression that names the variable, as one written since that names it by its new key, or one whose source has changed since, is rewritten as a rename rewrites it, so that the undo breaks nothing written since and writes over no edit, and an expression that is gone since, as one whose owner the trash has purged, is passed over. Changing a component's key (FR-COMP-02 AC2) is the same refactor, previewed alike at `GET /api/v1/projects/{id}/components/{cid}/rename-preview`, which qualifies nothing, since no other entity's name takes a component's key. Changing an attribute definition's key (FR-COMP-01 AC4) is the same refactor too, of the names of its attribute of each component of its type, previewed alike at `GET /api/v1/projects/{id}/component-types/{tid}/attributes/{aid}/rename-preview`, which qualifies nothing either, since no other entity's name takes an attribute's key. It also rewrites the names of the attributes of a component of the type in the trash whose key no other component has, in the trash or not, which name nothing until the component is restored, so that its restoration brings back what names them; a component of a key that another has too is left out, since a name of the key may name the other once it is restored.
- **Acceptance criteria:**
  - AC1 — Rename across 500 usages is one command, one operation-log entry, and fully undoable.
  - AC2 — After rename, re-parsing every expression source yields an AST identical to the stored one (ID-level equality).
  - AC3 — A rename to a key that already exists *in the same scope* is rejected before any change is written. A key used in another scope is allowed, and AC2 still holds.
  - AC4 — Fixture: global `rep` is renamed to `trust` while board B has a board-scoped `trust`. Board B's source `rep >= 3` becomes `global.trust >= 3`, references on other boards become `trust >= 3`, and board B's existing references to its own `trust` are unchanged. The reverse case also holds: renaming board B's variable to the key of an existing global rewrites board B's bare references to that global as `global.<key>`.

#### FR-VAR-04 — Guarded deletion
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-DEP-01
- **Requirement:** Deleting a variable with usages is blocked; the UI lists usages and offers "delete anyway" only to roles that can publish, which converts affected expressions to invalid and raises validation errors (never silently deletes logic). The usages are those that the variable's usage lists (FR-DEP-01) would hold of the project as it stands when the deletion applies, once the commands of its batch before it have applied, so that a batch that first changes the last of them deletes the variable; a blocked deletion is answered with 409 `variable_in_use`, with how many usages there are, how many of each access, and the first 100 of them. "Delete anyway" is the deletion's `force`, which only a role that may publish the project's snapshots may set (§5.6, as `publish_min_role` says) where it overrides usages: a forced deletion of a variable that nothing uses needs no more than a deletion. The undo of a variable's creation or restoration deletes it, forced if the creation or the restoration itself made something use it, as an expression that named its key before, and blocked otherwise, as any deletion is: a forced undo, as any forced deletion, needs a role that may publish, and overrides every usage that it finds, those that later work added among them. A forced deletion leaves each expression that used the variable naming what no longer resolves, invalid, but for one case: a board's variable named by its bare key on its board where a global variable has the key, which that name then names (§5.8.3), as it did before the board's variable had the key, so that the expression stays valid where the global's type fits it. The undo of the creation of such a variable, which took those names from the global, gives them back to the global so, and a deletion is not told from that undo, so the case is not refused; to have such a name break instead, write it `board.<key>` first, which then names nothing. An expression that does not compile uses nothing, so a deletion, forced or not, may also make one that names nothing name something, as `<key>.<attribute>` of a component whose key the variable had, which no usage list holds.
- **Acceptance criteria:** AC1 — Default deletion of a used variable returns 409 with usage details. AC2 — Forced deletion marks every affected expression invalid and produces one validation error per site, but for the bare key of a board's variable that shadowed a global variable of its key, which then names the global.

#### FR-VAR-05 — Variable organisation
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-VAR-01
- **Requirement:** Folders/namespaces for variables, bulk edit of descriptions, and sorting by usage count.

  A folder of variables, a folder of the kind `variable` (FR-PROJ-02, §5.3), is the namespace of the variables' list alone (plan note N139): a key is unique in its scope whatever its folder (FR-VAR-01), no expression names a folder, and moving a variable changes its folder and its place in it and nothing else, so that everything that names it names it still, as it did, with the same source (AC1). `GET /api/v1/projects/{id}/variables/usage-counts` lists the project's variables that are not in its trash, in the order of their IDs, a page at a time (FR-API-04), each with how many sites of the project that are not in its trash read it and how many write it, as its usage lists hold them (FR-DEP-01) and the refusal of its deletion counts them (FR-VAR-04): a script that updates it, as with `+=`, is among both, and a variable that nothing uses has none of either. The variables' list lists them in the tree of their folders unless the user sorts them by their counts, the most used first or the least, flat, each with its counts and its folder, of equal counts by their keys; while the page cannot reach the server, it counts them itself, as it lists their usages (FR-OFF-05). An editor organises the variables that the list shows, as its filter and its sort leave them: each a row of its key, its folder, and its description, which they edit, and a box that they tick, and the rows that they tick move to a folder that they choose, at its end, in the order that the tree had them. Nothing is sent until they save, and then every change is one batch of `variable.describe` and `variable.move` commands, each expecting the revision that its row showed, at most the 1,000 commands that a batch holds, so that one undo takes them all back (FR-EDIT-08); a change made elsewhere of what the batch changes too refuses it, as it refuses a form's save, and saving again keeps the editor's (§7.10).
- **Acceptance criteria:** AC1 — Moving a variable between folders does not change its key or ID.

---

### 4.9 Expression language (FR-EXPR)

#### FR-EXPR-01 — Expression editor
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-VAR-01, FR-COMP-03
- **Requirement:** A single-line (conditions) and multi-line (scripts) editor with syntax highlighting, autocomplete for variables, component attributes, and built-in functions (showing type and description), inline error markers with positions, and a plain-language rendering of the expression below the field ("`met_elara` is true and `elara.trust` is at least 3"). Writers can also build simple conditions with a guided picker (variable → operator → value) that produces the same expression.
- **Acceptance criteria:**
  - AC1 — Errors show the exact character range from the parser.
  - AC2 — Autocomplete lists only identifiers valid in the current scope (board scope respected).
  - AC3 — The guided picker and the text editor are two views of one stored expression; switching does not change the AST.
  - AC4 — The plain-language rendering is generated from the AST and localised.

#### FR-EXPR-02 — Server-side parsing and type checking
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-VAR-01
- **Requirement:** The server is the authority: it parses expression source, resolves identifiers to entity IDs, type-checks, enforces purity rules (conditions may not assign or emit signals), enforces sandbox limits (§5.8.6), and stores both source and AST. The same parser compiled to WebAssembly, or a TypeScript port validated against a shared test corpus, powers instant client-side feedback; the server result is authoritative.
- **Acceptance criteria:**
  - AC1 — A shared corpus of ≥200 expressions (valid and invalid, with expected AST or error code) passes identically in the Go implementation and the client implementation; the corpus lives in `/schema/expr-corpus` and runs in both test suites.
  - AC2 — An expression exceeding sandbox limits is rejected at save time with a specific error code.
  - AC3 — Assignments in a condition field are rejected with `condition_must_be_pure`.
  - AC4 — Type errors name the offending operand and its inferred type.

#### FR-EXPR-03 — AST persistence and publication
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EXPR-02
- **Requirement:** Every stored expression carries `source` (author text), `ast` (normalised, ID-referencing), and `ast_version`. Published snapshots include the AST (and the source for debugging): a release holds no expression that failed to compile, which its build refuses, and a draft's export stands in for one (§7.8). Runtimes evaluate the AST and never parse. An expression is the condition or the script of a field of its owner: a node's on-enter or on-exit script, a connection's condition or on-traverse script, or a branch output's condition (§5.8.5), its source of at most 16,384 characters. A command writes the source, and the server compiles it once every command of the batch has applied, against what the project's expressions can name as the batch leaves it (§5.8.3), the host functions that the project declares among it (FR-EXPR-05), so that a batch may create a variable after the condition that reads it; a source that does not compile is kept, marked invalid, with its first error, its code and its range (FR-EDIT-03 AC4). The server compiles again every expression whose compilation what a batch changes may change, as one whose source names what the batch changes, by its ID or by its key, or one that does not compile but names something once what expressions can name changes, so that an expression is always what compiling its source against the project gives, whatever batches led there, and the undo of a batch gives back what it found. An expression of a board in the trash is compiled as it would be once the board is restored, against the board's own variables and nodes that are in the trash with it too, which no other board's expression names, so that a board's deletion and its restoration change none of the expressions that it holds. A change of an expression, its compilation's among them, is a change of its owner, whose revision it increments, but while the owner is deleted to the trash itself, whose restoration gives it a new revision. A rename of a variable's key or a component's rewrites every source that names what it renames, so that the source keeps naming it (FR-VAR-03).
- **Acceptance criteria:**
  - AC1 — Published JSON contains no expression that failed to compile.
  - AC2 — The AST references variables and components by ID; renaming has no effect on published AST bytes other than the debug `name` fields.
  - AC3 — AST serialisation is deterministic (stable key order, canonical number formatting).

#### FR-EXPR-04 — Built-in function library
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EXPR-02
- **Requirement:** The documented built-in set in §5.8.4 — arithmetic/string/conversion helpers plus narrative state functions (`visited`, `visits`) and the side-effecting `signal(name[, value])` usable only in scripts. The set is versioned with `ast_version`, not with `schemaVersion`. Each built-in, AST node kind, operator, and semantic rule records the `ast_version` that introduced or last changed it; each of the MVP's is 1. Adding a function, or changing the pinned Unicode tables (§5.8.9), increments `ast_version`, which is 2: 2 introduced the call of a host function (FR-EXPR-05). A snapshot's manifest declares `astVersion`: the highest version among the constructs that snapshot actually uses. A project that does not call a new built-in therefore stays loadable by older runtimes. Runtimes and the addon declare the highest `ast_version` they support and refuse newer data at pull and at load (§6.4, §7.9), never mid-evaluation.
- **Acceptance criteria:**
  - AC1 — Every built-in has: a Go implementation, a client implementation, a GDScript implementation, a doc entry, and conformance cases.
  - AC2 — Calling an unknown function is a compile error listing near matches.
  - AC3 — `signal()` in a condition is rejected.
  - AC4 — A fixture snapshot that calls a built-in introduced in a newer `ast_version` than the runtime supports is refused by the addon before any write ("update the addon"). Loaded directly, it fails in `load_project()` with `runtime_error(ast_unsupported)` and loads nothing. The same project without that call publishes with the old `astVersion` and loads normally.

#### FR-EXPR-05 — Host functions declared by the game
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-EXPR-04, FR-GODOT-06
- **Requirement:** A project may declare external function signatures (name, parameter types, return type, purity). The editor type-checks against them; play mode evaluates them with author-supplied stub values; the Godot runtime dispatches them to callables registered by the game, raising a runtime error if unregistered.

  **Declarations.** A project declares at most 200 host functions. Each has a name, an identifier of the expression language (§5.8.1) that no other of them has, compared case by case, and that no built-in, nor `node`, has; at most 8 parameters, in order, each a name, an identifier that no other parameter of the function has, for readers alone, and a type; the type that it returns; whether it is pure; and a description of at most 500 characters, or none. A type is `bool`, `int`, `float`, or `string` (§5.8.3), and every function returns one: one that has nothing to say declares any, since a script's statement drops what its call gives. A pure function is one whose call changes nothing, in the game or in the story, and gives the same value for the same arguments while neither changes, so that two calls of it with the same arguments are one value to the validation (FR-DEP-03), and a function whose answer is random is not pure. The project's settings hold the declarations, sorted by name, which `GET /api/v1/projects/{project_id}` returns as `functions`, and a list of projects leaves out, and an owner, an admin, or an editor changes them (§5.6) with `project.add_function`, `project.change_function`, which replaces a declaration whole, its name too, and `project.delete_function`, each of the page's undo (FR-EDIT-08). A name that another function has is refused with 409 `key_taken`, one that is no identifier with 422 `key_invalid`, and a built-in's with 422 `validation_failed`.

  **Expressions.** An expression calls a declared function as it calls a built-in, `has_item("rope")`, with one argument for each parameter, of its type, or an `int` for a `float` (§5.8.4). A condition calls pure functions alone. A script calls any function where it reads a value, and one that is not pure as a statement too. A function is named by its name alone, as the game registers it, so its change rewrites no expression: the expressions that call it by a name that it no longer has, or otherwise than it now takes, and those that call one that the project no longer declares, do not compile from then on, which the editor marks and the validation reports (FR-EXPR-03, FR-DEP-03), and which keeps a release from being built. The web app says so where a function that expressions call is changed or deleted. A name that a later version of the language gives to a built-in stays the project's function's, in the project's expressions, for as long as the project declares it, and in its releases.

  **Releases.** A release's `project/settings.json` holds the declarations (§6.5), whether or not an expression calls them. The call of a host function is of `ast_version` 2, so that a runtime of before refuses a release whose expressions call one, and loads one that only declares them. A diff reports a declaration that was added, removed, or changed as a change of the project (FR-SYNC-02), a restoration of the draft gives the project the release's (FR-SNAP-05), and an authoring export holds them, apart from the settings, so that an instance of before refuses an archive that holds any rather than drop them (FR-DATA-01).

  **Play mode** answers every call of a function with its stub, a value of its type that the author sets among the variables and the attributes, and that is `false`, `0`, `0.0`, or `""` until they do, so that a story that calls functions plays without anything set up. A stub answers whatever the arguments, and a value set while the flow rests at a node is what the next evaluation reads (§5.8.5). The stubs are no part of the flow's state: *Reset* and *Restart* keep them, *Step back* gives back those that the step had, and a saved play state keeps those that it was saved with, which loading it gives back, and so do *Reset* and *Restart* of the play that started at it, which load it again (FR-PLAY-05).

  **The Godot runtime** calls what the game registered with `register_function()` (§8.4.2) and reads its value as `set_variable()` reads one (§5.8.9). A call of a function of which nothing is registered is `runtime_error(function_unregistered)`, and one of a function that gives no value of its type, or that does not take the arguments, `runtime_error(function_result_invalid)`; each gives the type's zero value, and the evaluation goes on (§5.8.7). A statement's call drops the value unchecked, whatever it is, but a function that does not take its arguments is reported there too, since nothing else would say that it was never called.
- **Acceptance criteria:** AC1 — An unregistered host function in Godot emits `runtime_error` and evaluates to the declared type's zero value without crashing. AC2 — Play mode lets the author set a stub return value per host function and persists it with the play state.

---

### 4.10 Dependency visibility and validation (FR-DEP)

#### FR-DEP-01 — Variable usage index
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EXPR-03
- **Requirement:** The server maintains a queryable index of expression references (§5.3 `expression_ref`): for each variable or component attribute, every site that reads it and every site that writes it, with site type (node on-enter/on-exit script, connection condition, connection on-traverse, branch output condition, or a text reference in a node's text, a connection's label, or a component's or a quest's description), board, and node: a connection's site is of the node that it leaves, a branch output's of its branch, and a component's or a quest's description of no board and no node, which names the component or the quest instead. An expression reads every name that it holds but the target of an assignment, which it writes, and an assignment that updates its target (`+=`, `-=`, `*=`, `/=`, `%=`) reads it too; a text reads what its value references show. An expression that does not compile names nothing, since the names of its source resolve to nothing. The index is updated in the same transaction as the command that changed the expression or the text. A usage list leaves out the sites in the project's trash, and is cursor-paged (FR-API-04), one list a request: `GET /api/v1/projects/{id}/variables/{vid}/usages?access=read`, or `access=write`.
- **Acceptance criteria:**
  - AC1 — After any command, the index matches a full recomputation from scratch (property test over random command sequences).
  - AC2 — `GET /api/v1/projects/{id}/variables/{vid}/usages` returns reads and writes separately, with board and node context, in <200 ms (p95) for a 5,000-node project.
  - AC3 — The UI panel is reachable in at most two interactions from any expression referencing the variable.
  - AC4 — Fixture: `elara.trust` is written on board A and `mira.trust` is read on board B. The dependency view shows no A→B edge, Elara's usage list (FR-COMP-04) has no site from board B, and a write to `elara.mood` is not listed as a usage of `elara.trust`.

#### FR-DEP-02 — Cross-board dependency view
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-DEP-01, FR-EDIT-05
- **Requirement:** A project-level view showing boards as nodes and dependencies as directed edges, derived from (a) variables written on board A and read on board B, (b) jumpers from A to B, (c) component attribute writes on board A and reads on board B, and (d) visit references: an expression on board B that calls `visited()` or `visits()` on a node of board A gives an edge A→B of kind `visit`, because playing board A changes what board B allows. Kind (d) is how "has this conversation happened" (§5.8.4) shows up as a dependency. It is derived from `expression_ref` rows with `target_kind = node`. Edges are inspectable: clicking shows the specific variables, attributes, or nodes and their sites. Filters: by variable, by board, by dependency kind. A board-level badge shows inbound/outbound dependency counts.

  The edges are those of the draft's content outside the trash. An edge of kind (a) or (c) is read of the `expression_ref` rows of the sites that are not in the trash (FR-DEP-01), a text that shows a variable reading it, and an attribute is the pair of its component and its definition, so that a write of `elara.trust` and a read of `mira.trust` make no edge (FR-DEP-01 AC4); an edge of kind (b) is of the jumpers whose targets are nodes that are not in the trash. A dependency within one board is none between boards: no edge joins a board to itself. An edge's contributions are, of kinds (a) and (c), each (variable or attribute, write site, read site) triple, a site of A that writes it and a site of B that reads it, so that a variable written at two sites of A and read at two of B contributes four; of kind (b), each jumper, with its target; and of kind (d), each (visited node, read site) pair. A board's badge counts the other boards that it depends on, those that an edge leaves for it, and those that depend on it, those that an edge enters from it, each once, whatever the kinds of the edges. `GET /api/v1/projects/{id}/dependencies` answers with the graph as of one moment: every board outside the trash with its badge's counts, every edge with its kind and how many contributions it has, and the project's `seq`. It is one document, not a paged list (FR-API-04), so that its boards, edges, and counts are all of one state of the draft. `GET /api/v1/projects/{id}/dependencies/{from_board_id}/{to_board_id}?kind=variable` (or `attribute`, `jumper`, or `visit`) lists an edge's contributions, cursor-paged, each end with its site and its node, as a usage's (FR-DEP-01), or the node itself for a jumper, its target, or a visited node. The filters, `kind`, `board_id`, `variable_id`, `component_id`, and `attribute_id` (an attribute's definition, of any component), each keep the contributions that they name, and so the edges that have any, and the badges count the edges that they keep: filters that name nothing in common keep nothing.
- **Acceptance criteria:**
  - AC1 — For the sample project, the view reproduces a fixture graph exactly.
  - AC2 — Clicking an edge lists every contributing (variable or attribute, write site, read site) triple, every contributing jumper, and every contributing (visited node, read site) pair.
  - AC3 — The view renders a 50-board project in <1 s on the reference tablet.
  - AC4 — Cycles are displayed without breaking layout and are not reported as errors.
  - AC5 — Fixture: a choice on board Harbourmaster is gated on `visited(node("<Elara entry node>"))` and nothing else connects the two boards. The view shows an Elara→Harbourmaster edge of kind `visit`, and both board badges count it.

#### FR-DEP-03 — Validation rules
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-DEP-01, FR-EDIT-05
- **Requirement:** A validation engine producing errors, warnings, and infos, each with a stable code, severity, message, and a link to the offending entity. Minimum rule set:

  | Code | Severity | Rule |
  | --- | --- | --- |
  | `expr_invalid` | error | Expression fails to parse or type-check, one finding per expression |
  | `ref_dangling` | error | Reference to a deleted variable, component, attribute, node, or board, or to an attribute that its component does not have: a text's value reference or mention, an element's speaker, a board's entry node, or the project's entry board or node, one finding per thing that a field refers to. So is a value reference of a node's text or a connection's label to what an expression of its board does not read (FR-TEXT-02, §5.8.3): a variable of another board, or an attribute that is not `runtime`. So is a value reference of a quest's description to the variable of any board, as a quest belongs to none (FR-QUEST-01), or to an attribute that is not `runtime`. A jumper's target is `jumper_broken`'s. |
  | `jumper_broken` | error | Jumper target missing: none, or a node that is deleted |
  | `jumper_invalid` | error | Jumper targets another jumper, or has outgoing connections (§5.8.5) |
  | `branch_no_outputs` | error | Branch node with zero outputs |
  | `port_unconnected` | warning | Branch output with no outgoing connection. An element's choices are its connections, each of which leads to a node; an element that none leaves is a `dead_end`. |
  | `var_read_never_written` | warning | Variable read somewhere but never assigned (and default is not the only intent, which a mute records) |
  | `var_written_never_read` | warning | Variable assigned but never read |
  | `node_unreachable` | warning | Node unreachable from any board entry node, ignoring conditions |
  | `node_empty` | warning | Element with no text (one empty paragraph) and no outgoing connections |
  | `choice_duplicate_label` | warning | Two choices from one node with identical labels (the same document) and overlapping conditions. An ending's connections are no choices (§5.8.5). |
  | `dead_end` | warning | Element node with no outgoing connections that is not marked as an ending. Jumpers are never dead ends, because the flow continues at their target (§5.8.5). |
  | `speaker_missing` | info | Dialogue element without a speaker |
  | `board_entry_missing` | warning | Board with no entry node marked, or one that is deleted, and more than one root |
  | `connection_self` | warning | Connection that enters the node that it leaves (FR-EDIT-03) |
  | `connection_parallel` | warning | Connection that leaves a port for a node that an earlier connection of the same port enters (FR-EDIT-03) |

  The rules read the draft's content outside the trash. A root is a node that no connection enters. The flow starts at each board's entry node, or, on a board without one that is not deleted, at each of its roots, and at the project's entry node, and goes on from a jumper to its target, and from any other node but an ending, where it ends, by every connection that leaves it, as a runtime takes neither a jumper's connections nor an ending's (§5.8.5): a node that it reaches nowhere is `node_unreachable`. A variable's reads and writes are those that its usage lists hold (FR-DEP-01), so that a script that updates a variable, as with `+=`, reads it. Two conditions overlap unless they are exclusive: one of them is `false`; one is the negation of the other, a call of a host function, which a condition calls only where it is pure, being the same as another with the same arguments (FR-EXPR-05); they compare the same two operands with complementary operators, as `<` and `>=`, or `==` and `!=`; they compare the same operand with literals, or negative numbers, that no value meets both comparisons of, numbers as real numbers and strings in the order of their code points (§5.8.3), as `x > 5` and `x < -2`; one is a conjunction one of whose terms is exclusive with the other; or one is a disjunction both of whose terms are. A missing condition always holds, and one that does not compile may hold. A choice that repeats an earlier one, and a connection that repeats an earlier one's port and node, is found once, naming the first earlier one.

  Each finding carries its code, its severity, a message in the request's locale, and the entity that it is about, by its type and ID, with the board and the node that a client opens it by (AC3): a node's own, the node that a connection leaves, an output's branch, a board's own, and a board's variable's board, each with its name or title, which a client names the finding by. It names the field of the entity that it is about, if any (the field of an invalid expression; the text, speaker, entry node, or entry that holds a dangling reference; a jumper's target), and what else it names: what a dangling reference or a jumper refers to, or the earlier connection that a choice or a connection repeats. `GET /api/v1/projects/{id}/validation` validates the draft as of one moment and answers with its report: the findings that are not muted, errors first, then warnings, then infos, each severity's in the order of the table; the muted ones, in a list of their own, each with its mute; how many of each there are; and the project's `seq` as of the draft that it validated. The report is one document, which the server computes anew for each request, not a paged list (FR-API-04), so that its findings are all of one state of the draft, as publishing stores it (FR-DEP-04). A mute silences one code on one entity, a warning's or an info's about the entity's type, never an error's, with a reason of 1 to 500 characters, and records who muted it last and when. It is part of its entity, a node, a connection, a branch output, a variable, or a board, whose revision a change of it increments, and is in the trash with it: `validation.mute` mutes a code, or changes its mute's reason, and `validation.unmute` unmutes it, each a command that undoes the other (§5.6). `GET /api/v1/projects/{id}/validation/mutes` lists every mute of the project, those of entities in its trash among them, which come back with them, cursor-paged (FR-API-04) by the entity's UUID and the code, each with the entity that it is of, the code that it silences there, and the mute as a report's finding of that code on that entity holds it: a mute is of its entity whether or not the rules find what it silences, so a client that validates the draft itself, as the web app does offline (FR-OFF-05), tells by them which of its findings are muted, as the report does.

- **Acceptance criteria:**
  - AC1 — Each rule has at least one positive and one negative fixture test.
  - AC2 — Validation of a 5,000-node project completes in <3 s server-side.
  - AC3 — Results are addressable: each finding carries entity type and ID and opens the right editor on click.
  - AC4 — Warnings can be muted per entity with a recorded reason; muted findings are listed separately and are not silently hidden.

#### FR-DEP-04 — Publish gate
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-DEP-03, FR-SNAP-01
- **Requirement:** Publishing a snapshot runs validation. Errors block publishing. Warnings are shown and require an explicit acknowledgement checkbox: one, in the publish dialog, for the exact set of warnings that it was ticked for, which shows as ticked only while the report lists that set, so that a warning is never published as acknowledged unread. Validation runs twice: as a pre-check when publishing is requested, and again in the build job against the exact consistent view of the draft it serialises (§7.3). Only the build job's result is authoritative and stored with the snapshot.
- **Acceptance criteria:**
  - AC1 — A project with ≥1 error cannot be published through API or UI (409 `publish_blocked` with findings).
  - AC2 — The stored validation report is retrievable for any snapshot.
  - AC3 — Race test: the pre-check passes, then a command that introduces a dangling reference commits before the build job starts. The snapshot ends `failed` with `validation_failed`, and no `ready` snapshot contains the invalid reference.
  - AC4 — The stored report and the published files are computed from the same `source_seq`, which is recorded on the snapshot.

#### FR-DEP-05 — "Why is this gated?" explanation
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-DEP-01, FR-PLAY-03
- **Requirement:** For any node or choice, a panel explaining in plain language every condition that must hold for it to be reachable from the board entry, and where each referenced variable is written.
  - **The path** starts at the entry of the board of what is explained, or, on a board without one, at a node that no connection enters or at the project's entry, where that is on it; a node where the flow starts as the project's entry needs none. Where none from there can be open, it starts at another board's, found alike, or at the project's entry, if a path from one of those can be, or if none leads from the board's own at all. Of the paths that can be open, or of all of them where none can, it is the one with the fewest conditions that cannot be satisfied, then the fewest conditions. No path leads by a jumper without a target, or whose target is gone or is a jumper: the explanation says of the jumper, and of a connection that leads to it, that the flow ends at the node before it, and of the jumper that the flow cannot start there either (§5.8.5). Of a connection whose node, or the output that it leaves, is gone, as one that the server refused may be while it waits for the user's review (FR-OFF-04), it says that the flow never takes it.
  - **The conditions** are those that the runtime reads to take each connection of the path (§5.8.5): a choice's own; and, of a connection that leaves a branch's output, the output's, its own, and that those of the outputs and of the output's connections before it do not hold. What they read is named with its write sites: a variable, a component's runtime attribute, and, for a node whose visits are counted, whether a path leads to it.
  - **A condition cannot be satisfied** where no state that the project's content leads to satisfies it: a variable that no script that compiles writes keeps its default, a node that no path leads to is never visited, and two comparisons may exclude each other. A script counts wherever it is, on a node that no path leads to too. The conditions of each connection are judged by themselves, and one that this does not rule out is not said to be impossible. Whether those of a whole path can hold one after another is FR-DEP-06's question. The explanation does not count the branches of a path either, of which one call passes at most 100 (§5.8.5). A game may set a variable, or start the flow at any node, which the explanation does not count on. What a host function gives (FR-EXPR-05) only the game knows, so that a condition that calls one is said to be impossible only where it is whatever the function gives.
  - It explains the draft as the page holds it, with the page's own changes, follows each change, and works offline on a project that the device holds (FR-OFF-02); while the page still has a part of the project to read, as the content of a board that came back from the trash, one that shows already says that it is of the project as it was before. While the page holds what no project does, as two entities of one key, which a change that the server refused may leave until the user has reviewed it (FR-OFF-04), the draft cannot be analysed: the explanation says so, and that one that shows already is of the project as it was before. Every member who can open the board can ask for it of a node, and a member who may edit the board of a connection too, which only they can select on the canvas.
- **Acceptance criteria:** AC1 — The explanation lists conditions along at least one path and names the write sites for each variable. AC2 — For an unreachable node, it states which condition cannot be satisfied on any path, or that no path exists.

#### FR-DEP-06 — Static reachability analysis
- **Priority:** Could · **Phase:** Later · **Depends on:** FR-DEP-05
- **Requirement:** Abstract interpretation over the variable domains (booleans and small integer ranges) to report nodes and choices that can never be reached regardless of player behaviour, with the contradicting constraint.
- **Acceptance criteria:** AC1 — No false positives on the sample project. AC2 — Analysis is bounded (time and state budget) and degrades to "unknown" rather than running long.

---

### 4.11 Play mode / simulator (FR-PLAY)

#### FR-PLAY-01 — Start and walk the narrative
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EXPR-03, FR-EDIT-03
- **Requirement:** Play mode starts from any selected node or a board entry node, shows the current node's resolved text and speaker, lists available choices, advances on selection, follows jumpers across boards, evaluates branches, and applies scripts. The canvas highlights the current node and the traversed path.
- **Acceptance criteria:**
  - AC1 — Play mode runs entirely client-side against the loaded project; no server round trip per step.
  - AC2 — Starting from an arbitrary node does not require a path from an entry node.
  - AC3 — Following a jumper switches the displayed board and preserves state.

#### FR-PLAY-02 — Variable inspector
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PLAY-01
- **Requirement:** A panel listing all variables and runtime component attributes with current values, type-appropriate editors for live modification, a filter, and a highlight on values changed by the last step.
- **Acceptance criteria:** AC1 — Editing a value takes effect on the next evaluation without restarting. AC2 — Values changed by the last step are visually marked. AC3 — Invalid values for a type cannot be entered.

#### FR-PLAY-03 — Author view of hidden choices
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PLAY-01, FR-DEP-01
- **Requirement:** A toggle reveals choices hidden by failing conditions, each with the condition text, its evaluated result, and the sub-expression that failed.
- **Acceptance criteria:** AC1 — For a failing `a == true && b > 2`, the panel identifies which operand failed. AC2 — With the toggle off, hidden choices are absent from the list, matching runtime behaviour exactly.

#### FR-PLAY-04 — History, step-back, and reset
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PLAY-01
- **Requirement:** A visible history of visited nodes and chosen options; step back restores the exact prior state (including variables); reset returns to defaults.
- **Acceptance criteria:** AC1 — Step-back restores variable values exactly, including values the author edited manually. AC2 — History is exportable as text for bug reports.

#### FR-PLAY-05 — Saved play states
- **Priority:** Should · **Phase:** MVP · **Depends on:** FR-PLAY-02
- **Requirement:** Named states ("after act 1", "romance path") saved per project and reusable as a starting point. Stored server-side, scoped to the project, visible to the workspace.

  A play state has a name of 1 to 100 characters, which need not be unique, since who saved it and when tell two of a name apart, and a state: a save state of the project's flow (§8.5), as play mode's runtime saves it, with the values that the author set by hand among them, and the names of its values, a variable's key and an attribute's component's and own keys, as play mode named them as it saved it, which name a value that a later load drops once its entity, and its name, are gone; and the stubs that answered the calls of the project's host functions (FR-EXPR-05), by the functions' names, which a save state does not hold (§8.5). Every member who reads the project lists the play states and loads them; saving one, renaming it, replacing its state with the flow as it is, deleting it, and restoring it are commands (`play_state.create`, `play_state.rename`, `play_state.set_state`, `play_state.delete`, `play_state.restore`), each of the page's undo (FR-EDIT-08), which an owner, an admin, or an editor sends (§5.6), and the server checks that a state is one of the project's, of `stateVersion` 1, whose IDs are canonical and whose values are booleans, numbers, or strings, of at most a mebibyte as JSON, as the names of its values are, and that its stubs are booleans, numbers, or strings, of at most 200 functions and 256 KiB as JSON, but reads nothing of the draft in it. A deleted play state is in the project's trash, unlisted (FR-PROJ-06).

  Loading a state starts play at it, on the draft as it is, which may have changed since the state was saved, as a runtime loads a state saved against another snapshot (§8.5): a value of a variable or a runtime attribute that no longer exists is dropped, one of the draft that the state holds none of is the draft's, and one that its declaration no longer reads, as of a variable whose type changed or an enum whose options did, is the draft's too, retyped; the visit counts of the nodes that no longer exist, or that are jumpers, are dropped; and a cursor at a node that no longer exists, or where the flow can no longer rest, as an element that no connection leaves any more where the state awaited a choice, gives way to the entry node of its board, or else to the project's entry, where play then starts as any start there does, entering the board anew (§5.8.5), or else to no node. The functions' stubs become those of the state, by the functions' names: one of a function that the project no longer declares is dropped, one of a function that the state holds none of is the zero value of its type, and one that is not of the type that the function now returns is that zero value too, retyped. Play mode says each of them, under the name of the state, until the flow takes a step, and its history's start says them too. A state saved once the flow had ended loads ended at its node, which play mode says, though a state does not hold why the flow ended. Reset loads the state again, and Restart loads it on the draft projected anew; a load whose state is read only once play has gone on, as by a choice or a value set by hand, loads nothing, and says so.
- **Acceptance criteria:** AC1 — Loading a state sets all variables and attributes and positions the flow at the stored node. AC2 — A state referencing deleted entities loads with a report of dropped values rather than failing.

#### FR-PLAY-06 — Semantic parity with the runtime
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PLAY-01, FR-GODOT-06
- **Requirement:** Play mode and the Godot runtime implement the same evaluation semantics, verified by a shared conformance suite of scripted walkthroughs (§8.6): given a project fixture and a sequence of choices, both produce the same node sequence, text, choice lists, and final state.
- **Acceptance criteria:**
  - AC1 — The conformance suite has ≥30 scenarios covering branches, conditions on choices, jumpers, scripts, board-scoped variables, `visits`, type coercion, division by zero, dead ends, on-exit at every kind of flow end (§5.8.5), and the numeric and string edge cases of §5.8.9.
  - AC2 — Both implementations run the suite in CI; divergence fails the build.
  - AC3 — The suite is published in `/schema/conformance` so third-party runtimes can use it.

#### FR-PLAY-07 — Shareable playtest link
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-PLAY-01, FR-AUTH-04
- **Requirement:** Generate a read-only, expiring link that runs play mode on a snapshot without an account, optionally password-protected, with a feedback box that creates comments.

  **The link.** A member who may create and revoke a project's playtest links (§5.6), an owner, an admin, or an editor, makes a link to one of its `ready` snapshots, with a name of 1 to 100 characters, which says what it is for or whom it is given to, a lifetime of 1 to 90 days of 24 hours, counted by the server's clock, and, if they wish, a password of 8 to 256 characters, which is not one of the most common passwords, as an account's is not (FR-AUTH-01): `POST /api/v1/projects/{id}/playtest-links`, which answers with the link's URL once, as making an API token answers with its secret (FR-AUTH-04 AC1). The URL is of the web app's page `/app/playtest`, with the link's token in its fragment, which a browser sends to no server: the project's ID and a secret of 256 random bits, of which the server keeps the SHA-256 hash alone, as it keeps the password's argon2id hash. `GET` of the same path lists the project's links that are not revoked, expired ones included, whoever made them, each with whether it works now, so that one that its maker could not make any more is told from one that works, and `DELETE …/{link_id}` revokes one, whoever made it, so that a link that leaked is any of those members' to close. The three are session-only, so that no API token makes a link. An archived project makes no link; the links that it has play on, and are revoked as any other. A snapshot's deletion, its project's, and its creator's account's delete the link.

  **What it opens.** Whoever holds the link sends its token, and the password that they typed, in the body of two requests, which need no account, and which are the only ones that take it (AC1): `POST /api/v1/playtests/content`, which answers with the snapshot's files as its export does (FR-SYNC-01), and `POST /api/v1/playtests/feedback`. The page plays the files in the browser with the runtime of play mode (FR-PLAY-01), as a game does, in the strict mode that stops at a runtime error (§5.8.7): it shows the speaker, the text, and the choices whose conditions hold, with a step back and a new start, and none of play mode's inspector, its hidden choices, or its saved states. No game runs there to answer the calls of the project's host functions (FR-EXPR-05), so each gives its type's zero value, as play mode answers one without a stub, rather than the runtime error that would stop the play at the first. The files are the snapshot's whole, as a game's are, so that a tester who looks into what their browser loaded finds every board's text, the choices that they did not see and what comes later among it: the web app says so where a link is made.

  **When it works.** The server checks the link in the database at each request, and keeps nothing between two: that it is neither revoked nor expired, and that the user who made it could make it now, as a token never exceeds its owner's permissions (FR-AUTH-04), so that a link whose creator's account is suspended, whose creator's role on the project is below editor, or whose project is in the trash does not work, and does again once that is undone. Removing its creator from the workspace revokes it for good, as it revokes their tokens. A link that does not work is answered with 404 `playtest_link_invalid`, whatever the reason, as a token that is no link's is, and one that asks for a password and gets none, or another, with 403 `playtest_password_required`. Feedback is checked once more under the project's lock, so that one that waited there while its link was revoked is refused too, and the check locks the link until the comment is written, so that a revocation that comes meanwhile is answered only after it, and no comment follows an answered revocation (AC2). A page that has loaded the snapshot plays on until it is closed, as nothing can take back what a browser holds, but leaves no more feedback, and loads nothing again.

  **Feedback.** The box takes plain text of 1 to 10,000 characters, each line a paragraph, and a name, if the tester wishes to give one, of at most 100, which nothing vouches for, each without the white space around it. It becomes a comment of the project (FR-COMMENT-01), the first of a thread, on the node of the draft where the tester was, whose ID the snapshot keeps, or, once that node is in the trash, on its board, or else on the project's entry board, or its oldest. It has no author: it shows the version that was played, the link's name, and the tester's, as they were then. It is posted through the command pipeline as any comment is, in a batch that the operation log says nobody applied, and mentions and notifies nobody. A request sent again, as after an answer that was lost, posts it again, since nothing in it tells a repeat from other feedback of the same text. An archived project, and one without a board outside its trash, take none, and answer 409 `playtest_feedback_closed`.

  **Limits.** Both requests count in a rate-limit bucket of their own, `playtest`, of 30 a minute for each IP address (NFR-SEC-06), which bounds how fast an address that has the link, without which there is nothing to guess, guesses its password, and how often it loads the snapshot, whole each time. Requests from many addresses are not counted together, since a limit of the link's own would let whoever holds it lock its testers out: a password that is easy to guess does not hold against someone with many addresses, so a link that leaked is revoked rather than left to its password. Opening a link with a password takes a tester two of the 30, as the page learns from the first that the link asks for one. And each link takes 200 comments an hour, from all of its testers together, so that a link that was passed on cannot flood the project; feedback that comes while the project takes none uses up none of them. Making and revoking a link is audited (FR-TEN-07), and playing with one is not.
- **Acceptance criteria:** AC1 — The link grants no API access beyond the snapshot's play data, and the feedback that it leaves. AC2 — Revoking the link takes effect immediately: the next request made with it is refused.

---

### 4.12 Comments (FR-COMMENT)

#### FR-COMMENT-01 — Threaded comments
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-EDIT-02, FR-TEN-03
- **Requirement:** Comments on nodes, connections, boards, and variables, with replies, edit, delete (own), and resolve/unresolve. Comment indicators on the canvas; a project-level comment list with filters (open/resolved, author, board).

  A thread is a first comment on a node, a connection, a board, or a variable of the project, a global one or a board's, which is the thread's target, and the replies to it, one level deep: a reply's parent is a thread's first comment, so that a reply to a reply is refused, and a thread is open or resolved, as its first comment holds it, with who resolved it and when, so that a reply is not resolved on its own. Anyone whose role allows "Create/resolve comments" (§5.6), an owner, an admin, an editor, or a commenter, starts a thread, replies to any, and resolves and unresolves any; only a comment's author edits it, deletes it, and restores it, whatever their role, and anyone else is refused with 403 `author_required`, as everyone is once the author's account is deleted. The feedback of a playtest (FR-PLAY-07) starts a thread without an author, which shows the playtest in the author's place, and which members answer and resolve as any other; nobody edits it, and those who may create and revoke the project's playtest links (§5.6) delete it and restore it. A thread's first comment deleted while a reply of the thread is not is shown in its place as deleted, without its body and its author, for as long as one is not; a thread whose comments are all deleted is no longer shown, and takes no reply or resolution, as a deleted comment takes no edit. A deleted comment is in the project's trash, unlisted (FR-PROJ-06), from which only the undo of its deletion restores it, and which purges it once its time there has passed (FR-PROJ-06), but for a thread's first comment, which is purged only once none of its replies is outside the trash or has been in it for less, and deletes them with it. A thread is in the trash with its target, and so with the board of a node, a connection, or a board's variable, and with either node of a connection, though nothing writes its comments as the target goes there or comes back: meanwhile no read and no search shows the thread, and no command changes its comments but their deletion and their restoration, and once the target is restored the thread is back as it was (AC2); the target's purge deletes its threads.

  A comment's body is rich text (FR-TEXT-01) of formatting, links, and mentions of members alone, paragraphs, lists, line breaks, mentions of members of the project (FR-COMMENT-02), and text that may be bold, italic, struck through, code, or a link, of at least one character that is not blank, as white space and U+200B ZERO WIDTH SPACE are, or a mention of a member, so that "@Tomas" alone is a comment, and of at most 10,000 characters of text, counted as the writing statistics count a text's characters (FR-TEXT-06), without the line feeds, the bullets, and the numbers of its paragraphs and lists, and without its mentions of members, which are no text of it: a value reference or a mention of a component in it is refused at its location, so that a comment names nothing of the story's, is no usage of a variable or a component (FR-DEP-01), and keeps nothing from being deleted, and `@` in it mentions a member of the project, as only a comment's body may (FR-COMMENT-02). A comment changes only by commands, each undoable on the server as any command is, whose batch's answer holds its undo (FR-API-03): `comment.create`, of a thread's first comment, with its target, or of a reply, with its parent, under an ID that the client makes; `comment.edit`, which records when the body last changed after it was posted, as its undo, an edit back to the body before, records it too, so that a comment once edited shows as edited; `comment.delete` and `comment.restore`, each the other's undo; and `comment.resolve` and `comment.unresolve`, of a thread's first comment, likewise, a resolution being by whoever sends it, when they do, the undo of an unresolve's too. An API token needs `project:write` for them, and an archived project takes none. `GET /api/v1/projects/{id}/comments` lists the comments of the threads that are shown, cursor-paged (FR-API-04), thread by thread, the newest first, and within a thread its first comment, then its replies, oldest first, by when each was posted, as the server's clock has it rather than the time of the ID that a client made, each with its thread's target, and the target's board and node, by which a client opens it, as a search result names them, and its author, by their display name, filtered by status (`open` or `resolved`), by an author of a comment of the thread that is not deleted, by a board, of its own threads and its nodes', connections', and variables', and by a target, of that entity's own alone; `…/comments/counts` says how many open and how many resolved threads each target has, of the project or of a board; and `…/comments/authors` lists the authors of the comments shown, with their display names, since a `guest` cannot list the workspace's members. Reading them is reading project content, which every role does. Comments are no part of the story: the published format and the save state hold none of them (AC3), and the dependency index, the validation, and the writing statistics read none.

  The web app sends a comment's commands outside the page's undo and redo (FR-EDIT-08), whose steps are the user's edits of the story: a deleted comment offers an Undo of its own where it was deleted, a line of its thread, or of the threads once they no longer show the thread, which sends the undo that its deletion's batch was answered with, until the next action of the threads, or until they go, while the threads show the comments as the server lists them; what a form of the threads holds, unsent, a new thread's text, or a reply or an edit open, stays until it is posted or cancelled, so that the form made again, as once what is selected on the canvas changes and changes back, opens with it. Each action of the threads expects the revision of what it changes that they showed, and an edit the one that its comment had as its field opened, so that it is refused for a change made elsewhere since (§7.10), as the author's edit in another tab, which the threads say, read again, keeping an edit's text. A node's and a connection's threads are the last section of the canvas's inspector, which opens on a board that the user may not change too, as a commenter's or a viewer's, with the comments of what is selected, after why it is gated (FR-DEP-05), alone; a board's own are a section of its page under the canvas, which a link in its header leads to with how many of them are open; and a variable's are the last section of its panel, whose list says how many of each variable's are open. The canvas marks a node that has open threads with a badge of how many at its card's top right, which shows the count alone, a press on it being one on the card, and a connection that has any with a dot at its line's middle, and the canvas's tree says the number in the node's and the connection's name. The project's page of its comments (`/app/projects/{id}/comments`), which the palette goes to too, lists every thread a page at a time, each under a link to what it is on, where it is answered and resolved too, filtered by status, open unless its address says otherwise, author, and board, which its address holds; and the search lists a comment by what its thread is on, linked to where its comments show. A viewer, and every role on an archived project, reads the threads without a form.
- **Acceptance criteria:**
  - AC1 — A `commenter` can create and resolve comments but receives 403 on all content mutations.
  - AC2 — Deleting a node soft-deletes its comments and restoring the node restores them.
  - AC3 — Comments are excluded from published snapshots and game exports.

#### FR-COMMENT-02 — Mentions and notifications
- **Priority:** Should · **Phase:** MVP · **Depends on:** FR-COMMENT-01, FR-RT-02
- **Requirement:** `@member` mentions produce in-app notifications delivered over the real-time channel and a notification centre with read state. Email notification is added in v1 and requires SMTP.

  A mention of a member is an inline node of a comment's body (FR-COMMENT-01), `memberMention`, of the rich-text schema (FR-TEXT-01), which names a user by their ID alone, `{"type": "memberMention", "attrs": {"id": "usr_…"}}`, with the marks of the text around it, and which a client shows as `@` and the member's display name as it is now, never a name that the body stored: it is no word of the text, so that no segment, plain text, preview, or count derives anything of it, and the search of comments reads none of it (FR-PROJ-03). Only a comment's body holds one: the server refuses one in any other text, a node's body, a connection's label, a component's or a quest's description, or a pasted clipboard's text, with 422 `validation_failed` at its location, as `payload.text.content[0].content[1]`, so that no text of the story, which its published format holds, names a member. A comment mentions at most 50 members, each counted once however often it mentions them, and the first mention of a 51st is refused at its location with 422 `validation_failed`. A comment may mention a user who reads the project, a member of its workspace of any role, a `viewer` too, though a viewer cannot comment, or a `guest` with a grant of the project, whose effective role on it (§5.5) is not `none`, as for a user who is not an instance admin, since an instance admin's access to every project is no membership, and whose account is `active`: `comment.create`, and `comment.edit` for the members whom the new body mentions and the comment's body did not, refuse a mention of anyone else, a user who is not a member of the workspace, a guest without a grant of the project, a member whose account is not active, as one suspended or whose deletion is pending, and an ID that is no account's alike, with 422 `mention_no_access` at the mention's location in the body's canonical form, as `payload.body.content[0].content[1]`, the first such mention of the body, and apply nothing of the batch; its message, "The comment mentions someone who has no access to this project, so they cannot be mentioned.", names nobody, since the client knows whom it mentioned, and the answer does not tell whether an account exists (AC1). An edit holds only the members whom it mentions anew to that, so that a comment that mentions a member who has lost the project's access since keeps the mention as it is edited, and the undo of an edit that took such a mention out is refused as any edit that adds it would be. `GET /api/v1/projects/{id}/members` lists the users whom the project's comments may mention, each with their display name, in the order of their IDs, cursor-paged (FR-API-04), by which a client offers whom to mention, which is reading project content, as every role does, a `guest` too, who cannot list the workspace's members, and an API token with `project:read`; and the list of a project's comments gives each comment that has a body its `mentions`, the members whom its body mentions, each once, in the order of their first mentions, with their display names as they are now, which a member whose account is deleted lacks, so that a client shows them as a former member.

  Only mentions notify: a reply notifies nobody whom it does not mention, and a resolution nobody. A notification is of one comment and one recipient, made in the transaction of the batch that posts the comment, or that edits it to add the mention, for each member whom the comment mentions but its author, who mentions themselves, and once, however often an edit takes the mention out and adds it again, as the server's clock has it as the batch applies. It is shown while its comment is shown, neither deleted nor of a thread whose target is in the trash (FR-COMMENT-01), while its project is not in the trash, and while its recipient reads the project, by the role of their membership of its workspace or of the membership's grant, and is back as it was, read or not, once all of that holds again, since nothing but marking it read, which takes a hidden one too, writes it meanwhile; an edit that takes the mention out leaves it as it was, and the purges of its comment, of the thread's target, of its project, and of its workspace delete it. The notification centre is the account's, one across every workspace that the account is a member of, a guest's too, but one whose deletion is pending, read one workspace at a time under row-level security, the workspaces from the account's memberships (§5.4): `GET /api/v1/notifications` lists its notifications that are shown, newest first, by when each was made and then by its ID, cursor-paged (FR-API-04), each with its ID (`ntf_`), its kind, `mention`, the one kind of the MVP, when it was made, and when the account read it, if it did, the comment's workspace and project, by its ID and name, the comment and its thread, and the thread's target, with the target's board and node, as the list of a project's comments names them, by which a client opens it, who mentioned the account, the comment's author, unless their account is deleted, and a preview of the comment's body as it is now, as a rich text's preview is derived (FR-TEXT-01), with each member whom it mentions written as `@` and their display name as it is now, or as `@…` once their account is deleted; `GET /api/v1/notifications/unread` says how many of the notifications that are shown are unread, as a badge shows them; `POST /api/v1/notifications/{id}/read` marks one read, which leaves one read already as it was; and `POST /api/v1/notifications/read-all`, with `through`, the ID of the newest notification that the client shows, marks read it and every unread one made before it, so that one that came after the client read the list stays unread; a notification is made as its batch applies, and a project's batches apply one at a time, so one of another project's batch that applied before the batch of `through` and committed only after the client read the list is made before it, and is marked read too. Marking read takes any of the account's notifications, shown or hidden, and answers an ID that is none of the account's, in any of its workspaces, with 404 `not_found`. The routes are the account's own, which take its session alone (FR-AUTH-04), so that no API token reads or marks them.

  Each change of an account's notifications, a new one, an edit of a comment that has some, which changes their preview, a deletion or a restoration of one, which hides them or shows them again, and a change of their read state, is told on the real-time channel (FR-RT-01): the transaction that makes it sends a notification of PostgreSQL's on the channel `storycreep_notifications`, whose payload is the account's UUID, 36 bytes, once it commits and never if it rolls back, which each server process's hub `LISTEN`s on beside that of the batches (FR-RT-02), and the hub sends `{"type": "notifications"}` to each socket of the account's sessions that it serves, whatever the socket subscribes to, once its session is checked again, and once however many changes came while it sent none, after which the client reads its notifications again, so that a mention shows in the mentioned user's other open sessions within 2 s (AC2). A notification is missed only while the hub does not `LISTEN`, so once it `LISTEN`s again it sends the message to every socket of a session. A socket of an API token is sent none. A notification hidden or shown again by anything but its comment's deletion or restoration, as its project's or its thread's target's going to the trash or coming back, or the recipient's loss of the project's access, sends nothing: the client finds it so as it next reads its notifications.

  In the web app, a comment's editor offers the project's members on `@` typed at the start of a word, from the list of the members whom it may mention, as a story's text offers its components (FR-TEXT-03), and inserts the one chosen as a mention of them, which the thread shows as `@` and the member's display name, a former member's in words of the app's own; no other text offers members, and a mention of a member pasted into one is its text. A refusal with `mention_no_access` is said under the comment's field in the form's own words, naming the member whom the refused mention names. The shell of a signed-in page has a control of the notification centre, which says how many notifications are unread and leads to the page of the centre (`/app/notifications`), which the palette goes to too, and which lists the notifications a page at a time, each with who mentioned the account, in which project, on what, linked to where its thread shows, its preview, and when, an unread one marked as unread in words, not by colour alone, with a Mark as read of each unread one and a Mark all as read; following a notification's link marks it read. A signed-in page keeps the real-time channel open for the account's notifications, whatever it shows, and reads them again on each `notifications` message and each time its socket opens again, since it may have missed some while it was closed.

  From v1, a notification is emailed to its recipient too, where the instance sends email (FR-AUTH-03). The transaction that makes a notification enqueues a job (FR-JOBS-01) due 5 minutes later, which emails it then unless it is read by then, or not shown, as the centre would not list it, which it may be again later, or its recipient's account is not `active`, or the account's address is not verified, or the account has turned mention emails off, or the instance sends no email: so a notification is emailed at most once, but for an email that the SMTP server took although its attempt failed, as when its answer was lost, which is sent again, and none is emailed by an instance that has no SMTP server as its job runs, nor later, once it has one. An account's mention emails are on, a new account's and one that was made before them alike, until its user turns them off: `GET /api/v1/auth/account` reads the setting as `mention_emails`, and `PATCH /api/v1/auth/account` changes it, which the account's own settings in the web app show and change, saying, where either holds, that the instance sends no email, or that the account's address is to be verified first. The email is written in the recipient's preferred locale, or else in the default locale of the comment's workspace, as an invitation's is (FR-TEN-02); it names who mentioned the recipient, the comment's author, by their display name, unless their account is deleted, and the project, by its name, and holds the comment's preview, as the centre shows it (FR-TEXT-01) as the email is sent, as text, with a link to the notification centre, and one to the account's settings, where the emails are turned off. An account is emailed at most 30 of the mentions of an hour of the clock, from every workspace together, so that no member can make the instance flood another's inbox (NFR-SEC-06): a mention past that is in the centre alone. An email counts once, in the hour that the instance first tries to send it, as an invitation's does (FR-TEN-02), so that one sent again after a failure, as while the SMTP server is down, counts nothing more, and once the server takes email again, an account may be sent the emails of several hours in one. The emails of mentions are sent one at a time by each server, apart from its other jobs, so that however many there are, and however slowly the SMTP server answers, they keep none of those waiting, as the email of a link that resets a password. An attempt whose email the SMTP server does not take is made again, over about a day, as the instance's other email is (FR-AUTH-03), but one that the server refuses for good, and the notification itself stays as it was, whatever becomes of its email.
- **Acceptance criteria:** AC1 — A mention of a user without project access is rejected with an explanation. AC2 — Notifications appear in other open sessions of the mentioned user within 2 s. AC3 — With SMTP configured, a mention emails the mentioned member once; with none configured, it emails nobody.

---

### 4.13 Snapshots and releases (FR-SNAP)

#### FR-SNAP-01 — Publish a snapshot
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-DEP-03, FR-JOBS-01
- **Requirement:** Publishing freezes the current draft into an immutable snapshot with: semantic version (major.minor.patch, each a number from 0 to 999,999,999 without a leading zero, proposed by the system as a patch bump, editable), author, timestamp, changelog note (required, 1 to 2,000 characters, not all of them blank), entity counts, content hash, schema version, and the validation report. Building runs as a background job; the snapshot is `building` → `ready` or `failed`. A snapshot is never modified after `ready`.
- **Acceptance criteria:**
  - AC1 — Any `UPDATE` to a `ready` snapshot's content is rejected at the database level (trigger or revoked grant) as well as in the service layer. Published files contain no personal data (§6.2), so account deletion never needs to touch a snapshot. Whole-snapshot `DELETE` is allowed only to the retention job and to project or workspace hard deletion.
  - AC2 — Publishing twice with no intervening change produces two snapshots with identical content hashes.
  - AC3 — Publishing is governed by the project setting `publish_min_role`, which defaults to `editor`: `owner`, `admin`, and `editor` may publish unless the setting is raised to `admin`; `commenter`/`viewer` always receive 403. Changing the setting requires `admin`.
  - AC6 — Changing `publish_min_role` is recorded in the audit log (FR-TEN-07).
  - AC4 — Version numbers are unique per project and monotonically increasing among `building` and `ready` snapshots, enforced by a partial unique index that excludes `failed` rows. A `failed` snapshot does not reserve its version: re-publishing the same version after a failure creates a new snapshot. Failed rows hold no files and are kept, with their validation report, as the record of the attempt.
  - AC5 — A failed build leaves no partially visible snapshot.
  - AC7 — The build reads the draft through one `REPEATABLE READ` transaction and records its `source_seq`. Commands committed while the build runs never appear in the snapshot (verified by a concurrency test that edits during the build).

#### FR-SNAP-02 — Snapshot list and retrieval
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SNAP-01
- **Requirement:** List snapshots with metadata and status; view a snapshot's content read-only in the editor; download the snapshot as a zip of the published file layout (§6.3).

  `GET /api/v1/projects/{id}/snapshots` lists a project's snapshots newest first, by their IDs, which follow the order in which they were published, cursor-paged (FR-API-04), each with its metadata as one snapshot's is read: its version, its note, its status, and, as its status has them, its failure code, its content hash, its schema version, and its entity counts, who published it and when, with the publisher's display name as it is now, which none of its files holds (§6.2), and which a snapshot whose publisher's account is deleted has none of, so that a client shows a former member. `status` lists the snapshots of one status alone, as `ready` for the project's releases, so that the newest release is the first of `status=ready` (§7.5). Listing needs `snapshot:read`. The download is the export of FR-SYNC-01 without `schema`.

  The read-only view is a page of the editor for one release, which reads that release's files and nothing of the draft: its boards, each listing its nodes in the script view's order (FR-TEXT-04 AC2), but for those that its entry node does not reach, which it lists by ID, since a release's files hold no time of creation, with their texts, choices, conditions, and scripts, its variables, its component types and components, and its project's entry and signals. It draws no canvas, has no control that changes anything, and offers neither the undo nor the redo of the draft, so that it cannot emit a command.
- **Acceptance criteria:** AC1 — The zip contents match byte-for-byte what the addon pulls for the same snapshot and schema version. AC2 — Read-only viewing cannot emit any command.

#### FR-SNAP-03 — Deterministic build
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SNAP-01, FR-DATA-04
- **Requirement:** Snapshot export is byte-deterministic: identical content and schema version always yield identical bytes, independent of row order, server, or time (§6.2).
- **Acceptance criteria:**
  - AC1 — Building the same snapshot twice on two servers produces identical SHA-256 per file.
  - AC2 — A project imported from its own export produces an export identical to the original except for IDs explicitly remapped during import.
  - AC3 — No timestamps or machine-specific values appear in content files; they exist only in the manifest's metadata block.

#### FR-SNAP-04 — Entity-level diff
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SNAP-01
- **Requirement:** A diff service comparing two snapshots, or a snapshot and the current draft, producing a structured result: per entity type, lists of added, removed, and modified entities with changed field names, old and new values for scalar fields, and a text diff for rich text. Grouped by board. Summary counts included.

  §7.4 says what the diff compares and how it classifies each change, and `/schema/diff-corpus/README.md` specifies it whole: the fields of each kind of entity, the values that a change shows, a rich text's plain texts and their word-level diff, of runs of white space and of other characters as tokens, by Myers's algorithm, as that README's steps make it, an expression's sources and whether what it names changed, how the changes are grouped and ordered, and what the summary counts. An added or removed entity is named by what identifies it, and lists no fields. Both sides are compared at one version of the published format.
- **Acceptance criteria:**
  - AC1 — A renamed variable appears as `modified` with field `key`, not as add+remove.
  - AC2 — A node moved between boards appears as `moved` with source and target board, not as add+remove.
  - AC3 — Diff of two 5,000-entity snapshots completes in <2 s server-side.
  - AC4 — The same diff structure is consumed by the web UI and produced locally by the Godot addon (one documented schema). The diff algorithm is specified as data in a shared corpus (`/schema/diff-corpus`: pairs of published file sets with their expected diff), which both the Go service and the GDScript implementation must pass.

#### FR-SNAP-05 — Restore draft from a snapshot
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-SNAP-04
- **Requirement:** Replace the draft's content with a snapshot's content as a reviewable, single, undoable operation, preserving entity IDs where they still match.

  **What it replaces.** The draft is left with what the published format holds of the snapshot (§6): its boards, their nodes, outputs, and connections, their texts and expressions, the variables, the components, the component types that a component of the snapshot is of, with their definitions, and the project's entry. So a snapshot built of the restored draft would hold what the restored one does, but for the project's name and slug, which name the project and not its story, and which stay the draft's. An entity that the draft still has, in its trash or not, is changed where it differs and keeps its ID; one that the snapshot lacks goes to the project's trash, as deleting it puts it there, and is restored from there as any other; and one that the trash was purged of since is added again under its own ID, at the end of the top level of its list, unless another entity has the ID by now, in this project or in another, which keeps it (§5.2), and then under a new one, by which everything of the snapshot that names it names it: restoring from that snapshot again adds it under another new one, and puts the earlier one in the trash, as the diff shows. What is added again starts at a revision past every one that it had before the purge, so that an undo or an offline edit from before it is refused as a conflict (FR-EDIT-08), rather than applied to what was restored. A board that goes to the trash with a slug that a board of the snapshot has is given another there, and a component type that no component is of goes to the trash where a type of the snapshot has its key, though the diff, which lists no such type, does not show it.

  **What it keeps.** What the published format does not hold stays as the draft has it: the comments and the annotations (AC3), the folders and what is in each, the order of the boards, the variables, and the components, the colours, the sizes of nodes, the descriptions of boards and components, the icons of component types, the mutes, the quests, until a snapshot holds them (FR-QUEST-03), and, but for one whose key the snapshot needs, the component types that no component is of. A comment is in the trash while its target is, and an annotation while its board is, as after any deletion, and comes back with it. An expression in the trash, or that goes there, keeps its source, which a rename would rewrite (FR-VAR-03): once it is restored from there, it names what has the key by then, or does not compile, which validation finds.

  **The preview.** The command `draft.restore`, of `POST /api/v1/projects/{id}/commands`, takes the snapshot's ID and `draft_hash`, the content hash of the draft that the user was shown a diff of: that of FR-SYNC-02 from the draft into the snapshot, whose `from.contentHash` it is. A draft whose content has another hash by the time that the command applies is refused with 409 `draft_changed`, applying nothing, so that nothing that the user did not see is replaced (AC1); a change of what no snapshot holds, as a comment, changes no hash. The draft's files stand in for what no release may hold (§7.8), an expression that does not compile and a reference to something in the trash, as an element's speaker, a mention in its text, or a jumper's target, so the diff does not show what the restoration replaces of that, which the page says. The web app shows the diff on a page of its own, which a ready release's *Restore* opens, and sends the command once the user confirms it there; where the draft has changed meanwhile, it shows the diff anew and asks again. It keeps no restoration in the queue of offline edits (FR-OFF-03), as the draft that it would be sent to later is another.

  **The undo.** The restoration is one command, so one batch of the operation log and one step of the user's undo (AC2). Its undo is one command too, `draft.revert`, which names the restoration: what the restoration replaced is kept with the project (`draft_restoration`, §5.3), rather than in the undo, which would not fit in a request, for as long as the operation log keeps the restoration (FR-GDPR-03). It expects the revision of every entity that the restoration changed, as any undo does (FR-EDIT-08), so it is refused once somebody else has changed any of them, which the page says, and is undone, the redo, by a `draft.revert` of its own. An undo is refused with an explanation once the log was compacted past the restoration, or the trash purged of something that the restoration changed, even of what was in the trash before it, as a component whose type's definitions it changed, or another entity has a key, or a board's slug, that it would give back to something outside the trash, or a branch's outputs have changed so that it would leave the branch two elses, or an else and no conditional output (FR-EDIT-04). The web app says why in the user's language, and, but for a key or a slug, that the draft can still be restored from a release. A board in the trash gives way to one outside it that has its slug, and is given another there: so does a board that the restoration added again, which the undo puts in the trash, where another board had its slug before the restoration, or has it by then. The web app has the undo of a restoration that was answered, as of any batch (FR-EDIT-08), so where no answer came, it says that the draft may have been restored all the same, and that its undo would not take that back.

  **Limits.** The undo names the revision of every entity that the restoration changed, so a restoration that changes more of them than fit in an undo (FR-API-03), about 79,000, many times the sizes that §9.1 documents, is refused with `undo_too_large`, and cannot be sent in parts. An undo that names more than about 55,000 may not fit in what a browser stores for a tab, and is then gone once the tab is reloaded (FR-EDIT-08). A snapshot of an imported project may hold what the published format allows and the draft does not, as a board's name of more than 100 characters, a text of more than 100,000 (FR-TEXT-01), or a NUL character: its restoration is refused with 422 `validation_failed`, applying nothing. It may also name a cover or a component's image that the project does not have, as one imported without its assets (FR-DATA-01): the restoration leaves that image out, though the diff lists it, before the restoration and after it, which the page says.

  **Who.** Both commands need the role of §5.6, "Restore draft from snapshot", an owner's or an admin's, of an API token `project:write`, and a project that is not archived. A snapshot that is `building` or `failed` is refused with 409 `snapshot_not_ready`, and one of a newer version that the server's cannot express with 409 `schema_unrepresentable`, as its diff is (FR-SYNC-02).
- **Acceptance criteria:** AC1 — A diff preview is shown and must be confirmed. AC2 — The operation is one entry in the operation log and is undoable. AC3 — Comments and canvas annotations are preserved where their targets survive.

#### FR-SNAP-06 — Retention
- **Priority:** Should · **Phase:** SaaS · **Depends on:** FR-SNAP-01, FR-ENT-01
- **Requirement:** Plan-based limits on retained snapshots per project; pinned snapshots and the latest N are never pruned; pruning is announced in the UI before it happens.
- **Acceptance criteria:** AC1 — Self-hosted default retains everything. AC2 — A snapshot referenced by any pin is never pruned.

---

### 4.14 Sync between server and game (FR-SYNC)

#### FR-SYNC-01 — Export endpoint
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SNAP-02, FR-API-01
- **Requirement:** `GET /api/v1/projects/{id}/snapshots/{snapshotId}/export?schema={n}` returns the published file set as a zip rendered at the requested schema version. The server declares its supported schema range; an unsupported request returns 409 with the supported range. The draft is exposed at a distinct endpoint `.../draft/export`, always marked as draft.

  The zip holds a member of each file of the published layout at its path, in the order of their paths, compressed, with no member of a directory, so that the path rules of a pull (§7.5) take every member, and with one fixed modification time, so that a release of the server always makes the same zip of the same files, which another release may compress otherwise, so that a client compares the files, by the manifest's hashes, and not the zip's bytes. Without `schema`, a snapshot's files are those that its build stored, byte for byte, at its own version, as its `schema_version` names it (AC1); with it, they are rendered at that version, down to an older one by each version's renderer and up to a newer one by each version's migration, one version at a time, and they validate against it (AC2), with the manifest's hashes and content hash those of the files at that version (§6.4). An export at a newer version stores nothing, so it records nothing in the project's migration log, which is of the migrations of stored content (FR-DATA-03). A snapshot that is `building` or `failed` has no files, and its export is answered with 409 `snapshot_not_ready`, whose `details.status` is its status, so that a client waits for a build that has not ended and gives up on a failed one. A version that the server does not read is answered with 409 `schema_unsupported`, whose `details.min` and `details.max` are the range that `/version` declares (AC3), before anything is read; an older version that cannot express what the files hold, with 409 `schema_unrepresentable`, whose `details.schema` is the version asked for and `details.constructs` lists each construct, its file, its entity, its field, and why (§6.4). The draft's export takes `schema` too, of the files that the serializer writes of the draft as it is, read as of one moment, which its manifest marks as the draft's (§7.8): the channel `draft`, the draft's content hash, and the moment of the export as `pulledAt`; and what the draft holds that no release may it stands in for (§7.8), so that the export of a draft that validation would refuse to publish is never refused for it. Both exports count in the rate limit of exports (FR-API-04).
- **Acceptance criteria:**
  - AC1 — Omitting `schema` returns the snapshot's native schema version.
  - AC2 — Requesting an older supported version applies down-migrations and still validates against that version's JSON Schema.
  - AC3 — Requesting an unsupported version returns 409 `schema_unsupported` with `min` and `max`.
  - AC4 — Exporting a `ready` snapshot requires `snapshot:read`, which `project:read` implies. The draft export requires `project:read`, so a token holding only `snapshot:read` receives 403 `insufficient_scope` (FR-AUTH-04).

#### FR-SYNC-02 — Diff endpoint for clients
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SNAP-04
- **Requirement:** `POST /api/v1/projects/{id}/diff` accepting `{from: snapshotId | "draft", to: snapshotId | "draft"}` and returning the structured diff of FR-SNAP-04, sized for display (with truncation markers and counts when very large). This endpoint serves the web UI, CI, and third-party clients. The Godot addon does not depend on it: it computes diffs locally from files (§7.5), so diffing works offline and after draft pulls.

  `from` and `to` are any of the project's `ready` snapshots, in either order, or one of the two is `draft`, the project's draft as it is now, read with the snapshot as of one moment, as the draft's export reads it (FR-SYNC-01), and named as the draft, with its content hash: its files are the export's, which stand in for what no release may hold (§7.8), so that the diff into the draft shows what a draft pull would bring in, as the Godot addon's diff of the pulled files does, and the diff from the draft into a snapshot what restoring the draft from it changes (FR-SNAP-05). Both are compared at the version of the published format that the server writes, which the diff names, and a snapshot is named by its ID and version. A diff of two snapshots needs `snapshot:read`, and one of the draft `project:read` too (FR-AUTH-04), so that a token that holds `snapshot:read` alone is answered with 403 `insufficient_scope`, a refusal that the audit log records as a route's refusal of a token is (FR-TEN-07). A snapshot that the project does not have is answered with 404 `not_found`, and one that is `building` or `failed`, which has no files, with 409 `snapshot_not_ready`, whose `details.status` is its status; one stored at a newer version than the server writes, as only a server that reads both holds, whose content the server's version cannot express, with 409 `schema_unrepresentable`, as an export at that version is (FR-SYNC-01). The answer lists at most `limit` changes, 1,000 unless the request asks for up to 5,000, and at most 8 MiB of them, in the diff's order, the project's variables, component types, attribute definitions, and components, then each board's changes: every change after the first that does not fit is left out, which `truncated` and the project's and each board's `omitted` count, and every board, the project's and each board's own fields, and the summary, which counts every change, are kept (AC2). It reads, but is a POST, as the clipboard's copy is, and counts in the rate limit of writes (FR-API-04).
- **Acceptance criteria:** AC1 — A client can request a diff from its locally pinned snapshot even if that snapshot is older than the latest. AC2 — Truncation never hides the summary counts.

#### FR-SYNC-03 — Pull is always explicit
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-02
- **Requirement:** No component ever writes narrative data into a game project without a human action in that session. The addon may *check* for updates (read-only metadata) automatically if the user enables it; it must never download or apply content automatically. There is no watch mode, no auto-apply, and no "apply on open". The automatic check is off until the developer turns it on, in their own editor settings (`storycreep/check_for_updates`, §8.3), so that a game's repository turns it on for no one. It then runs when the editor opens the project and whenever the editor regains focus, at most once every 15 minutes, and reads the newest release of the connection's project alone (§7.5 step 1), with that project's token. The Releases tab says how the files stand against it, as "Release 1.4.0 available — currently pinned to 1.3.0", and a check that finds a release that the files do not hold says so in the Output panel too, once for each release. A check that fails is shown and not tried again: no automatic check follows until the developer checks by hand or the connection changes.
- **Acceptance criteria:**
  - AC1 — A test harness that opens the Godot editor with a newer release available verifies that no file under `res://storycreep/` changes.
  - AC2 — Update checking is off by default and, when enabled, performs only metadata requests.
  - AC3 — Applying changes requires a confirmation that names the target version.

#### FR-SYNC-04 — Local modification detection
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SYNC-01, FR-GODOT-01
- **Requirement:** The manifest records a SHA-256 per pulled file. Before applying, the addon re-hashes local files; any that differ are listed as "locally modified — will be overwritten", and the user must confirm. An option exports the local versions to a backup folder before overwriting.

  The addon re-hashes the files in `res://storycreep/` against the manifest's `files` map as *Review changes* shows a release (§7.5 step 3), whenever the project's files change while the review is shown, and again as the apply starts. It lists each file that would be overwritten, by its path and what changed: a file of the map whose bytes differ, or cannot be read, which the apply overwrites, or removes where the target does not write it, a file of the map that is gone, which the target writes again, and a file at a path that the target writes that the map does not list, as one written by hand before the first pull, or every such file where the manifest cannot be read. The manifest itself, which every apply writes, and every file that the target does not write and the map does not list, as `connection.json`, are never listed, since no apply touches them (§7.5). The user's confirmation covers the files that the user was shown: the apply re-hashes them before it writes anything, and refuses one that the user did not confirm, or whose files, or manifest, changed since, which the user then reviews and confirms again. The backup, on by default, copies each listed file that exists, as it is before the apply, at its path, to `user://storycreep/backup/<timestamp>/`, the time of the backup in UTC, as `20261203T143005Z`, or the next free name of that second, as `20261203T143005Z-2`, since two checkouts of one game share `user://` (§7.5); the apply names the backup by its path as the system shows it, and a backup that fails refuses the apply. The addon never removes a backup.
- **Acceptance criteria:**
  - AC1 — Editing one byte of a pulled board file causes it to be listed as locally modified.
  - AC2 — Applying without confirmation is impossible when modifications exist.
  - AC3 — With backup enabled, the pre-apply contents are written to `user://storycreep/backup/{timestamp}/` and the path is shown.

#### FR-SYNC-05 — Pinning and rollback
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SYNC-04, FR-SYNC-08
- **Requirement:** The manifest records the pinned snapshot ID and version. The addon lists previously pulled versions and can roll back to any of them through the same diff-and-confirm flow, using the local cache when present and re-fetching from the server when not. Rollback updates the pin. The diff is computed locally (§7.5), so a warm-cache rollback needs no server at all.

  *Roll back to…*, in the Releases tab (§8.2), lists the releases of the connection's project that the local version index records (`user://storycreep/index.jsonl`, §6.3, §7.5 step 7), each once, those applied last first, but the one that the files pin, as its menu opens, without the network: the versions that this computer pulled, which another checkout of the game shares. The one picked is reviewed as *Review changes* reviews a release: where the cache holds it whole, at a version of the published format that the addon reads, at that version, without any request, so that a warm-cache rollback reaches no instance; and otherwise negotiated and downloaded (§7.5 steps 2 and 3). With neither the cache nor the network, the tab says so, and nothing changes. Its diff is the Changes tab's, and its Apply changes dialog names it as a rollback, as "Roll back to release 1.3.0".
- **Acceptance criteria:**
  - AC1 — Rollback with a warm cache completes with the network unreachable, including showing the diff and enabling Apply.
  - AC2 — Rollback shows a diff describing the reverse change before applying.
  - AC3 — After rollback, the manifest's pin, file hashes, and on-disk content are mutually consistent (verified by `Validate`, FR-GODOT-04).

#### FR-SYNC-06 — Draft pulls
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SYNC-01, FR-SYNC-03
- **Requirement:** A clearly separated "Pull working draft" action stamps the manifest with `channel: "draft"`, the draft's content hash, and a pull timestamp. Draft content cannot be pinned. The runtime logs a warning once per run when loaded data is from a draft, and exposes `is_draft` so games can show a debug badge.

  *Pull working draft*, in the Releases tab, apart from the releases' actions and in the editor's warning colour (§8.2), negotiates the version of the published format (§7.5 step 2) and downloads the connection's project's draft as it is now (`GET /api/v1/projects/{id}/draft/export?schema=n`, FR-SYNC-01), which needs a token of `project:read`, into the snapshot cache, which keeps one draft of each project, at `user://storycreep/cache/{projectId}/draft/`, which the next draft pull replaces and *Clear cache* removes, and which is neither counted nor pruned as a release (FR-SYNC-08). It is reviewed and applied through the flow of a release, but for its Apply changes dialog, which is the draft's own: its title and its button name the working draft, and a line above its text, in the warning colour, names the project and when the draft was exported (AC1). The local version index does not record a draft, which no rollback can fetch again as it was. `Pin` is the Status tab's action that writes the release that the files hold as the policy pin of `connection.json` (§7.6), disabled while the manifest's channel is `draft` (AC2). While the files are the draft, the dock shows so above its tabs, in the warning colour, with the project and when the draft was exported, until a release is applied over it (AC4). *Repair* does not re-pull a draft, which no instance gives again as it was: it says to pull the working draft again, or to apply a release (FR-GODOT-04).
- **Acceptance criteria:**
  - AC1 — The draft action is visually distinct and requires its own confirmation naming the project and timestamp.
  - AC2 — `Pin` is disabled while the manifest channel is `draft`.
  - AC3 — The runtime emits exactly one warning per load for draft data.
  - AC4 — The addon surfaces a persistent indicator while a draft is applied.

#### FR-SYNC-07 — Schema mismatch handling
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SYNC-01, FR-DATA-03
- **Requirement:** The addon declares the schema range it supports and requests the highest mutually supported version. If none exists, it refuses to pull and explains whether the addon or the server must be upgraded. The runtime refuses to load data outside its supported range with a precise error rather than failing partway.

  The addon reads the instance's range at `GET /version` (`published_schema`), which every client reads without a token, as each review starts, but a rollback that the cache holds, which reaches no instance (FR-SYNC-05), and negotiates as §6.4 says, before anything is downloaded; where the two read no version in common, it names the side to update, with both ranges, and writes nothing, neither into the game nor into the snapshot cache (AC1, AC2). Where the game's files are at another version than the negotiated one, the review fetches the release that they pin at the negotiated version too, from the cache or the instance, which the Changes tab diffs with the target; where that cannot be had, the file-level comparison of §7.5 step 4 stands in for the diff (AC4).
- **Acceptance criteria:**
  - AC1 — Server-newer: the addon shows "update the addon" with both version ranges and performs no write.
  - AC2 — Server-older: the addon pulls at the older version if supported, otherwise shows "update the server".
  - AC3 — The runtime loading an out-of-range manifest emits one `runtime_error` with code `schema_unsupported` and loads nothing.
  - AC4 — Upgrade test: local files are at schema version 1, and the server and addon both support 1–2. Pulling the next release applies it at version 2, and the diff shown is the entity diff between the local snapshot rendered at version 2 and the target. After the server drops version 1, the same project still pulls normally.

#### FR-SYNC-08 — Local snapshot cache
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-SYNC-01
- **Requirement:** Pulled snapshots are cached outside the game's source tree at `user://storycreep/cache/{projectId}/{snapshotId}/`, with a configurable retention count (default 10) and an explicit "clear cache" action. The cache is never required for the game to run; it exists for diffing and offline rollback.

  *Review changes* fetches a release into the cache (§7.5 step 3), at the version of the published format that the pull asks for, unless the cache holds it whole at that version already. A release is kept only once its archive passed every check, unpacked into a directory of its project's that is renamed into place once every file is there, so that an entry is there whole or not at all, beside its record, `cache.json`, of when it was fetched. A lookup re-hashes an entry's files against its manifest, and an entry that is not whole, or is of another version, is fetched again in its place. The retention count is the developer's, in their editor settings (§8.3), from 1 to 100, and counts each project's releases: after each fetch, the addon removes the project's releases beyond it, and, when the developer changes it, every project's, those fetched longest ago first, but never the release that the checkout's manifest pins, nor the one whose review is shown. Godot keys `user://` by the project's name, so two checkouts of one game share the cache, and a checkout's pruning keeps its own pin. *Clear cache*, in the dock's Status tab (§8.2), removes every release of every project, unless the editor's own fetch into the cache runs; nothing of the game changes, and the runtime never reads the cache.
- **Acceptance criteria:** AC1 — Deleting the cache does not affect the game or the applied data. AC2 — Cache retention prunes oldest-first and never prunes the currently pinned snapshot.

#### FR-SYNC-09 — Push from Godot
- **Priority:** Won't (MVP) · **Phase:** Later · **Depends on:** FR-SYNC-05, FR-API-03
- **Requirement:** If implemented, pushing from Godot is opt-in per project, limited to text fields and node metadata (never structure or logic), requires a `project:write` token, and performs per-entity revision checks so a changed server entity rejects the push with a conflict report. See ADR-025 for why this is deferred.
- **Acceptance criteria:** AC1 — A push against a stale revision is rejected entirely (no partial apply). AC2 — Pushes appear in the operation log and audit log attributed to the token's owner.

---

### 4.15 Godot addon (FR-GODOT)

#### FR-GODOT-01 — Installation and connection
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-AUTH-04, FR-API-01
- **Requirement:** The addon installs by copying `addons/storycreep/` (zip from GitHub releases or the Asset Library) and enabling the plugin. Connection settings: instance URL and project ID stored in `res://storycreep/connection.json` (committed, no secrets); the API token is stored in Godot's `EditorSettings`, which is per developer and never in the project. `EditorSettings` is shared by every Godot project on the machine, so tokens are keyed by instance and project rather than stored under one global key: `storycreep/tokens/<instance key>/<project ID>`, with an optional workspace-wide fallback `storycreep/tokens/<instance key>/default`. The instance key is the lowercase hex SHA-256 of the normalised origin (scheme, lowercase host, explicit port). The addon looks up the token for the `connection.json` of the open project, project key first, then the fallback, as each request starts, and sends it to that instance alone. Per-project storage (`set_project_metadata`) is not used, because it writes under `res://.godot/`. The instance URL is the address that the instance is served at, of a scheme, a host, and a port, with no path, no user name or password, and no query, as `STORYCREEP_PUBLIC_URL` is. The dock shows connection status, and the authenticated user and workspace, which `GET /api/v1/auth/whoami`, the project, and its workspace give. HTTPS validates the instance's certificate against the authorities that Godot trusts. Plain HTTP is allowed to a private address, loopback, private, or link-local (127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, `::1`, `fc00::/7`, `fe80::/10`), with a warning; to any other address only once the developer opts in for that instance, in their editor settings (§8.3), which a game's repository cannot do for anyone who clones it. The addon resolves the host itself and connects only to the addresses that it checked. No request follows a redirect, which would carry the token elsewhere, and none is made but on the developer's action, or by the check for updates that the developer turns on (FR-SYNC-03), nor tried again when it fails.
- **Acceptance criteria:**
  - AC1 — A test asserts no file written inside `res://` ever contains the token string.
  - AC2 — With a missing or invalid token, the dock shows an actionable error and no network retries loop.
  - AC3 — Connecting to both a self-hosted instance (plain HTTP on a LAN, which the private-address rule allows, with a warning) and a hosted instance (HTTPS) works.
  - AC4 — The addon works on Windows (x64 and ARM64), macOS (Apple Silicon and Intel), and Linux.
  - AC5 — With two game projects connected to different projects (or different instances) on one machine, each uses its own token. Switching between them in the editor never sends one project's token to the other's instance or project.

#### FR-GODOT-02 — Projects and releases browser
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-01, FR-SNAP-02
- **Requirement:** A dock listing the workspaces and projects the token can access, and for the selected project its releases with version, date, author, note, and entity counts, plus the current local pin and whether an update exists. The workspaces and projects are read with the token of the connection that the dock shows, its project's own or else its instance's (FR-GODOT-01), and a project's releases with that project's own token, so that no project's token is sent for another's. The releases are listed newest first, a page at a time, with older ones on request, and an author whose account is deleted is shown as a former member. *Use this project* makes a listed project the connection's, writing it and its workspace to `res://storycreep/connection.json`. The local pin is the manifest's snapshot (§7.6): a release, by its version, or the working draft. An update exists when the newest release is not the files': it is newer than the pinned release, or the files are the draft, another project's, or none yet. Every request is asynchronous, and none is made but on the developer's action or by the check of FR-SYNC-03.
- **Acceptance criteria:** AC1 — Listing works with a project-scoped token that can see exactly one project. AC2 — The dock remains responsive (no editor freeze) during network calls; all requests are asynchronous with a visible cancel.

#### FR-GODOT-03 — Diff and apply
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-02, FR-SNAP-04, FR-SYNC-04, FR-SYNC-08
- **Requirement:** "Review changes" fetches the selected version into the local cache (if it is not already there) and computes the entity-level diff locally between the files in `res://storycreep/` and the cached target (§7.5). The diff is rendered grouped by board: added/removed/modified nodes with titles, changed text (inline word-level diff), changed or added choices and conditions, variable additions/removals/type changes, component changes, and a locally-modified-files section. "Apply" uses the planned, all-or-nothing procedure in §7.5, writes the manifest last, and triggers a filesystem rescan. Every path in a downloaded archive is checked against the path rules in §7.5 before anything is kept.

  The diff is computed on a thread of its own, of the game's files as they are, and again whenever they change, but once the user cancels it, not until they review the target again; a game that holds no files yet is compared with none, so every entity of the target is added. It is displayed once the Changes tab has shown it while the tab is visible, and a diff computed again, as after the game's files changed, or one of another target, must be displayed again (AC2). A diff that cannot be computed, as of a game's file that is not JSON, or of another version of the format than the target's, names the file and why, and is never displayed, so Apply stays disabled until it can be computed, or until the labelled fallback of §7.5 or the repair of FR-GODOT-04 takes its place. AC4's two `large` snapshots are a project of that fixture's counts (§9.1), which the addon's tests build since the fixture itself is built through the server, with about 2,000 changes between them.
- **Acceptance criteria:**
  - AC1 — Fault injection at every apply step (failed write, failed rename, a target file locked on Windows, disk full, and the process killed) always ends with `res://storycreep/` byte-identical to either the pre-apply or the post-apply state. A kill is recovered at the next addon start. The kill points include between the two renames of every swap, during recovery itself, and after the commit point while `.apply/` is partly deleted, which must recover to the post-apply state without attempting a rollback. The guarantee covers process failures. After an operating-system crash or power loss it is limited as §7.5 states, and the test suite asserts only that an inconsistent result is detected by `Validate` and blocks until repaired.
  - AC2 — Apply is disabled until the diff has been displayed at least once for that target version.
  - AC3 — After apply, `storycreep.json` hashes match the files on disk.
  - AC4 — The diff view handles a 2,000-change diff without freezing the editor (virtualised list). The local diff of two `large` snapshots runs off the main thread and completes in <5 s on the reference desktop.
  - AC5 — An archive containing `../x.gd`, an absolute path, a backslash, a reserved device name such as `boards/con.json`, or an unknown top-level path is refused before any file is written, and the offending path is named.
  - AC6 — Apply never deletes `connection.json` or any file that is not in the current manifest's `files` map (a fixture places unmanaged files in `res://storycreep/` and asserts they survive).
  - AC7 — The GDScript diff passes the shared diff corpus (`/schema/diff-corpus`) with output identical to the Go diff service.
  - AC8 — Two checkouts of the same game (same project name, different folders) are open on one machine, and one is killed mid-apply. Starting the other runs no recovery and changes none of its files. The killed checkout still recovers at its next start.

#### FR-GODOT-04 — Validate and repair
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-03
- **Requirement:** A "Validate" action checks: manifest hashes vs. files, JSON Schema validity, schema version support, resolvable cross-file references, and the Godot export filter configuration (warning if `res://storycreep/*.json` would be excluded from exported builds). Offers "re-pull pinned version" as the repair action.

  *Validate*, in the dock's Status tab (§8.2), runs on a thread of its own, with Cancel, and changes nothing. Its errors are: an apply that waits for its recovery (§7.5), which leaves the files unchecked; a file of the manifest's `files` map that is missing, cannot be read, or is not of its hash, as one changed by hand or cut short (AC1), a link or a folder where one belongs, a path of the map that the path rules of a pull refuse (§7.5), and a snapshot's `contentHash` that is not that of its `files` map (§7.3); a manifest, or a JSON file of the map, that is not JSON as §6.4 says every version's files are, `null` among it, or that the JSON Schema of the manifest's version refuses, and a manifest that a pull does not read; a manifest of a version that the addon does not read, or whose `astVersion` is newer than its language; a value of `type`, `kind`, or `op` that the format does not have, and a `call` of a function that the language does not have (§7.9); the checks across the files that `schema/published/README.md` gives *Validate*, every `file` of the `boards` index in `files` among them; and a policy pin of `connection.json` (§7.6) that the files are not, as another release, the working draft, or none, or that names no version, or that cannot be read, as of a file that names `pinnedVersion` but is not JSON, as one that a merge left conflict markers in. Each names its file. Its warnings, which fail nothing, are the files in `res://storycreep/` that the map does not list ("unmanaged", §7.5), and each export preset that would leave a JSON file of the snapshot out of its game, named, with the include filter, or the exclude filter's pattern, to change (AC2), read as Godot's exporter reads the preset. *Repair* re-pulls the release that the manifest pins: from the cache, or else downloaded with the connection's token, of the files' project, at the manifest's version of the format where the addon reads it, and applied through the apply of §7.5, after a dialog that names the release and lists the files that it overwrites, which it backs up, on at first (§7.7); *Validate* then runs again (AC3). Where an apply waits for its recovery, *Repair* first sets its `.apply/` aside, as §7.5 says; an `.apply/` that is there while no recovery waits, as of an apply that another editor runs, refuses *Repair* as it refuses an apply, and the dock runs its recovery. A manifest that is missing or cannot be read, or that pins the working draft, has no pin that *Repair* re-pulls, and the dock says what to do instead: restore it from version control, or review and apply a release.
- **Acceptance criteria:**
  - AC1 — A corrupted or truncated board file is detected and reported with the file name.
  - AC2 — A project whose export preset excludes JSON produces an explicit warning naming the preset.
  - AC3 — Repair restores the pinned version and passes validation afterwards.

#### FR-GODOT-05 — Runtime loader
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-03
- **Requirement:** A GDScript runtime that loads `res://storycreep/storycreep.json`, lazily loads board files on first use, caches parsed boards, and works in exported builds (including when resources are packed). Board IDs and slugs are resolved to files through the manifest's `boards` index (§6.5). Memory and load time scale with used boards, not project size.

  `StorycreepProject.load` reads the manifest and the project's four files, and nothing else; a board's file is read the first time that `get_board` asks for the board, by its ID or its slug, and kept, and so is the error of a board's file that does not load, which is not read again (§8.4.1). Each file is checked as it is read, for what the runtime runs on, and its numbers are read as the doubles nearest them and typed by their declarations (§5.8.9): that it is JSON as the files of every version are (§6.4), without a number of a power of 10 beyond ±400, which the server never writes, its version, each value that the runtime reads, of its type, each `kind`, `type`, and `op` of the format, and each `call` of a built-in (§7.9), and, within the file, the references that the runtime follows, as a connection's nodes and port, a branch's outputs, and a reference to a variable or a component, and the IDs and keys that it finds an entity by, each there once. A file's hash, the manifest's counts, an AST's types, and the references and agreements across files that the runtime does not follow are `Validate`'s and the server's (FR-GODOT-04): a file changed by hand loads where it passes these checks, and `Validate` names it. A reference from one board to another, as a jumper's node, is the flow's to report as it follows it (§5.8.5). What the project returns is read-only, but the values of keys that the format does not define, which the runtime ignores (§7.9). A load that fails loads nothing, and `StorycreepRuntime.load_project` reports it with one `runtime_error` (§7.9). AC2 is verified by a game run from a pack, as an exported game runs, which reads what the editor reads, and by a loader that uses nothing that differs between the editor's, a debug, and a release build; the strict mode's default, `OS.is_debug_build()` (§8.4.2), is the one difference that the runtime makes between them.
- **Acceptance criteria:**
  - AC1 — Loading a 5,000-node, 40-board project loads only the manifest and project-level files until a board is entered; manifest load <100 ms on a mid-range Android device.
  - AC2 — The runtime works identically in the editor, in a debug export, and in a release export.
  - AC3 — No `res://` write occurs at runtime.
  - AC4 — Following a jumper into a board not yet loaded opens exactly one board file, the target's (asserted by instrumenting file access). `list_boards()` opens no board file.

#### FR-GODOT-06 — Runtime flow API
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-05, FR-EXPR-03
- **Requirement:** The runtime API in §8.4: start the flow, expose current node text (plain and BBCode) and speaker, expose available choices honouring conditions, select a choice, advance, evaluate branches, follow jumpers, apply scripts, read/write variables and attributes, track visit counts, and emit signals for every significant event.

  The flow runs as §5.8.5 says, scenario for scenario of the conformance suite (§8.6), as the Go reference runtime and play mode run it, and its expressions are evaluated from their ASTs (§5.8.8), with the numeric and string semantics of §5.8.9: a number's decimal read as the double nearest it, as a published file's numbers are too (FR-GODOT-05), and a double written as its shortest decimal, each by the runtime's own conversions, and strings cased and trimmed by the pinned Unicode tables, which the addon carries. A board's file is read as the flow first needs the board, and one that does not load is reported as the flow needs it, as §5.8.5 says. `get_choices_debug()` lists the hidden choices with their failing conditions in every build: strict mode's default is the runtime's one difference between builds (FR-GODOT-05). `load_state()` takes a state saved against the loaded snapshot or another of its project, by FR-GODOT-07's rules (§8.5).
- **Acceptance criteria:**
  - AC1 — The conformance suite (FR-PLAY-06) passes in headless Godot for all supported versions in CI.
  - AC2 — Every signal in §8.4.3 is emitted with the documented payload, verified by unit tests.
  - AC3 — Choices whose conditions are false are absent from `get_choices()`; a debug flag returns them with reasons.
  - AC4 — Evaluation of a 100-node walkthrough performs no allocation-heavy parsing (no expression text parsed at runtime).
  - AC5 — Fixture: global `trust` and board B's `trust` both exist. `get_variable("trust")` reads the global, `get_variable("trust", "<board B slug>")` reads board B's, and a write to either emits `variable_changed` carrying that variable's ID and board ID. After the global is renamed in a new snapshot, lookups by its ID still work, and `get_variable("trust")` then reaches no variable and emits `unknown_variable`.

#### FR-GODOT-07 — Save/load narrative state
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-06
- **Requirement:** `save_state()` returns a plain `Dictionary` (JSON-serialisable) containing state version, project ID, snapshot ID, schema version, variable values by ID, runtime attribute values, visit counts, and the current cursor. `load_state()` validates and migrates: unknown entities are dropped and reported, missing entities get defaults, and an invalid cursor produces a documented fallback. It takes a state saved against any snapshot of the project, a release or a draft, by §8.5's rules, which the Go reference runtime and play mode's engine follow too, so that the conformance suite's scenarios of a state saved against another snapshot run in all three (§8.6).
- **Acceptance criteria:**
  - AC1 — A state saved against snapshot A loads against snapshot B with a report listing dropped and defaulted entries; no crash and no silent data change.
  - AC2 — The state format is documented and versioned independently of the project schema.
  - AC3 — Round-trip save → load → save produces identical dictionaries, also when the state passes through `JSON.stringify` and `JSON.parse_string` between save and load (where every number comes back as a float). Integer values are restored as `int` by declared type (§5.8.9).
  - AC4 — The game can store the dictionary with any serialisation it likes; the runtime does no file I/O of its own.

#### FR-GODOT-08 — Error handling and diagnostics
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-06
- **Requirement:** Runtime problems (missing target, failed expression, division by zero, unregistered host function, unknown variable in an API call, schema mismatch) emit `runtime_error` with a stable code, a human message, and context (board, node, expression). In non-strict mode the flow continues with a documented fallback; in strict mode (default in debug builds) it halts. Errors print once, not per frame.

  The Godot runtime lists its codes in `StorycreepRuntime.ERROR_CODES`: the evaluation's, the flow's, and a load's of §5.8.7, the calls' of §8.4.2, `unknown_variable`, `unknown_attribute`, `attribute_not_runtime`, and `type_mismatch`, and `state_version_unsupported` of §8.5. The addon's README gives each one's fallback, as §5.8.3–§5.8.7, §7.9, §8.4.2, and §8.5 say it. A `load_project()` that fails, and a call made before a project is loaded, leave no flow for strict mode to halt. Each error is printed with `push_error`, in strict mode and not, but once: the first time that the runtime reports its code at its place, which is what its context names, as the board, node, entity, and field of an expression, the jumper or the branch that the flow was at, the file that a load refused, or what a call was given, but not the value that `type_mismatch` refuses, so that a game that repeats a call each frame prints its error once, though `runtime_error` is emitted each time. A runtime keeps the places that it printed for its whole life, prints 100 errors at most, and then one notice that it prints no more. No setting turns the printing off.
- **Acceptance criteria:** AC1 — Each error code has a test producing it. AC2 — Strict mode halts; non-strict continues with the documented fallback. AC3 — No error path calls `push_error` in a loop.

#### FR-GODOT-09 — Example project and tests
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-06, FR-PROJ-05
- **Requirement:** A minimal Godot example project in the repository wiring the runtime to a dialogue UI (text, speaker, choice buttons, save/load), using the sample project's exported data, plus a GUT test suite covering the runtime and the conformance scenarios.

  The example is the main scene of the addon's own Godot project, in `godot/example/`, so that a clone of the repository runs it with the editor's Run Project, or, once the project is imported, as the editor imports it when it first opens it, with `godot --path godot`, with no connection, token, or setting, and without GUT, which the tests alone need; a Godot project reads nothing outside its own folder, so an example project of its own would carry a copy of the addon. It runs a release of the sample project (FR-PROJ-05) as the addon applies one, in the project's `res://storycreep/`: release 1.0.0, the files of its export at version 1 of the published format, which the repository keeps byte for byte, and which a server test holds to what the server exports of a release of the sample, but for what a release published again gives anew, as the IDs that the sample's import gives. It shows the speaker and the text of the node that the flow rests at, a button for each choice, *Continue* for a connection without a label, and *Play again* where the flow offers none, or has ended, and saves the narrative's state with Godot's `store_var`, in `user://`, and loads it back, saying what a save of an earlier release could not keep (§8.5). Its GUT tests play the sample through its buttons to its ending, and save and load it (AC1); CI runs the GUT suite headless in every entry of its Godot matrix but the older editor's, which opens the addon alone (FR-GODOT-10) (AC2), the example too, for a few frames, and, in the entry that exports the project's game, that game, from its pack (plan note N113).
- **Acceptance criteria:** AC1 — The example runs without configuration after cloning. AC2 — GUT tests run headless in CI.

#### FR-GODOT-10 — Version support and CI
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-GODOT-09
- **Requirement:** Support every Godot 4.x minor release from **4.3** up to the newest stable 4.x minor. The supported range is a policy, not a fixed list. A new stable minor joins the CI matrix and the declared range within 30 days of its release, and its beta and release-candidate builds run in CI as allowed-to-fail beforehand. The minimum is raised only in a new major addon version, announced in the changelog one release ahead. The addon declares its tested range. An editor *older* than the minimum is unsupported. An editor *newer* than the newest tested minor is untested, not unsupported: the addon warns and keeps working. Every script of the addon uses nothing newer than the newest minor below the minimum, since an editor's first scan of a project loads every script in it, so that that minor shows the warning rather than failing to parse code that needs a newer editor; CI opens the addon in that minor, and in no older one (plan note N101).

  The addon has a version of its own, which its `plugin.cfg` declares, and releases of its own, apart from the server's: pushing the tag `godot-addon-v<version>`, of that version, on a commit of the main branch, runs the release checklist's checks, and once they pass drafts the addon's GitHub release, with its zip (§8.1), which a maintainer publishes, and enters in the Godot Asset Library (plan note N114). AC4's item is one of those checks: it reads Godot's releases as GitHub lists those of `godotengine/godot`, where a minor is released by its first stable release, and fails while a stable minor of the minimum's major, from the minimum on, released more than 30 days before is not one that CI's Godot matrix tests, so that no release is drafted. CI's weekly run makes the same check, and warns of a minor released since that the matrix does not test yet.
- **Acceptance criteria:** AC1 — The CI matrix covers every minor in the declared range plus the newest pre-release. AC2 — Opening the addon in an editor older than the minimum shows a warning and disables network actions rather than failing obscurely. AC3 — Opening it in an editor newer than the newest tested minor shows a non-blocking "untested Godot version" notice, and Check, Review, and Apply stay enabled. AC4 — A release checklist item fails the addon release when a stable Godot minor older than 30 days is missing from the matrix.

#### FR-GODOT-11 — Headless CLI pull
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-GODOT-03
- **Requirement:** A headless entry point (`godot --headless --script addons/storycreep/cli/pull.gd -- --version=1.4.0 --token-env=STORYCREEP_TOKEN`) for CI builds, with non-zero exit codes on mismatch or failure and no interactive prompts.

  Both arguments are needed, each written `--name=value`, and any other is refused. `--token-env` names the environment variable that holds the API token, and a command that holds what is shaped as a token, after the `--` or before it, is refused, without showing it. The pull takes its instance and project from `res://storycreep/connection.json`, and refuses, before it asks anything of the instance, a version that the file's policy pin, `pinnedVersion` (§7.6), does not name. It then recovers an apply that did not end, finds the release by its version in the project's releases, and negotiates, downloads, checks, and applies it as the dock does (§7.5), and ends with `Validate` (FR-GODOT-04). It exits with 0 once the game's files are the release's and pass `Validate`; with 1 where the pull failed or was refused, which is after the release's files were written where `Validate` refuses them, or the apply's `.apply/` cannot be removed; and with 2 where its command is wrong, as an argument that it does not have, or a variable that holds no token.

  Where the dock asks, the pull refuses: a file that was changed by hand, or that no pull wrote, and that the apply would overwrite or remove, is named, and nothing is written (FR-SYNC-04 AC2). It downloads into a directory of its own under `user://`, which it removes, neither reading nor changing the snapshot cache (FR-SYNC-08), so that it does the same whatever the machine pulled before. It runs in a checkout that no editor has imported, tries nothing again, and connects over plain HTTP to a private address alone, and over HTTPS by the authorities that the machine, or the game's project settings, trust. It ends with 1 after 15 minutes, which count while the game's autoloads, which Godot runs in its process, return: one that never returns holds it until the job's own time limit. An export preset leaves it out of a game, as it does the editor plugin (§8.7).
- **Acceptance criteria:** AC1 — Pulling a pinned version in CI is reproducible and verifies hashes. AC2 — The token is read only from an environment variable, never from a flag value in process listings.

---

### 4.16 Public API (FR-API)

#### FR-API-01 — Versioned REST API
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-AUTH-04
- **Requirement:** All programmatic access is under `/api/v1`. Resources: workspaces, members, invites, projects, boards, nodes, connections, branches, jumpers, variables, components, component types, quests, expressions (as part of their owners), comments, snapshots, exports, diffs, validation, tokens, usage. Reads are plain REST; mutations go through the command endpoint (FR-API-03) or resource-specific endpoints that internally dispatch commands. JSON only, UTF-8, RFC 3339 timestamps.
- **Acceptance criteria:**
  - AC1 — Every endpoint is reachable with a session cookie. Every endpoint except the session-only endpoints (FR-AUTH-04) is also reachable with an API token holding the scope that the route declares.
  - AC2 — Unknown fields in request bodies are rejected (strict decoding) with the field name.
  - AC3 — A breaking change requires a new version prefix; a CI check compares the OpenAPI document against the previous release and fails on incompatible changes to `v1`. Until the first release exists, the check compares against the document on the main branch, so every incompatible change is still caught; because no client depends on `v1` yet, a pull request may override it with a reason recorded in the pull request. The previous release is the newest one that the change descends from. One breaking change needs no new prefix: the removal of a part of `v1` that was deprecated, once its support is over (FR-API-05), which the check allows.

#### FR-API-02 — OpenAPI document and generated clients
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-API-01
- **Requirement:** An OpenAPI 3.1 document generated from the implementation (or validated against it in tests), served at `/api/v1/openapi.json`, rendered in the docs, and used to generate the TypeScript client used by the web app. The Godot addon's HTTP layer is hand-written but tested against the same contract fixtures: exchanges of the API in `schema/api/v1/fixtures`, which a test holds to the document, and which the addon's tests serve to it. The web app makes every request of the API through the generated client, which a lint rule of its source holds it to: it refuses `fetch`, `XMLHttpRequest`, `EventSource`, `WebSocket`, and `sendBeacon` elsewhere, named as globals or as properties (plan note N60).
- **Acceptance criteria:** AC1 — Drift between the document and the implemented routes fails CI. AC2 — The web app compiles against generated types with no hand-written request/response interfaces.

#### FR-API-03 — Command endpoint, idempotency, and concurrency
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-API-01
- **Requirement:** `POST /api/v1/projects/{id}/commands` accepts a batch of typed commands, each with a client-generated `command_id` (UUID), which is unique within the project, a `type`, a payload, and, where applicable, `expected_rev` per target entity: the revision that the client authored the command against of each entity that it changes or refers to. Every `expected_rev` of a batch is checked against the entities as they are before the batch, so an entity that the batch itself creates has none to expect. The batch is applied atomically. A request may instead carry an ordered list of batches (`{"batches": [...]}`). Each batch in the list is applied atomically and independently, in order, in its own transaction, and the response carries one result per batch, so a rejected batch never prevents later ones from applying. Re-sending the same `command_id` returns the original result without re-applying (idempotency is defined below). Responses include the new project sequence number and the new revisions of affected entities.

  **Forms.** A command is `{"command_id", "type", "payload", "expected_rev", "supersedes"}`, where `expected_rev` maps the public ID of each entity that the command expects a revision of, as `prj_…`, to that revision, `supersedes`, which may be left out, is the `command_id` of a refused command that it stands in for (FR-OFF-04's keep-mine, send again, and restore and apply), another than its own, which the operation log records with it and which changes nothing else of how the batch applies, and the OpenAPI document describes the payload of every type (FR-API-02). A command may expect a revision of the batch's own project only, and one of another project makes the batch invalid. A single batch is `{"commands": [...]}`, which may carry `"offline_replay": true`, as may each batch of a list, but not the list itself, marking a batch that its client kept while it could not reach the server (FR-OFF-04), which the server counts the result of among the batches of offline replay (NFR-OBS-02), and which changes nothing else of how it applies or is answered, and is answered with its result, `{"status", "seq", "revisions", "not_reconnected", "undo"}`, or with its error; `not_reconnected` lists what refers to the entities that the batch restored from the project's trash that it could not reconnect once all of its commands applied, each once, with the entities in the trash that it waits for, as a connection of a restored node, or of a restored board's node, whose other node is in the trash (FR-PROJ-06 AC1); `undo` is the batch's undo (FR-EDIT-08), the commands that undo it, each `{"type", "payload", "expected_rev"}`, which the client sends back with `command_id`s of its own, `null` for a batch that cannot be undone, that is `already_applied`, or that is answered again once compaction has dropped its operation (FR-GDPR-03). A batch whose undo would not fit in one batch of a request, more than 1,000 commands, or more than 4 MiB of payloads and expected revisions, each number counted as the operation log writes it, without an exponent, is rejected at the command that takes it past, with `validation_failed` whose `details.reason` is `undo_too_large`, the one reason that `validation_failed` gives; an undo rejected so is sent in smaller batches, each of which expects what it writes back (FR-EDIT-08). A batch that unarchives the project applies whatever its other commands, which an archived project otherwise refuses, and so does one that restores it from the trash, which a project in the trash otherwise refuses (FR-PROJ-01), unless the project is archived too, which it still is once restored, so that such a batch applies other commands only if it also unarchives it, or they apply to an archived project; so the undo of a batch that changed the project's content and archived or deleted it, which unarchives or restores it and sets the content back, applies. A `revision_conflict` lists each command's stale entities in `details.conflicts`, and holds the state of each of them that still exists once, by its ID, in `details.states`, however many of the batch's commands expect a revision of it. A list is `{"batches": [{"commands": [...]}, ...]}`, and is answered with 200 and one result per batch, in order: applied, `already_applied`, or `rejected` with the error envelope's object that the batch alone would be answered with. Each batch of a list is validated on its own, so a batch that is not valid is rejected without keeping the others from applying; only a body that is neither form, or that is not one strict JSON value as every route requires (as one with a key twice in an object, answered with 400 `invalid_request`), is refused whole. A request holds at most 100 batches, and a batch sent through the API at most 1,000 commands. A batch that an API token sends with a command that FR-AUTH-04 makes session-only, as deleting or restoring the project, is rejected with 403 `session_required`, whatever the token's scopes, and audited as the session-only endpoints' refusals of a token are (NFR-SEC-05).

  **Idempotency.** A command that was *applied* is recognised forever. The server first checks the full stored response in `idempotency_record`, which is kept for ≥24 h. If that record has been pruned, it falls back to `applied_command`, which holds one `(command_id, seq)` row for *every* command of an applied batch and survives operation-log compaction (FR-GDPR-03). A late replay returns `200` with status `already_applied`, the original `seq`, the current revisions of the affected entities, an empty `not_reconnected`, and a `null` `undo`. A late replay never returns a 500 and never applies twice. Because a batch is atomic, either all of its commands were applied or none were. A batch whose `command_id`s are all applied is answered as a replay. A batch whose `command_id`s are none applied is processed normally. A batch that mixes applied and unapplied `command_id`s can only come from a client that re-grouped commands, and is rejected whole with 422 `idempotency_mismatch`, listing the applied IDs. It is never partially applied and never silently dropped. A command that was *rejected* is remembered only for the life of its idempotency record. Re-sending it after that re-evaluates it against current state, which is safe because a rejection has no side effects. The rejections that are remembered are those that the batch and the project's state decide before any of its commands applies: `revision_conflict`, `limit_exceeded`, and `project_archived`. Only a batch that a client sent with its own `command_id`s has a record; a batch that a resource-specific endpoint dispatches (FR-API-01), with `command_id`s of its own that nobody sends again, has none, whether it applies or is rejected, and its applied commands are recognised by `applied_command` alone. A batch that is not valid, that is not found, that the actor's role or token does not allow, or that a command or a failure refuses has no record, and is checked anew whenever it is sent again. A batch whose `command_id`s are those of a batch whose record is kept, in the same order, is answered with that batch's stored response, applied or rejected; any other batch whose `command_id`s are all applied, as one sent after pruning or grouped otherwise, is answered with `already_applied`, the latest `seq` of the batches that applied them, and the current revisions of the entities that those batches changed, leaving out the entities that no longer exist. A command's payload is not compared with the one that its `command_id` was applied with. The idempotency check runs before entitlement checks (§10.2), so replaying a create that used the last allowed slot returns its original success. It runs once the actor is authorised and the project's batches are serialised under its lock, so that a batch sent again while it applies finds it applied, and before the project's archived state is checked; a project in the trash is not found, even by a replay (FR-PROJ-01).
- **Acceptance criteria:**
  - AC1 — Replaying a command batch twice produces one operation-log entry and an identical response.
  - AC2 — A batch with one failing command applies none of them. In a multi-batch request, a failing batch does not affect the other batches.
  - AC3 — A stale `expected_rev` returns 409 `revision_conflict` with the current revision and the current entity state.
  - AC4 — Idempotency records are retained ≥24 h and then pruned by a job. A `node.create` replayed 30 days after it was applied, with its record pruned, returns `already_applied` with the original `seq` and creates nothing.
  - AC5 — Replaying an applied create when the workspace is now at its limit returns the original success, not `limit_exceeded`.
  - AC6 — A batch `[node.create c1, connection.create c2]` is applied, its idempotency records are pruned, and the batch is replayed. Both `c1` and `c2` are recognised as `already_applied`, and nothing is created. A batch `[c1, c3]` with `c3` new returns 422 `idempotency_mismatch` and applies nothing.

#### FR-API-04 — Errors, pagination, and limits
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-API-01
- **Requirement:** A single error envelope `{error: {code, message, details?, request_id}}` with documented, stable codes. Cursor-based pagination (`?cursor=&limit=`, max 200) with `next_cursor`. Rate limits per token and per user with `RateLimit-*` headers; limits differ for reads, writes, and exports.
- **Acceptance criteria:** AC1 — Every 4xx/5xx response matches the envelope schema (contract test over all routes). AC2 — Pagination is stable under concurrent inserts (keyset, not offset). AC3 — Exceeding a limit returns 429 with `Retry-After`.

#### FR-API-05 — Deprecation policy
- **Priority:** Should · **Phase:** v1 · **Depends on:** FR-API-01
- **Requirement:** Deprecated endpoints and fields are marked in OpenAPI, emit a `Deprecation` and `Sunset` header, and are supported for at least two minor releases.

  What may be deprecated is an operation, a query or header parameter, or a field of a named schema of the OpenAPI document, which a request or an answer holds. A type of command, a response's header, and a value of an enum may not, nor may a parameter or a field that a request must have, which a client could not stop sending: it becomes optional first, in a schema of the request's own where an answer has the field's schema too. The OpenAPI document marks each deprecated part with `deprecated`, and with `x-deprecation`, which gives `since`, the release that deprecates it, `date`, the day from which it is deprecated, and `sunset`, the day from which a release may lack it; the part's description starts with the release, the sunset, and what a client does instead. Every answer of an operation that is deprecated, or that takes or answers a deprecated part, whether or not the request or the answer has it, has the headers `Deprecation` (RFC 9745) and `Sunset` (RFC 8594): those of the operation's own deprecation, or else those of its part whose sunset comes first, which the document names. A request that is refused before it reaches an operation, as with 405 or 503 `not_ready`, is answered without them.

  A deprecated part works until its sunset, at least 6 months after the release that deprecates it, and in the two minor releases after that release, whichever ends later; a new major version's first release is one of them too. Its sunset may move later, never earlier, and the deprecation may be taken back. After that, a release may lack the part, still under `/api/v1` (FR-API-01), but a patch release removes nothing. A release's note lists what the release deprecates, each part with its sunset, and the release's check fails while it lacks one, so that the changelog (FR-PUB-01) shows them all (plan note N147).
- **Acceptance criteria:** AC1 — A deprecated route emits both headers. AC2 — The changelog lists deprecations. AC3 — CI's check of the API (FR-API-01 AC3) allows the removal of a deprecated part once its sunset has come and two minor releases after the one that deprecated it have had it, and fails on it before.

---

### 4.17 Real-time channel (FR-RT)

#### FR-RT-01 — WebSocket channel
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-API-03
- **Requirement:** `GET /api/v1/ws` upgrades to a WebSocket authenticated by the session cookie or a token, allowing subscription to project channels the actor can read. Each project has a monotonic sequence number; a client subscribing with `since={seq}` receives the operations it missed, or a `resync_required` instruction when they are no longer available. Heartbeats, reconnect with exponential backoff and jitter. The socket's messages are JSON, one to a text message, as `/schema/realtime/v1/messages.schema.json` describes them (plan note N59). A client subscribes with `{"type": "subscribe", "project_id", "since"}`, and is answered with one of: `subscribed`, with the project's seq, after which it is sent the operations after `since`, each `{"type": "operation", "project_id", "seq", "commands", "revisions", "created_at"}`, its commands as their clients sent them and the revisions that the batch left, and then each that commits, in the order of their seqs; `resync_required`, with the seq that the subscription goes on from, when the log no longer has an operation after `since`, as once compaction has dropped it (FR-GDPR-03), more than 10,000 follow it, or `since` is beyond the project's seq, after which the client reloads the project, and passes over an operation whose revisions it has; or `subscription_failed`, whose code is `not_found` alike for a project that does not exist and one that the actor cannot read. A socket of the session cookie, whatever it subscribes to, is also sent `{"type": "notifications"}` once its account's notifications change, once however many changes came meanwhile, and once its server process `LISTEN`s again after it could not, after which the client reads them again (FR-COMMENT-02); a socket of a token is sent none, since the notifications' routes take a session alone. The socket's session or token, and the actor's access to the project, are checked again before each page of operations that it is sent, so that a subscription whose project can no longer be read ends with `unsubscribed`, and a socket whose session has ended, or has been given a new secret, as a change of the password gives the session that made it, or whose token no longer holds, closes with 4001, after which the client connects again if a request with the credential that it holds now is answered, and signs in again if it is refused. A socket subscribes to 100 projects at most, each subscription counts in the read rate limit, a user has 50 sockets open to a server process at most, and the server sends a heartbeat every 25 seconds, beside a ping, which a client that hears nothing for a minute takes for a lost connection. A browser sends the session cookie with another site's WebSocket too, so a socket of the cookie whose `Origin` names neither the public URL's origin nor the request's host by the public URL's scheme is refused with 403 `csrf_failed`, and a request that does not upgrade with 426 `upgrade_required`.
- **Acceptance criteria:**
  - AC1 — A client disconnected for 60 s receives exactly the missed operations in order on reconnect.
  - AC2 — Subscribing to a project the actor cannot read is rejected without revealing existence.
  - AC3 — A dropped connection never loses committed operations: the operation log is the source of truth, the socket is a notification path.
  - AC4 — The server survives 1,000 idle connections per process within the memory budget in §9.1.

#### FR-RT-02 — Change propagation between sessions
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-RT-01
- **Requirement:** Committed operations are broadcast to all other subscribed sessions (other tabs, other devices, other users) within 2 s p95, and applied to their local state without a reload. Cross-process fanout uses PostgreSQL `LISTEN/NOTIFY` carrying only project ID and sequence number; clients fetch operations they do not have. A notification's payload is the project's UUID and the seq, as `0190e4c2-…:42`, at most 56 bytes, which the command pipeline sends once the batch has committed. Each server process's hub `LISTEN`s on one connection of its own, and reads the operations that each subscriber has not been sent from the log, as that subscriber; it reads the seq of each project that its sockets subscribe to once it `LISTEN`s again and every 30 seconds, so that a notification that was lost, as while the connection reconnected, delays an operation and never drops it (plan note N59).
- **Acceptance criteria:**
  - AC1 — Two browser contexts connected to two different app server processes both receive an edit made in a third within 2 s.
  - AC2 — The notification payload never exceeds the `NOTIFY` size limit regardless of operation size.
  - AC3 — Applying a remote operation does not disturb local selection, viewport, or in-progress text editing in an unrelated field.

#### FR-RT-03 — Presence and awareness
- **Priority:** Must · **Phase:** Collab · **Depends on:** FR-RT-01
- **Requirement:** Per-board presence: who is viewing, their cursor position, and their selection, broadcast ephemerally (not persisted), with a per-user colour.
- **Acceptance criteria:** AC1 — Presence disappears within 10 s of a disconnect. AC2 — Presence data is never written to the operation log.

#### FR-RT-04 — Live co-editing of text fields
- **Priority:** Must · **Phase:** Collab · **Depends on:** FR-RT-02, FR-TEXT-01
- **Requirement:** Concurrent editing of the same rich-text field merges without conflict dialogs, using a CRDT text representation for that field only (ADR-004), synchronised over the same WebSocket and persisted as part of the entity. Structural edits remain commands.
- **Acceptance criteria:** AC1 — Two clients typing in the same paragraph converge to identical documents. AC2 — A client offline during a text edit converges on reconnect without losing either side. AC3 — The migration from plain stored rich text to the CRDT representation is a schema migration with no content change.

---

### 4.18 PWA and offline (FR-OFF)

#### FR-OFF-01 — Installable PWA
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PUB-05
- **Requirement:** The tool is installable (web app manifest, icons, maskable icon, standalone display, theme colours) with a service worker caching the app shell. Install is offered in the tool, not on marketing pages. The service worker never caches API responses in a way that could serve stale data as fresh (explicit cache rules, versioned by build). Service workers and persistent storage need a secure context (HTTPS or `localhost`). On a self-hosted instance served over plain HTTP, the tool runs online-only: install, *Available offline*, and offline editing are shown as unavailable with the reason and a link to the TLS documentation, and everything else works.

  The page registers the build's service worker, `/app/sw.js`, in a secure context alone. As it installs, the worker keeps every other file of the build in the browser's cache, but the demo's page and what it alone loads (FR-PUB-03), and it answers a navigation that the server answers with the tool's entry page with the entry page that it keeps, the app's shell, before the network, with a nonce of its own in place of the one of the response that it kept, as each of the server's responses has one (NFR-SEC-09). Meanwhile it asks the server for the entry page, whose answer takes the kept one's place if it is of the same build, so that the server's headers, as its Content-Security-Policy, reach the next answer (plan note N95). It answers nothing else but the requests of the build's files, from the cache: a request of the API, of an uploaded file, or of the real-time channel goes to the server as it would without a worker, and no answer of the server's is ever kept but the build's files. A new build is a new worker, which installs and waits. Each page that a worker answered, or that the first one took over as it activated, goes on with its own build, whose files the waiting worker's predecessor keeps for it, a route's that it has not loaded yet too, which the server no longer has, and says in its header that a new version is ready, which takes neither the focus nor anything typed, and asks the user to save what they are editing, then reload. The reload waits a while for the page's batches and saves that are on their way to the server, has the new worker take over, and loads the page anew. Another page goes on with its build, and says that a new version is ready, until its own user reloads it; once the new worker has taken over, it loads a route that it has not loaded yet from the server, which may no longer have it. The page asks the server for a new worker once an hour, and once it is shown again after that. The manifest opens the installed app at `/app/`, as the app of `/app/` alone, and the header offers to install the app while the browser does, in place of the browser's own bar. Over plain HTTP from another machine, the warning of NFR-SEC-15 says that installing the app, keeping projects offline, and editing offline need HTTPS, and links to how to serve the instance over HTTPS, with Caddy or behind a proxy that terminates TLS: the section of the deployment's README that the documentation's self-hosting page shows, on GitHub, since a self-hosted instance serves its own documentation only with its public site on (plan note N123).
- **Acceptance criteria:**
  - AC1 — Chrome on Android and desktop show the install prompt and the installed app opens at the tool, not at `/`.
  - AC2 — A new build invalidates the shell cache and prompts the user to reload, without breaking an in-progress edit.
  - AC3 — Chromium's installability check of the tool reports no error (`Page.getInstallabilityErrors` of the DevTools protocol), the check that Lighthouse's PWA audits ran until Lighthouse 12 removed them.
  - AC4 — Over plain HTTP on a LAN address, the tool loads, edits, and syncs online. Offline features are visibly disabled with the reason, and no error is thrown from service-worker registration.

#### FR-OFF-02 — Pinning projects for offline use
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-OFF-01, FR-RT-01
- **Requirement:** A project can be marked **Available offline**; the last opened project is pinned automatically. Pinned projects are downloaded in full into IndexedDB and kept current while online by applying incoming operations. A storage panel shows per-project usage and allows unpinning. Requests `navigator.storage.persist()`.

  A pin is the account's and the device's: the device keeps a copy of a pinned project for the account alone, under its ID. The project's page of its boards has the **Available offline** switch, below the boards, and the project whose pages the account opened last on the device is pinned automatically, at once, whatever the connection; the automatic pin of a project opened before it stays, with its copy, until the copy of the one opened last is written, and then goes, with its copy unless the user switched it on too, so that a project opened that the device cannot download, as offline, on a network without the internet, or past the quota, leaves the copy of the one before on the device. While the page is signed in and online, one tab of the browser keeps the copies: it holds the document of each pinned project, which the real-time channel keeps current, reads every board's content and every component whole, which play mode needs, and the mutes of the validation's findings, which the validation needs offline (FR-OFF-05), and writes the document to the device once it holds them and has nothing left to read from the server, so that a copy is always the project as of one seq, written in one transaction, which the browser applies whole or not at all. A page that opens a project that the device keeps starts from the copy where the copy is as of the project's seq, or, offline, of any seq before it, and the channel brings what changed since; online, a copy behind the project is not used, and the project is read from the server, as the tab that keeps the copies reads it whole again. A page that gets no answer from the server, as offline, starts from what the device keeps: the session, without its CSRF token, the account, and the instance, which the device keeps while the account pins a project, and each pinned project with the role of the account and its workspace, so that the installed app opens offline at the board that it showed last, and asks the server for its session once the browser is online again, and while it is, until the server answers. Offline, the boards, the variables, the components, their types, and play mode show the copy; the project's other pages, a node's cover image, and play mode's saved states, which the copy does not hold, say that they need a connection, as do the app's pages outside a project but the storage panel, which such a page and the project's pages link to offline, and which links to each project that the device keeps, and a project that the device does not keep, and validation and the dependency view run offline with FR-OFF-05. The storage panel is a tab of the account's screens: it lists the projects that the device keeps, with why, about how much each takes, as of when, and a removal that takes the copy off the device at once, how much the browser lets the site keep and how much it keeps, and whether the browser keeps the data until the user removes it, which making a project available offline asks the browser for, and which the panel asks for again. A copy that the browser's quota refuses is not written, and one that could not be brought up to date stays as of the seq that it had: the switch and the panel say so, and the header names each project that the device's storage could not keep, with a link to the panel; the copy is tried again once another has been removed. Signing out, or a session that the page finds ended or of another account, takes every pin, copy, and kept session but the signed-in account's off the device; the changes that the device keeps for the server are no copy's, and only signing out, which asks first, takes them (FR-OFF-03). Over plain HTTP the switch is unavailable, with the reason (FR-OFF-01), and nothing is kept (plan note N97).
- **Acceptance criteria:**
  - AC1 — After pinning and a full sync, disconnecting the network leaves the project fully readable, including play mode.
  - AC2 — Quota exhaustion is handled: the user is told which project failed to cache and nothing is silently partially cached.
  - AC3 — Unpinning removes local data for that project within one session.

#### FR-OFF-03 — Offline editing
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-OFF-02, FR-API-03
- **Requirement:** While offline on a pinned project, all editing operations supported online are available. Each edit is applied to the local store and appended to a durable local command queue with its `command_id` and `expected_rev`. The UI shows an offline indicator and a pending-change count. Operations that require the server (publishing, invites, exports, uploads) are disabled with an explanation.

  A batch of the draft that the page cannot send, as while the browser has no connection, that no answer comes to, as on a network without the internet, or that the page holds while it has the session that the device kept, without its CSRF token (FR-OFF-02), is kept in the device's queue, in IndexedDB, as the commands of the command endpoint that it would have sent, with their IDs and the revisions that they expect. The page shows it as it shows a batch on its way, and tells the form that made it that it is kept, rather than keep the form waiting. Once the server answers again the queue is sent in its order, one batch at a time, by the tab whose document holds it; a batch that no answer came to is sent with its commands' IDs, which the server answers as the batch that it applied, if it did. Once that tab has closed, the next tab whose document opens the project takes the queue, as after the browser or the device restarted (AC1). A batch that the server refuses for when or by whom it was sent, as for a session that ended, too many requests, an archived project, or a failure of its own, waits and is tried again later. One refused for what it does, as for a revision that changed elsewhere where what the batch changes changed too, is kept as needing review, with the batches queued after it that touch what it touches, until the user decides (FR-OFF-04). A comment's batch, a saved play state's, and an undo or redo of a change that the server already has are not kept, and need the connection. Undo takes the latest change that the queue keeps out of it, as long as it never reached the server, and redo puts it back, both with no connection (AC4); a change that the server already has is undone once the page reaches the server again and the queue has been sent, which the undo and redo controls say. While the page cannot reach the server, what reads it, as the canvas's copy, cut, paste, and duplicate, an image's upload, the comments, and the saved play states, is not offered, and each says why, as the sync panel lists (AC3). A dialog whose preview is the server's, as a key's rename, an attribute's retype, and a board's deletion, changes the project without the preview, a change that the queue keeps, and says so. The queue is no copy's: removing a project from the device, a session that ended, and another account's signing in leave it, and signing out asks first, naming how many changes the device keeps, and offers them as JSON, before it takes them off the device. Over plain HTTP the page keeps no queue, and a batch that no answer comes to is refused, as one that the page cannot keep (FR-OFF-01, plan note N98).
- **Acceptance criteria:**
  - AC1 — The queue survives a browser restart and a device reboot.
  - AC2 — The same command types are used offline and online; there is no separate offline code path for applying changes to local state.
  - AC3 — Disabled online-only actions are listed in the UI with a reason, not silently missing.
  - AC4 — Undo/redo works offline over the local queue.

#### FR-OFF-04 — Reconnect, replay, and conflict review
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-OFF-03, FR-API-03
- **Requirement:** On reconnect, queued commands are replayed in order. The unit of replay is the original local batch, meaning one local undo step such as "delete node and its connections". Each unit is sent as its own atomic batch, so a conflict in one unit never rejects another. A unit's **entity set** is every entity it writes or references, including entities it does not carry an `expected_rev` for: connection endpoints, jumper targets, the parent board, and the target of a delete. Many units can travel in one request using the multi-batch form of FR-API-03, but only if their entity sets are pairwise disjoint. A unit whose entity set overlaps that of an earlier unit is sent only after the earlier unit's result is known. Commands whose `expected_rev` still matches apply silently. Commands rejected with `revision_conflict` are collected into a **review queue** showing, per entity: the local version, the server version, what changed in each, and actions keep-mine / keep-theirs / open side-by-side. Nothing is applied or discarded until the user decides; unresolved items persist across sessions. Non-conflicting commands are never blocked by a conflicting one on another entity. Later queued units whose entity set includes an entity with an unresolved conflict (or with a unit held for that reason) are held behind it and shown in the same review item, so edits to one entity are never reordered and nothing touching a conflicted entity reaches the server before the user decides. **Keep-mine** issues a *new* command with a fresh `command_id`, the current server revision as `expected_rev`, and a `supersedes` reference to the original; it never re-sends the rejected `command_id`.

  A unit is a batch of the device's queue (FR-OFF-03), and its entity set is read from its commands: the entities that they expect a revision of, every ID that their payloads name, as a created entity's, the node that a connection leaves, a deleted entity's, and a node that an expression's source references, but a reference alone to what a payload only refers to, of which the server reads no more than that the project has it, whether it is in the trash, and the board that a node is on, as the board that a node or a variable is created on, an element's speaker, the node that a connection enters, a jumper's target, what a text mentions, or what a paste's clipboard names, what the page saw them change as they were made, as the connections that a node's deletion takes with it, and what a deletion takes to the trash with it whole, as a board's nodes and their connections, as the page holds them, a branch output's branch, whose other outputs its deletion reads, and a reference to each entity that what they change, or take with them, names, as the page held it before them and after, as its parent board, a node's outputs, a connection's ends and output, a branch output's node, a board's folder, every folder above a folder, which a folder's move is refused into, or a jumper's target, and to each board whose content they change, as a branch output's branch's, which the output's state does not name, so that a board's deletion that the page made without holding its content meets them, which the device keeps with the batch. A reference has the entity itself in common with another unit's set, as that entity's deletion, which takes what it holds with it, or is refused while anything names it, but not another reference to it, so that the edits of two nodes of one board touch nothing of each other's, nor does a node added to the board, or a copy pasted there, though it has the same speaker. An expression names variables and components by their keys (§5.8.3), so a unit that writes an expression's source that is not empty, or duplicates a node, whose copy's scripts compile, or pastes, which reads the clipboard's names at the board, or that changes, or takes with it, what holds such a source, as the page held it before the unit or after, as a node's deletion, which lets the server delete a variable that the node's script names, which it refuses to while a script outside the trash names it, though the page may hold the script as written, not compiled, and one that changes what a key names, as a variable's creation, rename, or deletion, touch the same thing, the project's names, as do two that change them, while two that only write sources, or hold them, do not; two units that each give or free a board's slug or a component type's key, which no two boards, or types, of the project share, touch the same thing too, but not one that leaves the server to pick a free one; and so do two that place a board, a folder, a variable, a component, or a quest at the top of its tree, whose order of children no entity holds. A unit whose reads the page cannot tell, one that restores anything from the trash, which reads whether what holds it is there and brings back the folders above it, or that archives, unarchives, deletes, or restores the project, which every unit reads, and a batch that the device kept before it kept entity sets, touches what every unit touches, so that it travels alone, waits behind every unit before it that waits, and holds every unit after it while it waits. Once the server answers again, the queue's batches whose entity sets are pairwise disjoint go together, in the queue's order, at most 100 to a request and about a million characters of their commands, and one that touches what an earlier one touches waits for that one's answer. A batch of a request of several that the server refuses otherwise than with `revision_conflict` is sent again alone, whose answer decides what becomes of it; a request refused whole for its form, as one past the size of a body, has each of its batches sent alone; and one that no answer comes to, or that the server refuses for when or by whom it was sent, keeps each of its batches as FR-OFF-03 keeps one, tried again once. A batch that the server refuses for what it does needs review, and holds each later batch whose entity set has something in common with its, an entity, the project's names, its slugs and keys, or the top of a tree, or with that of one held so, which the review item of each that it waits for lists; the others go on. The review queue is in the sync panel (FR-OFF-06) of the tab whose document holds the batches. An item of a revision conflict shows each stale entity as the batch leaves it and as the server has it now, with the fields that each changed since the page showed it as the batch was made, both versions side by side on demand, and offers keep-mine and keep-theirs; one of an entity in the project's trash offers restore and apply, which sends the restore of each such entity, expecting the revision that it has in the trash, and of what may hold it there, as a node's board, or a branch output's branch and each board whose content the batch changes, one of which holds the branch, expecting none, before the batch's commands in one batch, each before what comes back only once it has, as a board before its nodes, and the batch's commands expecting the revisions of the entities in the trash alone, so that one that changed elsewhere outside the trash needs a decision of its own once the server refuses the batch for it, and discard; one of an entity that no longer exists, as one purged from the trash, offers discard alone (AC5); and one of any other refusal, as of a workspace's limit, offers send again, which sends the batch anew as keep-mine does but expecting the revisions that it expected, and discard. A decision is recorded on the device before anything is sent, or not at all. Keep-theirs and discard take the batch out of the queue and keep it among the project's discarded changes on the device, the latest 100, which the sync panel of each tab of the project lists with when each was made and discarded, exports as JSON, and clears on request once the user confirms, and which signing out takes off the device with the queue (AC2). Once an item is resolved, the batches held behind it go on in their order, each needing review in turn where the server refuses it. A command's `supersedes` is the `command_id` of the command that it stands in for, which the server records with the command in the operation log and the real-time channel's operation, and which changes nothing else of how the batch applies (FR-API-03). A batch that the device kept while the page could not reach the server, as while the browser had no connection, after a try that no answer came to, or while the page held the session that the device kept, without its CSRF token, whatever it was kept for first, is sent with `offline_replay` (FR-API-03), which the device keeps with it, so that the server counts the conflicts of offline replay (NFR-OBS-02); a batch sent at once is not. A queued batch leaves the queue only once it applied, or by the user's decision: keep-theirs, discard, the undo of a change that never reached the server (FR-OFF-03), or signing out, which asks first (AC4, plan note N99).
- **Acceptance criteria:**
  - AC1 — Scenario test: offline edits to nodes A and B; server changed B only; A applies silently, B appears in the review queue exactly once.
  - AC2 — Choosing keep-mine issues a new command (new `command_id`, current revision, `supersedes` the original) and succeeds; choosing keep-theirs discards the local command and records it in the local history so it can still be inspected.
  - AC3 — A conflict on one entity does not block later queued commands on other entities, as one that adds a node to the board of a conflicted node.
  - AC4 — No code path discards a queued command without an explicit user decision; a lint/review checklist item plus a test asserts the queue only shrinks via resolution or successful apply.
  - AC5 — Commands whose target entity was deleted on the server are presented as a distinct case ("target deleted — restore and apply / discard").
  - AC6 — Scenario test: a `node.create` is applied, but its response is lost (connection dropped after commit). The device stays offline for 3 days, past idempotency-record pruning, and then replays. The node exists exactly once, and the client receives `already_applied` with no error.
  - AC7 — Scenario test: the queue holds U1 = `node.update_text(B, expected_rev 4)`, U2 = `connection.create(A→B)` without a revision on B, and U3 = `node.delete(B)`, and the server has changed B. U1 is rejected with `revision_conflict`. U2 and U3 are not sent and appear in U1's review item. Node B still exists on the server until the user resolves the item.

#### FR-OFF-05 — Offline play mode
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-OFF-02, FR-PLAY-01
- **Requirement:** Play mode, validation, and dependency views run entirely client-side so they work offline on a pinned project.

  Play mode runs on the project's document as the page holds it, whatever the connection (FR-PLAY-01), as the device's copy of a pinned project holds it offline (FR-OFF-02). The validation page, the dependency view, and a board's badge show the server's answers while the server answers, as it is the authority of the draft that publishing validates (FR-DEP-04); while the browser has no connection, once a read of theirs gets no answer, and its one more try a second later none either, as on a network without the internet, rather than a moment's failure of the network, which leaves the server's answer shown, or once a change made on the page gets none, until the server answers it, they analyse the project's document themselves, as the page holds it, with the changes made on it, through the client's twin of the server's index of what the content names, its rules, and its graph (plan item 89), which the validation page and the dependency view say, and ask the server again, after a read that got no answer every 5 seconds while the browser says that it is online and the page is in view, and after a change once the server has answered it, whose answer they show once it comes. The report splits the findings by the project's mutes, every mute of every entity of the project, which the document holds as the server lists them (FR-DEP-03) and the device's copy keeps, so that a finding is muted exactly where the server's report mutes it; a mute or an unmute made offline is a change that the device's queue keeps (FR-OFF-03), which the page's analysis shows at once. A finding's message is the app's, in the user's locale, whose English is the server's English. The dependency view lists an edge's contributions all at once. A page that has not read the whole project, every board's content, every component whole, and the mutes, as a tab that read a board or two of a project before the connection went, says that it needs a connection, while a page that starts offline from the device's copy holds the whole, once the copy holds the mutes, which one that a version of the app before them wrote does once the tab that keeps the copies, signed in and online, has read them (FR-OFF-02); a board that the page made offline, which the server has yet to answer, is held with no content to read. The lists of where a variable or a component is used (FR-DEP-01, FR-COMP-04), and the expression editor's of where a variable is changed, show the server's pages while the page reaches the server, and the analysis's usages, all at once, while it cannot, or once a read of the list gets no answer, which asks the server again every 5 seconds while the page is in view (plan notes N100, N101).
- **Acceptance criteria:** AC1 — With the network disabled, play mode, validation, and the dependency view produce results identical to the server's for the same content (cross-checked in tests).

#### FR-OFF-06 — Sync status transparency
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-OFF-03
- **Requirement:** A persistent indicator with four states — synced, syncing, offline with N pending, needs review — opening a panel listing pending commands and unresolved conflicts, with timestamps.

  The indicator is on every page of a project, and says that every change is saved on the server (synced), how many are on their way (syncing), how many the device keeps while the browser has no connection or the server does not answer (offline), or how many the server refused (needs review). It opens the sync panel, which lists each change that the server has yet to answer, those that need review first, with when it was made, its commands' types, and whether it is on its way, kept on the device, or refused, with why. The panel exports them as JSON, of the account, with each change's project and its commands as the command endpoint takes them, for support, and, while the page cannot reach the server, lists what needs the server (FR-OFF-03 AC3, plan note N98).
- **Acceptance criteria:** AC1 — The indicator reflects the true queue state within 1 s of any change. AC2 — The panel can export the pending queue as JSON for support purposes.

---

### 4.19 Assets (FR-ASSET)

#### FR-ASSET-01 — Asset storage abstraction
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-01
- **Requirement:** Images (component portraits, node covers, board backgrounds) are stored through a blob abstraction with two drivers: local filesystem (default, self-hosted) and S3-compatible object storage (hosted; also usable self-hosted). Keys are content-addressed per workspace (`{workspaceId}/{sha256}.{ext}`), so identical uploads deduplicate. Serving uses signed, expiring URLs for S3 and authenticated, access-checked routes for local.
- **Acceptance criteria:**
  - AC1 — Switching the driver requires configuration only; a shared test suite runs against both drivers (S3 via MinIO in CI).
  - AC2 — An asset URL cannot be used to read another workspace's asset, including by guessing content hashes (access check precedes any read).
  - AC3 — Deleting a workspace deletes its blobs.

#### FR-ASSET-02 — Upload pipeline
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ASSET-01
- **Requirement:** Uploads accept PNG, JPEG, WebP, GIF, and SVG with a size limit (default 10 MB, configurable) and a per-workspace storage quota from entitlements. Content type is verified by sniffing, not by extension or client header. SVG is sanitised (scripts and external references stripped) or, if sanitisation is unavailable, rejected. Derived thumbnails are generated by a background job.
- **Acceptance criteria:**
  - AC1 — A file with an image extension but non-image content is rejected.
  - AC2 — An SVG containing a `<script>` element is either stored sanitised (no script) or rejected; it is never served as uploaded.
  - AC3 — Assets that the server serves are served with `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, and a non-inline disposition for non-image types. The S3 driver's assets are served through signed URLs of the bucket, whose origin is never the application's (NFR-SEC-10), with the type and the disposition fixed in the signature, because S3 sends neither header.
  - AC4 — Exceeding the workspace storage quota returns 413 with the current usage.

---

### 4.20 Background jobs (FR-JOBS)

#### FR-JOBS-01 — Job queue
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-01
- **Requirement:** A PostgreSQL-backed job queue (ADR-008) with transactional enqueue, retries with exponential backoff, scheduled and periodic jobs, unique jobs, and a dead-letter state. Jobs: snapshot build, export build, import, thumbnail generation, hard deletion after grace, idempotency pruning, usage rollup, audit retention, session cleanup, search index maintenance, writing statistics maintenance.
- **Acceptance criteria:**
  - AC1 — A job enqueued in a transaction that rolls back is never executed.
  - AC2 — Running two app server processes does not execute a job twice (verified under concurrency).
  - AC3 — A failing job retries per policy and lands in the dead-letter state with its error after exhausting retries.
  - AC4 — Workers run inside the same binary by default and can be disabled with a flag so a deployment can run dedicated workers.

#### FR-JOBS-02 — Job visibility
- **Priority:** Should · **Phase:** MVP · **Depends on:** FR-JOBS-01, FR-ADMIN-03
- **Requirement:** An admin screen listing queued, running, failed, and dead-lettered jobs with retry and cancel actions; per-project users see the status of jobs they triggered (snapshot build, export, import). The screen is the instance-admin area's (FR-ADMIN-03): `GET /api/v1/admin/jobs` lists every job but those completed, newest first, by category (queued, running, failed, dead) and by kind, each with its attempts, its arguments, which hold identifiers, never content, nor the address and the user agent of the request that enqueued it, which an import's run carries for its audit entry, and its last error, with the user and the password of a URL in it redacted (plan note N121). A retry makes a job that failed its last attempt, or is dead, run again at once, as the same job, with one more attempt if it had none left; a job that waits or runs already is refused (409 `job_not_retryable`), and so is a dead job of a unique kind whose equal job waits or runs (409 `job_duplicate`). A cancellation ends a job that waits, at once, or that runs, once its work stops, and refuses a job that runs whose cancellation has been asked for already (409 `job_not_cancellable`); it first fails the record that the job's work keeps, a snapshot's, an export's, or an import's, so that its user sees it failed, and refuses a job whose work has finished its record already, or whose record is gone, as its work has nothing left to do but end, or delete what it stored (409 `job_not_cancellable`), which it records nothing of; a job of such a kind that finishes once its record is failed, before the cancellation reaches it, as one whose work finds its record failed, is answered as it is, and the cancellation is recorded all the same, as is one whose record was failed but whose cancellation then could not be made, as a failed cancellation; and it refuses the jobs whose run deletes what the instance says it deletes: the expiries of exports and imports, the hard deletions of accounts and workspaces, the purges of the projects' and the workspaces' trash, the deletion of the assets' orphaned files, and FR-GDPR-03's other retention jobs, the operation log's compaction, the audit log's retention, and the idempotency records' pruning (409 `job_not_cancellable`). Users see their own jobs through the records that the jobs keep: a snapshot's status, and an export's or an import's status, phase, and progress.
- **Acceptance criteria:** AC1 — A user sees their export job's progress and its result without admin access. AC2 — Admin retry re-enqueues without duplicating.

---

### 4.21 Data portability, schema, and backups (FR-DATA)

#### FR-DATA-01 — Project export and import
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-PROJ-01, FR-JOBS-01
- **Requirement:** Export a project (draft or any snapshot) as a zip containing the full authoring data — including comments, canvas annotations, play states, the release history (every `ready` snapshot with its files and metadata), and optionally assets — in a documented format with a schema version. Import creates a new project in a target workspace, so it is authorised exactly like project creation (owner or admin, §5.6) and counts against the workspace's `projects` limit through the same entitlement check. It reports anything it could not import, and never imports partially (all or nothing). Import follows the ID policy in §5.2. With `preserve`, the default when no ID in the archive is in use on the instance, all entity, snapshot, and project IDs are kept, and imported snapshots keep their versions, content hashes, and bytes. With `remap`, which is automatic when any archive ID is already in use and can also be requested, fresh IDs are assigned. The import report says only which policy was applied, and beyond the one bit accepted in §5.2 it reveals nothing about other workspaces. The format has an `annotations` section from its first version, and that version already defines the shape of an annotation item (the §5.3 `annotation` fields). The section was empty until canvas annotations existed (FR-EDIT-12, v1), so adding them needed no new version of the format, and an archive that contains annotations passes schema validation (NFR-SEC-13) on an older server and reaches the section check below, but for an archive of a release that leaves out annotations, whose manifest counts them, where there are any, in a field that an older server does not know, and refuses. An importer that cannot import a section's content refuses the whole archive and names the section; it never drops content silently. In particular, a server without FR-EDIT-12 refuses an archive whose `annotations` section is not empty. The quests have a section of their own, `quests`, each with its tasks (FR-QUEST-01), which an archive of the draft has where the project has a quest or a folder of quests, outside the trash, and only there, so that a server without FR-QUEST-01 refuses an archive that holds any, naming the section, and imports every other.

  **Imported content is untrusted.** The draft's expressions are recompiled from their source on import, and the stored ASTs from the archive are discarded. Every imported `ready` snapshot is verified before it is accepted. Each file's SHA-256 must match the snapshot's manifest, and the content hash is recomputed. Every file must validate against the JSON Schema of the snapshot's schema version. Every cross-file reference must resolve. Every expression AST must type-check against the declarations in that same snapshot, and must not exceed the sandbox limits (§5.8.6) or the server's supported `astVersion`. If any check fails, the whole import is refused, naming the snapshot version and the failed check. Snapshots in the archive whose status is not `ready` are not imported. An export option excludes the release history, for archives whose old releases cannot be verified.

  **Size.** An archive includes every `ready` release and optionally assets, so it can far exceed the request-body limit. Import archives are therefore uploaded in chunks to blob storage (FR-ASSET-01) and are not sent as a request body. They are limited by `STORYCREEP_IMPORT_MAX_BYTES`, which defaults to 2 GB and is plan-based in hosted mode, with the zip-bomb guards of NFR-SEC-13 scaled to it. The export dialog shows the archive size and warns when it exceeds the instance's own import limit.

  **Export.** A job builds the archive into the asset store (plan note N90). Only the user who asked for it reads or downloads it, and it is deleted after 7 days. A user has one export of a project on its way at a time. Assets and the release history are included unless left out. Nothing in the project's trash is exported, though a play state is held as it was saved, so its cursor, values, and their names may name what has gone to the trash since, which a load drops and reports (FR-PLAY-05). An archive of a release holds that release's files, which have no folders, component descriptions, quests, or other draft-only data, and today's comments, play states, and canvas annotations about what the release still has: a comment whose thread's target is in the release, a play state with no cursor or whose cursor's node is in it, and an annotation whose board is in it. The others are left out, and the archive's manifest and README count them, except what is in the trash, which is neither exported nor counted, as a thread whose target the draft has deleted since. The content-only profile also names nobody: it leaves out who published each release and who muted each finding.

  **Import.** A user uploads the archive in chunks of 8 MiB, in any order and again after an interruption, and hands the whole upload to a job (plan note N91). A user has one import of a workspace on its way at a time, and only they read it, for 7 days. The job checks the whole archive before it writes anything, then writes the project in one transaction, its draft through the commands that any other content goes through (§10.4), and that transaction ends the import, so a crash leaves either nothing or a finished import. An archive of a release imports as a project whose draft is that release. An archive without its assets imports without the references to them, which the report counts. An archive may hold at most 4,000 assets and name at most 10,000 people outside the workspace, and is refused past either; the export warns when its archive holds more assets than that. A release in an archive holds no asset's file, which no build writes, and an archive with one is refused.

  Users referenced by the archive (comment authors, snapshot publishers) who are not members of the target workspace are attributed to an "imported user" identity carrying the display name from the archive, one for each person and name in each workspace, which nobody can sign in as. The feedback of a playtest (FR-PLAY-07), which has no author, keeps the version, the link's name, and the tester's name that it says; the playtest links themselves, which are credentials, are in no archive. An ID that names an account elsewhere on the instance is not kept, since showing that account's name would tell the importer about another workspace.
- **Acceptance criteria:**
  - AC1 — Export → import → export produces semantically identical data (deep comparison ignoring IDs and timestamps).
  - AC2 — Importing an archive from a newer schema version than the server supports is refused with a clear message.
  - AC3 — Importing an archive from an older supported version applies migrations.
  - AC4 — A 1 GB archive (the `large` fixture with 30 releases and 900 MB of assets) uploads in chunks, survives an interrupted upload by resuming, imports within the job timeout, and reports progress.
  - AC5 — Comments, play states, and canvas annotations are included by default so that an export is a complete backup; an **exclude** option produces a content-only archive. Both profiles are offered in the export dialog and as an API parameter, and both import cleanly.
  - AC6 — Because included comments carry author display names, the export dialog, the API documentation, and the generated archive's `README` state that a full export contains personal data.
  - AC7 — Instance-move test: export a project from instance A and import it into an empty instance B with the default policy. Project, entity, and snapshot IDs are identical, a save state produced on A loads on B with nothing dropped, and pulling the pinned snapshot from B yields files byte-identical to those pulled from A.
  - AC8 — Importing the same archive a second time into the same instance applies `remap` automatically, and the two projects share no ID.
  - AC9 — An `editor` submitting an import receives 403, the same as for project creation. An import into a workspace at its `projects` limit returns 409 `limit_exceeded` and creates nothing.
  - AC10 — Fixture: an archive with an unused project ID whose node and snapshot IDs are copied from a project in another workspace. The import applies `remap` and completes, no primary-key error occurs, the two projects share no ID, and the report is identical to that of any other remapped import.
  - AC11 — Fixtures: an imported `ready` snapshot with a tampered file, an AST that references an undeclared variable, or an `astVersion` above the server's supported version. Each import is refused with the snapshot version and the failed check named, and no row is written.
  - AC12 — Fixture: an archive with a non-empty section that the importing server cannot import. Until FR-EDIT-12 exists, this is an `annotations` section holding one frame. From then on, it is a test-only section that only test builds declare and no importer handles, in the same way as the synthetic schema version (FR-DATA-03). The import is refused with a message naming the section, and no row is written.

#### FR-DATA-02 — Workspace export
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-DATA-01
- **Requirement:** An owner can export an entire workspace (all projects, members list, comments, audit log, assets) as a single archive, produced by a background job and delivered as a time-limited download.

  An owner asks for the export with `POST /api/v1/workspaces/{id}/exports`, and a job builds the zip into the asset store, as it builds an authoring export (FR-DATA-01, plan note N93). The archive holds each project of the workspace outside its trash, archived ones too, as a full authoring export of its draft, with its comments, play states, canvas annotations, release history, and assets, which the project import takes as it is; the members, guests too, with their display names, email addresses, roles, and grants (FR-TEN-04); every entry of the workspace's audit log made by the time that its reading began, with each entry's IP address and user agent, whatever the plan's `audit_export` feature, which is the audit log's own export (FR-TEN-08); and the workspace's own assets. Its manifest names the projects in the trash, which it does not hold, as nothing in a trash is exported. Its JSON files are in a format with a version of its own, which `schema/workspace` documents with a JSON Schema. The archive contains personal data, which the workspace's settings, the API documentation, and its README say. Only the owner who asked for it reads or downloads it, signed in and while they are an owner, and it is deleted 7 days after it was asked for. A user has one export of a workspace on its way at a time, and its routes are session-only, as no scope of an API token grants it (FR-AUTH-04).
- **Acceptance criteria:** AC1 — The export contains every project the workspace owns. AC2 — The download link expires (default 7 days) and requires authentication. AC3 — The export is machine-readable (JSON) and documented.

#### FR-DATA-03 — Schema versioning and migrations
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-DATA-04
- **Requirement:** The published JSON format carries an integer `schemaVersion`. The server implements forward migrations (old → new) for stored content and renderers for at least the two most recent schema versions on export (down-rendering). Each migration is a pure function with fixtures for both directions where down-rendering is supported. The policy for breaking changes, deprecation, and support windows is documented (§6.4). Until a second published schema version exists, criteria that need two versions (here; FR-DATA-01 AC2 and AC3; FR-SYNC-01 AC2; FR-SYNC-07 AC1, AC2, and AC4) are verified against a test-only synthetic version. It is numbered one above the newest real version and is renumbered before a real version takes that number, so the two never share one. It is defined only in test code and in fixtures kept outside the published `/schema` tree, it is served only by test servers, and it is never part of a release build or of the packaged addon.
- **Acceptance criteria:**
  - AC1 — Every schema version has a fixture project; CI migrates each fixture to the current version and validates it.
  - AC2 — A migration never loses data silently: anything that cannot be represented is reported in a migration log stored with the project.
  - AC3 — Down-rendering to the previous version either succeeds or fails explicitly, never produces data the older schema cannot express.

#### FR-DATA-04 — Published JSON Schema
- **Priority:** Must · **Phase:** MVP · **Depends on:** —
- **Requirement:** JSON Schema documents for the published game format, the authoring export format, the expression AST, the diff structure, and the save-state format, versioned and published at a stable URL and in the repository under `/schema`. Generated from the Go types in CI and committed; drift fails the build.
- **Acceptance criteria:**
  - AC1 — Every snapshot build validates its output against the schema before the snapshot becomes `ready`.
  - AC2 — The TypeScript types used by the web app are generated from the same schemas.
  - AC3 — Schemas carry `$id` with the version so consumers can pin.

#### FR-DATA-05 — Backup and restore
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-06
- **Requirement:** Documented backup procedure for self-hosting, a `storycreep backup` CLI producing a consistent archive of the database and the asset directory or bucket while the instance runs, a `storycreep restore` counterpart, and a documented, tested restore drill. The server's image has no `pg_dump`, so the archive is a zip that `storycreep restore` alone reads (plan note N120): every table's rows, as `COPY` writes them, read in one snapshot of the database, which the backup takes under the migration lock, shared, the sequences, and the migration that the database had applied last; and every file of the store, of which the instance deletes none from before the backup's snapshot until the backup has copied them, so that the archive holds every file that a row of the snapshot refers to. `--output -` writes the archive to standard output, which a container without a shell gives the host. A restore checks the whole archive first, and refuses a database that the server's logins are connected to; it drops the database's schema, builds the tables with the server's own migrations up to the archive's, loads the rows, checks every foreign key, writes the files, and then applies the migrations that the archive's database lacked. It refuses an instance that holds data unless `--replace`: a database with an account or a workspace, or with tables but not those of the server's migrations, as another program's, or a store that holds files, or that another database claimed within the week. A restored database is another database to the orphan collection of the assets' blobs (ADR-009), so the restore claims the asset store for it, and the drill restores into a store of its own, so that neither instance deletes the other's files. A backup records its time in the instance's row (§5.3), which `storycreep doctor` shows, and the instance admin screen's warning reads (FR-ADMIN-03, R13).
- **Acceptance criteria:**
  - AC1 — An integration test backs up a seeded instance, restores into an empty one, and asserts equality of projects, snapshots, members, and assets.
  - AC2 — The CLI refuses to restore into a non-empty instance without an explicit flag.
  - AC3 — Backup works while the instance is running.

---

### 4.22 Instance administration and deployment (FR-ADMIN)

#### FR-ADMIN-01 — Single image, configuration-driven modes
- **Priority:** Must · **Phase:** MVP · **Depends on:** —
- **Requirement:** One container image serves both modes. `STORYCREEP_MODE=self-hosted|hosted` plus discrete flags control: public site, signup policy, entitlement enforcement, billing, email, object storage, and multi-workspace signup. Configuration is read from environment variables with an optional file; all keys are documented with defaults and validated at startup, failing fast with a clear message.
- **Acceptance criteria:**
  - AC1 — Starting with an invalid or missing required key exits non-zero with a message naming the key.
  - AC2 — A test boots the binary in both modes and asserts the documented behavioural differences (public site, signup, entitlements).
  - AC3 — No code path branches on mode outside a central capability-resolution layer; a lint test asserts `STORYCREEP_MODE` is read in exactly one package.
  - AC4 — The image runs as a non-root user and contains no build toolchain.

#### FR-ADMIN-02 — First-run setup
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-01, FR-AUTH-01
- **Requirement:** On an empty database, the instance presents a one-time setup flow: create the first owner account, name the first workspace, choose signup policy, and optionally configure SMTP and storage, an S3-compatible bucket for the assets' files (FR-ASSET-01), without which they are stored on local disk. Alternatively, all of this can be provided via environment variables for unattended deployment. The setup route is disabled permanently once setup completes. Until then, account registration is refused whatever the signup policy, so the first account is always the setup owner. Completing setup through the setup route needs a one-time setup code, which the server writes to its log while setup is pending, so that whoever first reaches a new instance cannot make themselves its administrator; unattended setup needs none. The setup owner is an instance admin, and the first workspace is the owner's personal workspace (FR-TEN-01). The chosen signup policy is stored with the instance, and `STORYCREEP_SIGNUP` overrides it for as long as it is set (FR-AUTH-01), as the configuration's SMTP server and asset storage override the ones that setup chose. A database that already has accounts when it is upgraded to a release with setup counts as set up. `GET /api/v1/instance` says whether setup is pending, and every page of the web app leads to its setup screen until it completes, which asks for each of these but what the configuration sets, and signs in as the owner once setup completes (plan note N61).
- **Acceptance criteria:**
  - AC1 — After setup, the setup route returns 404 for everyone.
  - AC2 — Unattended setup via env vars produces the same state as the interactive flow.
  - AC3 — The setup flow cannot be reached concurrently to create two owners (guarded by a transaction).
  - AC4 — With `STORYCREEP_SIGNUP=open` on an empty database, `POST /api/v1/auth/register` returns 403 `setup_required`, creates no account, and the setup route stays available.

#### FR-ADMIN-03 — Instance admin screens
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-02
- **Requirement:** An instance-admin area (separate from workspace admin) showing version and build info, database and migration status, job queue health, storage usage, user and workspace lists with the ability to suspend or delete, email configuration test, and the current effective configuration with secrets redacted. Its routes are under `/api/v1/admin`, session-only, and refuse a user who is not an active instance admin, a workspace's owner or admin among them, with 403 `instance_admin_required` (plan note N121):
  - **Overview.** The server's version and build, PostgreSQL's version, the last migration applied and those pending, the job queue's counts by kind and by state, and how long the oldest due job has waited, the counts of accounts and workspaces by status, of projects, assets, and ready releases, and the storage that the workspaces' usage meters (FR-ENT-02), counted through the maintenance path (§5.4), which name nothing that they hold, whether the instance sends email, and a warning while no backup has been taken, or the last is more than 7 days old, as `storycreep doctor` warns (FR-DATA-05, R13).
  - **Configuration.** Every key's effective value and where it came from, a secret key's redacted, and the user and the password of a URL in any other value replaced by `<redacted>`, the capabilities that it resolves to (§10.3), and its warnings.
  - **Email test.** A test message to the signed-in admin's own address, never to another, through the instance's SMTP server, which answers with the server's refusal where it does not take the message.
  - **Accounts.** The list of accounts, but the imported identities' (plan note N91), by status and by a search of address and name. An admin suspends an account, which revokes its sessions and refuses its every sign-in, session, and API token, as the status `suspended` does, until an admin lifts the suspension; deletes it as its user's own deletion does (FR-GDPR-02), without its password and without a cancel link, with the same refusal of a sole owner (409 `sole_owner`) and the same workspaces deleted with it, so that only an admin cancels it during its grace period, and makes a pending deletion of its user's the admins' alone to cancel, keeping its times, which its user's link then no longer cancels; and cancels a pending deletion of an account, whoever asked for it. An account whose deletion's grace period has passed, which the hard deletion takes, is changed no more (404 `not_found`). An account suspended when its deletion is cancelled is suspended again. A suspended account counts as no owner of its workspaces, for another owner's account deletion (409 `sole_owner`) and for the last-owner rule (FR-TEN-02), as one whose deletion is pending does (FR-GDPR-02), as only an admin makes it active again. No admin suspends or deletes their own account in the area (409 `own_account`). An admin turns off an account's two-factor authentication (FR-AUTH-06), for a user who lost both the authenticator app and the recovery codes, their own too, and the list says which accounts have it. The reset and verification links of FR-AUTH-03 are taken there, where the instance sends no email.
  - **Workspaces.** The list of workspaces, with their members, projects, and storage counted through the maintenance path. An admin suspends a workspace, which every route of it, of its projects, its API tokens, and its invitations then answers for every member as though it did not exist, as while its deletion is pending (FR-TEN-05 AC1), so that neither its owners nor an instance admin acting as its owner where `STORYCREEP_INSTANCE_ADMIN_ACCESS` is on (FR-TEN-05's routes) list or cancel a pending deletion of it either, which an admin cancels in the area, while what it holds stays and its retention (FR-GDPR-03) still applies, until an admin lifts the suspension, but an export of it, or an import into it, that is on its way may fail, as while its deletion is pending, and is not resumed by the lift; deletes it as its owner's deletion does (FR-TEN-05), but so that its owners neither list nor cancel the deletion; and cancels a pending deletion, whoever asked for it. A workspace deleted with its only member's account, which the account's cancellation restores, an admin neither restores nor deletes apart from the account (409 `deleted_with_account`), nor lists or cancels as its owner where `STORYCREEP_INSTANCE_ADMIN_ACCESS` is on (FR-TEN-05's routes, 404 `not_found`), but deletes or restores the account. Nor does an admin cancel the deletion of a workspace none of whose owners' accounts is active or suspended, as each owner's account's deletion is pending, which their hard deletion would leave without an owner, or without a member (409 `last_owner`), but cancels an owner's account deletion first. A suspended workspace counts as an active one for its owners' account deletions (FR-GDPR-02 AC4), whose refusal says that it is suspended, as its owners cannot reach it to hand it over, and one deleted with its only member's account comes back with the account's cancellation as suspended, which the page of the cancel link says.
  - **Audit.** Each change is recorded (`account.suspend`, `account.unsuspend`, `account.delete`, `account.restore`, `auth.two_factor_reset`, `workspace.suspend`, `workspace.unsuspend`, `workspace.delete`, `workspace.restore`, `instance.job_retry`, `instance.job_cancel`, `instance.email_test`), and where `InstanceAdminUI` is operator-only (§10.3), every request of an instance admin to the area, the link routes of FR-AUTH-03 among them (`instance.admin_access`, AC3). In hosted mode an instance admin is an operator account: only the operator's `storycreep create-user --instance-admin` and `grant-role` make one, and nothing in the area grants the role.
  - **Web app.** The area's pages are under `/app/admin`, and the navigation leads to them only for an instance admin, whose account says so (`instance_admin` of `GET /api/v1/auth/account`).
- **Acceptance criteria:** AC1 — Instance-admin routes are inaccessible to non-instance-admins (403) and absent from their navigation. AC2 — Secrets are redacted in all output including logs and the config screen. AC3 — In hosted mode, instance admin is restricted to operator accounts and every access is audited.

#### FR-ADMIN-04 — Migrations
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-01
- **Requirement:** Database migrations are embedded in the binary, run automatically at startup by default (lock-guarded so concurrent instances are safe), and can be run explicitly via CLI with `--no-auto-migrate`. Migrations are forward-only and tested for both fresh installs and upgrades from the previous release.
- **Acceptance criteria:**
  - AC1 — Two instances starting simultaneously against an un-migrated database result in exactly one migration run and both instances healthy.
  - AC2 — CI upgrades a database seeded by the previous release and runs the full test suite against it. Until the first release exists, the seed comes from the migrations on the main branch, so every new migration is still tested as an upgrade. A migration merged to the main branch is immutable: CI fails a pull request that changes or deletes one, because neither the upgrade test nor an upgraded database would ever run the edited version. The previous release is the newest one that the change descends from, and its seed is its migrations.
  - AC3 — A failed migration leaves the database in a defined state and the instance refuses to serve traffic.

#### FR-ADMIN-05 — Health, readiness, and metrics
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-01
- **Requirement:** `/healthz` (process alive), `/readyz` (database reachable, migrations applied, queue reachable), `/metrics` (Prometheus, optionally protected or disabled), and `/version`. Structured JSON logs with request ID propagation.
- **Acceptance criteria:** AC1 — `/readyz` returns 503 while migrations are pending. AC2 — Metrics include request rate/latency/error counters, command throughput, WebSocket connections, job queue depth and failures, and snapshot build duration. AC3 — `/metrics` is disabled or protected by default in hosted mode.

#### FR-ADMIN-06 — CLI
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-01
- **Requirement:** The same binary provides subcommands: `serve`, `migrate`, `create-user`, `grant-role`, `reset-password`, `reset-2fa`, `create-token`, `export`, `import`, `backup`, `restore`, `validate-config`, `doctor`, `support-bundle`. `reset-2fa` turns off the two-factor authentication of an account, whatever its status, for a user who lost both the authenticator app and the recovery codes (FR-AUTH-06), as the operator whom 2FA locked out of their own account cannot in the instance-admin area.
- **Acceptance criteria:** AC1 — Every subcommand has `--help` and non-zero exit codes on failure. AC2 — `doctor` checks database connectivity, migration state, storage writability, SMTP (if configured), and disk space, and prints actionable results.

#### FR-ADMIN-07 — docker-compose distribution
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ADMIN-01, FR-ADMIN-04
- **Requirement:** A published `docker-compose.yml` with exactly two services (app, PostgreSQL), named volumes for database and assets, documented environment variables, a healthcheck, and a documented upgrade procedure (pull image, restart, migrations run automatically, with a backup reminder). Each release has an image of its own, tagged with its version, which never changes, and the release's `docker-compose.yml` runs that image, so that an instance changes its version only as its operator upgrades it (plan note N127).
- **Acceptance criteria:**
  - AC1 — On a clean machine, `docker compose up -d` yields a usable instance reachable on the documented port, with no additional configuration beyond a database password.
  - AC2 — Images are published for `linux/amd64` and `linux/arm64`.
  - AC3 — An end-to-end CI job runs the compose file and executes a smoke test (sign in, create project, publish, export).

---

### 4.23 Entitlements and metering (FR-ENT)

#### FR-ENT-01 — Entitlement layer
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-01
- **Requirement:** A plan definition maps a workspace to limits (projects, members, storage bytes, snapshots retained) and feature flags (SSO, real-time collaboration, audit export, …). A single `entitlements.Check(ctx, workspaceID, key)` / `Limit(...)` API is used by all enforcement sites. Self-hosted mode resolves every workspace to the `unlimited` plan by default, with optional instance-level caps. Boards, nodes, and API requests are metered (FR-ENT-02) but are not plan limits (ADR-010); request rates are bounded by the operational rate limits of FR-API-04 and NFR-SEC-06.
- **Acceptance criteria:**
  - AC1 — Every limit has exactly one enforcement site, covered by a test asserting the limit is reached and the error names the limit and current usage. A limit whose enforcing requirement belongs to a later phase (`snapshot_retention`, FR-SNAP-06) is marked inert in the plan file until that phase, and the test asserts that no enforcement site passes it to `Check` or `Limit`. Reading the plan file as data (the loader, the pricing page, the AC4 shape test) is not enforcement.
  - AC2 — With `STORYCREEP_MODE=self-hosted`, all limits are unlimited and all features enabled unless explicitly configured otherwise.
  - AC3 — Plan definitions live in one declarative file used by the server, the pricing page, and the tests.
  - AC4 — The plan file expresses the settled shape (ADR-010): plans `unlimited` (self-hosted), `free`, `team`, `studio`; `members` is the billable metric; `projects`, `storage_bytes`, and `snapshot_retention` are limits; `collaboration`, `sso`, and `audit_export` are feature flags. Numeric values are placeholders until Phase 3 and are not referenced anywhere outside the plan file.

#### FR-ENT-02 — Usage metering
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ENT-01, FR-JOBS-01
- **Requirement:** Counters per workspace for projects, boards, nodes, members, storage bytes, snapshots, and API requests. Commands record changes as append-only `usage_delta` rows, never by updating a counter in place (§5.7). A periodic rollup job folds deltas into `usage_counter` by deleting them and adding their sum in one transaction (§5.7), and a reconciliation job corrects drift. A usage endpoint and a workspace settings screen show current usage against limits. Enforcement has two modes:
  - **Exact:** the low-rate keys (`projects`, `members`, `snapshots`) are counted exactly while holding a per-workspace advisory lock. Creating these is rare, so serialising it costs nothing.
  - **Approximate:** the high-rate keys (`boards`, `nodes`, `storage_bytes`) are counted through deltas without locking. Of these, only `storage_bytes` is a limit (FR-ENT-01), checked against counter plus pending deltas. A burst of concurrent uploads may exceed it by at most the number of uploads in flight. This is accepted and documented, because plan limits are commercial, not safety limits.
- **Acceptance criteria:** AC1 — Reconciliation corrects deliberately corrupted counters. AC2 — Usage is readable through the API by workspace admins. AC3 — Counter updates do not serialise writes on a hot row: in a lock-monitoring test, 16 concurrent sessions creating nodes in one workspace (across two projects) record no lock waits attributable to usage tracking. AC4 — After rollup, `usage_counter` equals a full recount, and usage reads before rollup (counter plus pending deltas) are also exact. AC5 — Race test: a command inserts a delta, the rollup job runs and commits while that command is still open, then the command commits. The delta is reported as pending, the next rollup folds it, and at no point is it missing from or double-counted in usage.

#### FR-ENT-03 — Limit enforcement UX
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-ENT-01
- **Requirement:** Reaching a limit produces a 409 with code `limit_exceeded`, the limit name, current usage, and (hosted) an upgrade link; the UI shows a specific message rather than a generic failure. The storage limit, which an upload reaches, produces a 413 with code `storage_limit_exceeded` and the same details instead (FR-ASSET-02 AC4). Soft warnings appear at 80% of a limit.
- **Acceptance criteria:** AC1 — Every `limit_exceeded` and `storage_limit_exceeded` response carries the limit key and numbers. AC2 — Self-hosted instances never show upgrade prompts.

#### FR-ENT-04 — Billing integration
- **Priority:** Must · **Phase:** SaaS · **Depends on:** FR-ENT-01, FR-ENT-02
- **Requirement:** Subscription management via a payment provider supporting EU VAT and SEPA, with plan changes, invoices, dunning, and webhook-driven entitlement updates. All billing code sits behind the entitlement interface and is compiled out or inert in self-hosted mode.
- **Acceptance criteria:** AC1 — A self-hosted instance makes no requests to the payment provider and exposes no billing routes. AC2 — Webhooks are signature-verified and idempotent. AC3 — A failed payment degrades to a read-only workspace after a documented grace period, never deletes data.

---

### 4.24 Localisation of the product UI (FR-I18N)

#### FR-I18N-01 — Externalised strings
- **Priority:** Must · **Phase:** MVP · **Depends on:** —
- **Requirement:** All user-facing strings in the web app, the marketing site, server-generated messages (emails, API error messages intended for display), and the Godot addon UI come from message catalogs with stable keys and ICU message formatting. A CI check fails on hardcoded user-facing literals in the app source.
- **Acceptance criteria:** AC1 — The lint rule catches a newly added literal in a test fixture. AC2 — Pluralisation and interpolation use ICU, verified for English and Czech plural rules. AC3 — Catalog extraction is reproducible and produces no diff when nothing changed.

#### FR-I18N-02 — Locale selection
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-I18N-01
- **Requirement:** Locale resolution order: user preference → `Accept-Language` → instance default → English. Dates, numbers, and relative times are locale-aware. The chosen locale applies to emails and exports where applicable. The preference is the account's, a locale with a catalog, which `GET /api/v1/auth/account` reads and `PATCH /api/v1/auth/account` sets or clears; the web app resolves its locale before it shows a page, and saving another preference shows the page in it at once, without a reload (plan note N61).
- **Acceptance criteria:** AC1 — Changing the preference updates the UI without reload and persists. AC2 — An unknown locale falls back to English without errors.

#### FR-I18N-03 — Czech catalog
- **Priority:** Must · **Phase:** v1 · **Depends on:** FR-I18N-01
- **Requirement:** Complete Czech translation of the tool UI, marketing pages, and key docs, with a translation workflow (files in the repository, contributor instructions) and a coverage report.
- **Acceptance criteria:** AC1 — Coverage ≥98% of keys; missing keys fall back visibly only in development, silently in production. AC2 — A screenshot test suite catches layout breakage from longer strings.

---

### 4.25 Compliance and privacy (FR-GDPR)

#### FR-GDPR-01 — Personal data export
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-DATA-02
- **Requirement:** A user can request an export of their personal data (account, memberships, authored content references, comments, audit entries about them) as a machine-readable archive, produced by a job and delivered as an expiring download.

  A user asks for the export with `POST /api/v1/auth/account/data-exports`, and a job builds the zip into the asset store, as it builds a workspace export (FR-DATA-02, plan note N94). The archive holds what the "In export" column of the inventory (§9.6) says of the user, from every workspace, whether or not the user is still a member of it, and from the projects in the trash too, which the job reads through the maintenance path (§5.4), since no transaction of one workspace sees another, and the audit log of a workspace that the user has left holds entries about them (AC4). The invitations to the user's address are held once the account has verified it, as anyone may have registered an address that is not verified, and those that the user accepted either way. An audit entry whose actor is the user is held whole. An entry about the user, their account, one of their memberships, or one of their API tokens, whose actor is someone else, or nobody, holds its action, result, and time, and its actor as a label of the role that the action needs: "a workspace admin" for an owner's or an admin's change of a member's role, grants, or tokens, or their removal, and "an instance administrator" for an instance admin's or the operator's, who acts through the command line; a failed sign-in with the user's address names no actor, as anyone may have tried it. Its JSON files are in a format with a version of its own, which `schema/personal-data` documents with a JSON Schema. Only the user who asked for an export reads or downloads it, signed in, and it is deleted 7 days after it was asked for. A user has one export on its way at a time, its routes are session-only (FR-AUTH-04), and asking for one is recorded in the audit log as `account.data_export`.
- **Acceptance criteria:**
  - AC1 — The export is produced without operator involvement.
  - AC2 — For every field in the data inventory (§9.6), the export contains what the inventory's "In export" column specifies: the value itself, or, for credentials, only non-secret metadata. A test compares the archive against the inventory.
  - AC3 — The archive contains no credential material: no password hash, TOTP secret, recovery-code hash, session hash, or token hash. A test seeds each with a known value and asserts that neither the value nor its encoding appears anywhere in the archive. This keeps FR-AUTH-01 AC4 true.
  - AC4 — Fixture: an admin removes user U from a workspace, and U also logs in themselves. U's export contains U's own login entry with U's IP and user agent. The removal entry appears with action, result, timestamp, and the label "a workspace admin", and neither the admin's user ID, IP, nor user agent appears anywhere in the archive.

#### FR-GDPR-02 — Account deletion
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-05
- **Requirement:** A user can delete their account. If they are the sole owner of a workspace with other members, they must first hand ownership over, by promoting another member to `owner` (§5.6) or, from v1, by ownership transfer (FR-TEN-06), or delete the workspace. An owner whose own account deletion is pending does not count as an owner, for this check and for the last-owner rule (FR-TEN-02), so two owners can never both leave a workspace without one. Deletion is soft for 30 days, then hard. Content authored by the user remains (it belongs to the workspace) but is attributed to a tombstone identity; audit entries retain a pseudonymous actor ID for the audit retention period, documented in the privacy policy. An account whose deletion is pending can no longer be mentioned in a comment, as one that is not `active` (FR-COMMENT-02). Once the account is deleted, the notifications of which it is the recipient are deleted with it, and those that it made, by mentioning another member, stay without an actor; a comment's mention of the account stays in its body as the account's ID alone, since a mention stores no name, as audit entries keep the ID, and is shown as a former member, in a notification's preview as `@…`.
  A signed-in user deletes their account with `POST /api/v1/auth/account-deletion`, which gives the account's password as `current_password`, as a change of the password does, and is answered with 403 `wrong_password` otherwise; the request is session-only (FR-AUTH-04), and its cancellation needs no sign-in. The sole-owner check counts the owners whose accounts are active of each workspace that is not itself being deleted, and every other member, guests too; a workspace whose deletion is pending holds no account back, as deleting it is the other way to hand it over, and 409 `sole_owner` names each workspace that does, with its ID, name, and slug. The deletion is pending until `hard_delete_after`, 30 days on: the request revokes every session of the account, and no sign-in, session, or API token of the account is accepted meanwhile. A workspace whose only member is the account would be left to no one, so its deletion is pending with the account's, until the same moment, and cancelled with it; the workspaces' hard deletion takes none of them until the account's has taken the account. The request answers, and emails where the instance sends email, the link that cancels the deletion, `/app/cancel-deletion#token=…`, whose token is the account's ID and an HMAC-SHA256, with a key of the instance, of the ID and of the moment that the deletion was requested, so that it works for that deletion alone, while it is pending, and the database holds no copy of it (AC3); its page cancels with a button, rather than as it opens, through `POST /api/v1/auth/account-deletion/cancel`, which gives back the account, with all that it held but its sessions, and the workspaces deleted with it. Once the grace period has passed, an hourly job takes the account, which no cancellation then undoes, deletes the files of its personal-data exports, and then, through the maintenance path (§5.4), the accounts of the imported identities that stand for it in other workspaces' imports (FR-DATA-01), the invitations of every workspace to its address, and its row, whose foreign keys delete its memberships, sessions, API tokens, links, notifications, and exports, and leave what it wrote naming no one, which the API and its clients show as a former member, the tombstone identity; it revokes the open invitations that the account made, or whose link it was given, as removing a member does (FR-TEN-02). The audit log records the request (`account.delete`), its cancellation (`account.restore`), and the hard deletion (`account.purge`, without an actor), and its entries keep the account's ID, the pseudonymous actor, without its name or email address.
- **Acceptance criteria:**
  - AC1 — After hard deletion, no table and no published snapshot file contains the user's email, display name, or password hash. A test seeds the user with unique marker values and scans every column and every `snapshot_file`. Narrative text that authors typed is workspace content and is not personal data within this scan, which is why the markers are values that never appear in content. Audit entries survive with the user's ID only, because audit metadata never stores names or emails (§9.6). Snapshots the user published remain byte-identical and show the tombstone as publisher.
  - AC2 — Project content authored by the user is intact and shows a tombstone author.
  - AC3 — The grace period is cancellable by the user via a link that does not require login to a deleted account (signed token).
  - AC4 — A deletion request from the sole owner of a workspace with other members returns 409 `sole_owner` naming the workspace. After another member is promoted to `owner`, the same request succeeds. Fixture: owners A and B, and a third member. A requests deletion; B's deletion request then returns 409 `sole_owner`, and demoting B returns 409 `last_owner`. After A cancels, B's request succeeds.

#### FR-GDPR-03 — Workspace deletion and retention settings
- **Priority:** Must · **Phase:** MVP · **Depends on:** FR-TEN-05
- **Requirement:** Workspace deletion as in FR-TEN-05, plus configurable retention for the operation log (default: compacted after 180 days, keeping entity history summaries), audit log (default 365 days), trash (30 days), and idempotency records (24 h). Retention jobs are logged.
  Each workspace keeps three settings of its own, `retention` of `GET /api/v1/workspaces/{workspace_id}`, which its owners and admins change with `PATCH /api/v1/workspaces/{workspace_id}` (§5.6, "Workspace settings, retention") and its other members read, and a change of whose values is recorded in the audit log as `workspace.retention_change`, with the settings before and after it: `operation_log_days`, from 30 to 3,650, 180 by default; `trash_days`, from 1 to 365, 30 by default, of the projects' trash and of the workspace's, which applies at once to what is in the trash already, counted from its deletion, so that a shorter time lets the next purge, within the hour, take what has been there for longer, and a longer one, set before that purge has run, brings back what a shorter one would have let it take, the projects in the workspace's trash among it; and `idempotency_hours`, from 24 to 168, 24 by default, so that the log always outlasts the records. A setting that the workspace never set follows its default, and a change keeps the settings that it does not set. The audit log's retention is the instance's, `STORYCREEP_AUDIT_RETENTION_DAYS`, from 30 to 3,650 days, 365 by default, for every workspace's entries, for those of no workspace, and for those of the workspaces deleted for good, so that the admins whom the log records cannot shorten it; the workspace's settings show it beside its own. A job of each runs every hour and deletes what has passed its time as of its run, and each run logs what it deleted; the trash's purges, the pruning of the idempotency records, and the compaction read the workspace's settings in each of their transactions under a lock of its row that a change of them waits for, so that none deletes what a change that committed meanwhile keeps, and pass over a workspace whose deletion is due, which its hard deletion deletes whole, rather than wait for that deletion's lock of its row. The compaction deletes, in transactions of the workspace, the operations that applied longer ago than the workspace's retention of the log, by their `created_at`, whatever their seqs, and folds what each said of the entities that it changed into one summary per entity, `entity_history` (§5.3): how many of the dropped batches changed it, the first and the last of them, each with its seq, when it applied, and who applied it, and the entity's revision after the last, which later compactions add to; nothing reads the summaries yet, which keep for the activity feed (FR-TEN-09) who changed what, and when, of the history that compaction drops. It takes no lock of the project that the project's batches wait for, nor they one that it waits for: before it deletes anything, it locks `FOR KEY SHARE` the rows that the summaries' foreign keys check, the project's and those of the users whom the dropped operations, or the summaries that it adds them to, name, so that the hard deletion of the project or of an account, which locks them before the operations and the summaries, never deadlocks with it; it passes over a project whose time in the trash has passed, by the clock as it locks the project's row, or whose row the purge of the projects holds, and, until a later run, one that names a user whose account's hard deletion holds its row, rather than wait for them. With an operation it deletes what a restoration of the draft in it replaced (`draft_restoration`, FR-SNAP-05), whose undo is refused from then on. It needs the application's `DELETE` on `operation`, which it never updates. The audit log's retention deletes the old entries through the maintenance path (§5.4), the oldest first, at most 10,000 in a transaction, and records each transaction that deleted any as `audit.retention`, without a workspace or an actor, with how many it deleted and the time before which it deleted them.
- **Acceptance criteria:** AC1 — Retention jobs delete exactly the rows outside the window, verified with boundary fixtures. AC2 — Compaction never breaks undo for operations inside the retention window or the ability to reconstruct current state: the current state is in the entity tables, which compaction does not touch, and a batch's undo is in its answer (FR-EDIT-08), which applies whatever the log still holds, but for that of a restoration of the draft, which applies while the log keeps the restoration (FR-SNAP-05); a batch sent again while its idempotency record is kept, whose operation compaction has dropped, is answered without its undo, and a client that catches up on the log past a dropped operation is told to load the project again (`resync_required`). AC3 — Compaction never touches `applied_command`, so the `(command_id, seq)` pair of every command in every compacted batch is kept for the lifetime of the project, and FR-API-03 idempotency for applied commands never expires.

#### FR-GDPR-04 — Legal pages and processing terms
- **Priority:** Must · **Phase:** SaaS · **Depends on:** FR-PUB-01
- **Requirement:** Privacy policy, terms of service, sub-processor list, cookie statement, and a DPA available for self-service acceptance, all versioned with a change history. Self-hosted instances ship templates clearly marked as templates.
- **Acceptance criteria:** AC1 — Accepting the DPA is recorded with version, timestamp, and acting user. AC2 — The hosted service uses only strictly necessary cookies in the tool; any marketing analytics is cookieless and documented.

#### FR-GDPR-05 — Data residency
- **Priority:** Must · **Phase:** SaaS · **Depends on:** FR-ADMIN-01
- **Requirement:** Hosted data (database, object storage, backups, logs) resides in the EU; sub-processors are EU-based or covered by an adequacy decision/SCCs. The region is stated on the pricing and privacy pages.
- **Acceptance criteria:** AC1 — Infrastructure configuration pins EU regions and is checked in CI against a policy file. AC2 — No log or backup destination outside the EU exists in the deployment configuration.

---

### 4.26 Quests (FR-QUEST)

The requirements of this section are v1.1's (§12.7). Where a requirement below adds to another section, as to the entities of §5.3, the roles of §5.6, the language of §5.8, the published format of §6, or the addon's API of §8, the pull request that delivers it amends that section in the same change, and until then that section describes the product without it.

Before v1.1, a quest is a variable, or a component with runtime attributes, that its author gives a meaning by hand. That keeps its state, but nothing ties a task to its quest, says what makes a quest available, completes one, or lists the quests to a game. A quest as an entity of its own does.

#### FR-QUEST-01 — Quests and their tasks
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-COMP-02, FR-VAR-01, FR-TEXT-02, FR-TEXT-03, FR-PROJ-03, FR-PROJ-06, FR-EDIT-08, FR-DATA-01
- **Requirement:** A project has quests, each with tasks, which its members create, edit, order, delete, and restore, and keep in folders, as they keep components.

  **A quest** has a name of 1 to 100 characters, a key, a description, whether it completes itself (FR-QUEST-05), which a new quest does, its tasks, in order, and a condition that says when it is available (FR-QUEST-02), or none. Its key is an identifier of the expression language (§5.8.1), unique among the project's quests that are not in the trash, and is derived from the name where the quest is created without one, as a component's is (FR-COMP-02). The quests' keys are apart from every other kind's: a quest may have the key of a variable or of a component, since an expression names a quest after `quest.` (FR-QUEST-04). The description is rich text for the player, as a game's quest log shows it. It may show a global variable's and a runtime attribute's value (FR-TEXT-02) and mention a component (FR-TEXT-03), but not show a board's variable, since a quest belongs to no board: a description that does is stored, as any text that shows what its board does not read, and is the error `ref_dangling`, which names the quest (FR-DEP-03), so that the project does not publish. What a description shows and mentions is in the usage lists (FR-DEP-01, FR-COMP-04), and a variable or a component that one names is deleted only as one that a node's text names is (FR-VAR-04).

  **A task** belongs to one quest, which is fixed once it is created. It has a name of 1 to 100 characters, a key, unique among its quest's tasks that are not in the trash and derived as a quest's is, and whether it is optional, which a new task is not. The tasks' order is how the editor and a game list them: nothing holds the player to it. A quest and each of its tasks are entities of their own, each with its revision, so that two members change two tasks of one quest at once.

  **Limits.** A project has at most 500 quests, and a quest at most 50 tasks, that are not in the trash.

  Quests are content as variables and components are. The roles that manage those manage them (§5.6); every change is a command, with its undo (FR-EDIT-08); deleting a quest takes its tasks to the trash with it, and restoring it brings them back (FR-PROJ-06); the project's search finds a quest by its name, its key, its description, and its tasks' names and keys (FR-PROJ-03); and an authoring export, an import, and a duplicate of the project hold them (FR-DATA-01, FR-PROJ-01). `GET /api/v1/projects/{id}/quests` lists the quests, cursor-paged (FR-API-04), each with its tasks, in order, and without its description, and `GET /api/v1/projects/{id}/quests/{qid}` reads one whole.
- **Acceptance criteria:**
  - AC1 — A quest with the key of another quest that is not in the trash is refused with 409 `key_taken`, and so is a task with the key of another of its quest's. A quest with a component's or a variable's key is accepted, and so are tasks of one key in two quests.
  - AC2 — Creating, changing, moving, and deleting a quest or a task are each one command that an undo takes back exactly, the tasks' order among what it restores.
  - AC3 — Deleting a quest takes its tasks to the trash as one change, and restoring it brings back those that it took, in their order, and no task that was deleted before it.
  - AC4 — An authoring export imported into an empty instance gives the same quests, tasks, folders, and order, with their IDs, and a duplicate of the project gives them with IDs of its own.
  - AC5 — The 501st quest of a project and the 51st task of a quest are refused with an error that names the limit, and so is a restoration from the trash that would make one.

#### FR-QUEST-02 — When a quest is available
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-QUEST-01, FR-EXPR-02, FR-EXPR-03, FR-EXPR-05, FR-DEP-01, FR-VAR-03, FR-VAR-04
- **Requirement:** A quest may have a condition, its *Available when*, such as that a conversation happened: `visited(node("nd_…"))`. A quest **is available** while its status is `inactive` (FR-QUEST-04) and its condition holds, or it has none. That is worked out each time that it is asked for, and never stored, so that it is never out of date.

  The condition is an expression as a connection's is: of type `bool`, without effect, stored with its AST, checked as it is written and as what it names changes, and a release is not built while it does not compile. It differs in two ways:

  - **It belongs to no board.** It names global variables, components' runtime attributes, nodes of any board, for `visited` and `visits`, the game's pure functions, and the quests' state (FR-QUEST-04). A board's variable is unknown to it, as it is to another board, and `board.` is an error that says why.
  - **It reads no quest's `available`**, its own or another's, so that no quest's condition can lead back to itself. It may read a quest's status and whether a task is done, as a quest that follows another does: `quest.bring_the_oil.status == "completed"`.

  A usage list (FR-DEP-01, FR-COMP-04) names the condition by its quest, with no board and no node, a rename rewrites it (FR-VAR-03), and what it names is deleted only as what a connection's condition names is (FR-VAR-04).
- **Acceptance criteria:**
  - AC1 — A condition that names a board's variable, by its key or after `board.`, is refused by the editor and the server with an error at that name, and one that names a global variable of the same key compiles to the global one.
  - AC2 — The usages of a global variable that a quest's condition reads list the quest as a read, without a board or a node. Renaming the variable rewrites the condition, and deleting it is refused with 409 and that usage.
  - AC3 — A project with a quest whose condition does not compile has the error `expr_invalid`, which names the quest, and does not publish.
  - AC4 — A condition that reads `quest.<key>.available`, of any quest, does not compile, with an error that says so.

#### FR-QUEST-03 — Quests in releases
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-QUEST-02, FR-SNAP-03, FR-SNAP-04, FR-SNAP-05, FR-SYNC-02, FR-GODOT-03, FR-GODOT-04, FR-GODOT-05, FR-TEXT-05, FR-TEXT-06
- **Requirement:** A release holds the project's quests, sorted by ID, each with its key, its name, its description, as a node's text is held, whether it completes itself, its condition, with its source and its AST, and its tasks in their order, each with its ID, its key, its name, and whether it is optional. It holds no folder of them, as it holds none of the components.

  They are an optional field, `quests`, of `project/settings.json`, which the host functions of FR-EXPR-05 joined in the same way, and not a file of their own: the manifest's schema and the addon's check of a pulled file's path each name the files that a release may have, so that an addon of before v1.1 would refuse a release with another file, whether or not its story uses a quest. `schemaVersion` therefore stays 1 (§6.4). A project without quests leaves the field out, so that its files, and its content hash, are what they were.

  A release's `astVersion` counts the quests' conditions among its expressions. A runtime of before v1.1 loads a release whose expressions name no quest, and ignores its quests; it refuses one whose expressions do (FR-QUEST-04).

  A diff reports a quest and a task that was added, removed, or changed, with what of it changed, in the web app and in the addon (FR-SNAP-04, FR-SYNC-02, FR-GODOT-03), and a restoration of the draft gives the project the release's (FR-SNAP-05). The addon's `Validate` checks what a quest refers to (FR-GODOT-04). The text export and the writing statistics count a quest's name and description and its tasks' names, which the player reads, in the project's totals, and in no board's (FR-TEXT-05, FR-TEXT-06).
- **Acceptance criteria:**
  - AC1 — A project without quests builds files that are byte-identical to those that it built before v1.1.
  - AC2 — A release that declares quests, and whose expressions name none, loads in a runtime that supports `ast_version` 2, and plays as it did without them.
  - AC3 — The server's and the addon's diffs of two releases between which a quest was added, one removed, one renamed, and the order of one's tasks changed report the same four changes.
  - AC4 — Restoring the draft from a release gives each of its quests and tasks back with its ID, its order, and its condition, takes those that it lacks to the trash, and one undo takes all of it back.

#### FR-QUEST-04 — Quest state in expressions
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-QUEST-03, FR-EXPR-04, FR-VAR-03, FR-VAR-04, FR-PLAY-06, FR-GODOT-06, FR-GODOT-07
- **Requirement:** An expression reads a quest's state, and a script changes it, by names that start with `quest.`:

  | Name | Type | A script may set it | What it is |
  | --- | --- | --- | --- |
  | `quest.<quest>.status` | `string` | yes, with `=` | `inactive`, `active`, `completed`, or `failed` |
  | `quest.<quest>.available` | `bool` | no | whether the quest is available (FR-QUEST-02) |
  | `quest.<quest>.<task>.done` | `bool` | yes, with `=` | whether the task is done |

  ```
  quest.bring_the_oil.available
  quest.bring_the_oil.status = "active"
  quest.bring_the_oil.buy_oil.done = true
  ```

  Every quest starts `inactive`, and every task not done. A script may set a quest to any status from any other, as a quest that failed is taken up again, and setting a status changes no task. A status that is set to, or compared with, a string literal that is none of the four is an error that lists them, so that a misspelt status is found as it is written.

  **Names.** A name of three parts that starts with anything but `cmp`, and every name of four, is an error of the language without quests (§5.8.1), so that no expression that compiles changes its meaning. `quest` is no reserved word: `quest.mood` is the attribute `mood` of a component whose key is `quest`, as it was. Changing a quest's or a task's key rewrites every expression that names it, as a variable's rename does (FR-VAR-03), and deleting a quest or a task that an expression names is refused with its usages, unless it is forced (FR-VAR-04).

  **Version.** An AST holds a quest's `status` or `available`, and a task's `done`, by the entity's ID. Both are of `ast_version` 3, so that a runtime of before v1.1 refuses a release whose expressions name a quest at pull and at load, and never in the middle of an evaluation (FR-EXPR-04).

  **Evaluation.** `available` evaluates the quest's condition when it is read, with the state as it is then, and with a step budget of its own (§5.8.6). A runtime error in it is reported as any is, and names the quest in place of a node (§5.8.7). A change of a status or of a task emits an event, `quest_changed` or `task_changed`, as a variable's change does, and only where the value changes. `reset()` gives every quest and every task its first state.

  **Saves.** A save state holds the status of each quest and whether each task is done, by their IDs (§8.5), in fields that a state of before v1.1 does not have, and `stateVersion` stays 1. Loading reads them by the rules of variables: what no longer exists is dropped, and what the state does not hold, as every quest of a state of before, has its first state, and each is reported.
- **Acceptance criteria:**
  - AC1 — The conformance suite has scenarios of a quest's status, its tasks, and its availability, read and changed by scripts and by the game, through `reset()`, a save, and a load, and they pass in Go, in TypeScript, and in GDScript under each supported version of Godot.
  - AC2 — A release whose expressions name a quest declares `astVersion` 3, and a runtime that supports 2 refuses it with `ast_unsupported` and loads nothing.
  - AC3 — Setting `available`, setting or comparing a status with `"activ"`, and naming a quest or a task that the project does not have are each an error at that place, and the last lists near matches.
  - AC4 — A state saved against a release before a quest was added loads with the quest `inactive`, and reports it as defaulted. One that holds a quest that was deleted since reports it as dropped.
  - AC5 — In a project with a component whose key is `quest`, each expression that compiled before v1.1 compiles to the same AST.
  - AC6 — Changing the key of a quest, and that of a task, rewrites each expression that names it, in one command that an undo takes back. Deleting one that an expression names is refused with 409 and its usages.

#### FR-QUEST-05 — Quests that complete themselves
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-QUEST-04
- **Requirement:** A quest that completes itself becomes `completed` once it is `active` and each of its tasks that is not optional is done. The runtime looks at a quest after each write of its status or of one of its tasks, by a script or by the game, and completes it there, before the script's next statement, so that what follows reads `completed`. Nothing else completes a quest: no condition is watched, and a load sets the state as it was saved and completes nothing.

  A quest that has no task, or optional ones alone, does not complete itself, as it would as soon as it started. Tasks may be done before the quest starts, as where the player finds the oil first, and the quest then completes as it becomes `active`. A task that is set back to not done leaves a completed quest completed. A completed quest that is set to `active` again with its tasks still done completes at once, so a script that starts a quest over sets its tasks back first. A quest that does not complete itself stays `active` until a script or the game says otherwise, as one that ends with a conversation does.

  Each criterion below is a scenario of the conformance suite (§8.6), which the three runtimes pass.
- **Acceptance criteria:**
  - AC1 — A script that does the last required task of an active quest, and then reads the quest's status in its next statement, reads `completed`. `task_changed` comes before `quest_changed`.
  - AC2 — An optional task that is not done does not keep the quest from completing, and a quest whose tasks are all optional does not complete itself.
  - AC3 — A quest whose required tasks are all done while it is `inactive` stays so, and completes as it is set to `active`.
  - AC4 — A quest that does not complete itself stays `active` with every task done. One that does, and is set from `completed` to `active`, is `completed` again where its tasks are still done, and stays `active` where a script set a required one back first.
  - AC5 — Loading a state in which an active quest's required tasks are all done leaves it `active` until the next write of it.

#### FR-QUEST-06 — Quests in the editor
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-QUEST-02, FR-QUEST-04, FR-EXPR-01, FR-OFF-02, FR-OFF-03, FR-OFF-04, FR-PUB-03
- **Requirement:** A project has a page, **Quests**, beside its variables and its components: its quests in their folders, with a filter, and the panel of the one chosen, with its name, its key, its description, **Completes itself**, **Available when**, its tasks, which are added, renamed, ordered, made optional, and deleted there, and where the quest and each of its tasks are used. The page works by keyboard and by touch, and offline on a pinned project, with its changes queued, replayed, and reviewed as a variable's are (FR-OFF-03, FR-OFF-04), and in the demo (FR-PUB-03).

  The expression editor knows the names of FR-QUEST-04 wherever it knows a variable's: it offers them as they are typed, with what each is, the guided picker tests a status by the four there are, and `available` and `done` as true or false, the plain-language reading says them, as "*Bring the oil* is available", and the names that an expression refers to list each quest and task with its usages.
- **Acceptance criteria:**
  - AC1 — A quest with two tasks and a condition is made, its tasks are put in another order, and one is made optional, with the keyboard alone, and by touch on the tablet's layout.
  - AC2 — A quest that was created and changed offline is on the server after the reconnection, and a change of a field that another member changed meanwhile is held for review, with both values.
  - AC3 — The guided picker builds `quest.bring_the_oil.status == "completed"` and `quest.bring_the_oil.available` without a letter of the expression being typed.
  - AC4 — In *Available when*, the editor offers no variable of a board and no quest's `available`.

#### FR-QUEST-07 — Quests in play mode
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-QUEST-05, FR-QUEST-06, FR-PLAY-02, FR-PLAY-03, FR-PLAY-04, FR-PLAY-05, FR-PLAY-07
- **Requirement:** Play mode lists the project's quests among its values, each with its status, whether it is available, and its tasks. The author sets a status and a task there, which completes a quest as a game's own change does (FR-QUEST-05), filters them by name, and sees which the last step changed. A quest log beside them shows the quests that are `active`, `completed`, or `failed` as a player's would, with their descriptions and tasks.

  Where a hidden choice's condition reads a quest's `available`, its explanation says which it is: that the quest is not `inactive`, or which part of its *Available when* is false. History, step back, reset, and saved play states hold the quests' state as they hold a variable's. A playtest's page plays a release with quests, and shows the tester no value of them.
- **Acceptance criteria:**
  - AC1 — Setting the last required task of an active quest in the inspector completes the quest, and a choice that `completed` gates is offered at once.
  - AC2 — For a choice hidden by `quest.bring_the_oil.available`, the explanation names the part of the quest's condition that is false, and once the quest is `active`, its status.
  - AC3 — Stepping back over a quest's completion gives back its status and its tasks, and a saved play state brings both back.

#### FR-QUEST-08 — Dependencies, validation, and gating of quests
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-QUEST-04, FR-QUEST-06, FR-DEP-02, FR-DEP-03, FR-DEP-05, FR-OFF-05
- **Requirement:** **The dependency view** (FR-DEP-02) has edges of a kind `quest`. An edge leads from board A to board B where a script of A sets a quest's status or a task, and an expression of B reads it. It also leads there where an expression of B reads a quest's `available`, and A does what the quest's condition depends on: writes a variable, an attribute, a status, or a task that the condition reads, or has a node that it asks about. Selecting the edge lists each such pair of sites, with the quest that is between them, since B's own expression names nothing of A.

  **The validation** (FR-DEP-03) has three warnings more, each with a mute, as a game may set a quest's state itself (FR-QUEST-09):

  | Code | Rule |
  | --- | --- |
  | `quest_never_started` | No script sets the quest to `active` |
  | `quest_never_ends` | No script sets the quest to `completed` or `failed`, and it does not complete itself, or has no required task to complete it |
  | `task_never_done` | No script sets the task done |

  **Why is this gated?** (FR-DEP-05) takes a quest's status and a task as it takes an attribute, with the scripts that set them, and a quest that completes itself as one that the scripts of its required tasks complete. It reads `available` as the two conditions that it is, with the quest's own in plain words, and says which can never hold.
- **Acceptance criteria:**
  - AC1 — Fixture: a choice on board Harbourmaster is gated on `quest.bring_the_oil.available`, the quest's condition is `visited(node("<Elara entry node>"))`, and nothing else connects the two boards. The view shows an Elara→Harbourmaster edge of kind `quest`, which names the quest, and both board badges count it.
  - AC2 — Each of the three rules has a fixture that it reports and one that it does not, and a mute keeps its finding out of the count.
  - AC3 — For the choice of AC1, the explanation gives the quest's condition in plain words. Where no path leads to the node that it asks about, the explanation says that the condition can never hold.
  - AC4 — The server's graph and report and those that a pinned project works out offline are equal on a project with quests.

#### FR-QUEST-09 — Quests in the Godot addon
- **Priority:** Must · **Phase:** v1.1 · **Depends on:** FR-QUEST-03, FR-QUEST-05, FR-GODOT-06, FR-GODOT-08, FR-GODOT-09
- **Requirement:** A game lists the quests, reads and changes their state, and is told when it changes:

  ```gdscript
  # StorycreepProject
  func list_quests() -> Array[Dictionary]                       # the declarations, as the release holds them

  # StorycreepRuntime: a quest is named by its ID or its key, and a task by its ID or its key within the quest
  func get_quests(status: String = "") -> Array[StorycreepQuest]   # those of the status, or all of them
  func get_quest(quest: String) -> StorycreepQuest
  func set_quest_status(quest: String, status: String) -> void
  func set_task_done(quest: String, task: String, done: bool) -> void
  signal quest_changed(quest_id: String, key: String, old_status: String, new_status: String)
  signal task_changed(task_id: String, quest_id: String, key: String, done: bool)

  # StorycreepQuest (RefCounted): the quest as it is when the game asks for it
  var id: String
  var key: String
  var name: String
  var status: String
  var available: bool
  var tasks: Array[Dictionary]                                  # { id, key, name, optional, done }, in order
  func text() -> String                                         # the description, with values resolved
  func bbcode() -> String
  ```

  `get_quests` lists them in the release's order, for the game to sort as its quest log does.

  A quest or a task that the release does not have is `runtime_error(unknown_quest)` or `runtime_error(unknown_task)`, and a status that is none of the four `runtime_error(type_mismatch)`. Each changes nothing, and halts the flow in strict mode, as `unknown_variable` does.

  No signal tells that a quest became available, since that may change with any variable, visit, or answer of a game's function: a game asks for it where it shows it, as it draws a mark over a character.

  The example project has a quest log, which lists the sample's quests and follows the signals.
- **Acceptance criteria:**
  - AC1 — `get_quests("active")` lists the quests that a script started, with each task's state, and `text()` has the values of the variables that the description shows.
  - AC2 — `set_task_done` of the last required task of an active quest emits `task_changed` and then `quest_changed`, and a write that changes nothing emits neither.
  - AC3 — Each error above is reported with its code and changes nothing.
  - AC4 — The example's quest log shows a quest as it starts, as each of its tasks is done, and as it completes, in a headless run of its scene.

---

## 5. Domain model

### 5.1 Overview

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : has
    WORKSPACE ||--o{ MEMBERSHIP : has
    WORKSPACE ||--o{ PROJECT : owns
    WORKSPACE ||--o{ API_TOKEN : owns
    WORKSPACE ||--o{ ASSET : owns
    MEMBERSHIP ||--o{ PROJECT_GRANT : refines
    PROJECT ||--o{ BOARD : contains
    PROJECT ||--o{ VARIABLE : defines
    PROJECT ||--o{ COMPONENT_TYPE : defines
    PROJECT ||--o{ COMPONENT : defines
    PROJECT ||--o{ QUEST : defines
    PROJECT ||--o{ SNAPSHOT : publishes
    PROJECT ||--o{ OPERATION : logs
    COMPONENT_TYPE ||--o{ ATTRIBUTE_DEF : declares
    COMPONENT ||--o{ ATTRIBUTE_VALUE : holds
    QUEST ||--o{ QUEST_TASK : has
    BOARD ||--o{ NODE : contains
    BOARD ||--o{ CONNECTION : contains
    BOARD ||--o{ VARIABLE : "may scope"
    NODE ||--o{ BRANCH_OUTPUT : "if branch"
    NODE ||--o{ CONNECTION : "source/target"
    NODE }o--|| COMPONENT : "speaker (optional)"
    CONNECTION }o--o| EXPRESSION : condition
    NODE }o--o{ EXPRESSION : "scripts"
    SNAPSHOT ||--o{ SNAPSHOT_FILE : contains
    NODE ||--o{ COMMENT : "may have"
```

### 5.2 Identifiers

- Every entity has a primary key of type `uuid` holding a **UUIDv7** (time-ordered, index-friendly).
- Every identifier exposed through the API, the published JSON, exports, and save states is the UUID encoded as **Crockford base32** (26 characters, uppercase) with a **type prefix**: `nd_01HQ8Z3XK4F7NAWR5TCQ9M2BVD`.
- Prefixes: `ws_` workspace, `usr_` user, `mem_` membership, `inv_` invite, `tok_` API token, `ses_` session, `prj_` project, `fld_` folder, `bd_` board, `nd_` node, `bo_` branch output, `cn_` connection, `var_` variable, `ct_` component type, `atr_` attribute definition, `cmp_` component, `cmt_` comment, `snp_` snapshot, `op_` operation, `ast_` asset, `job_` job, `pst_` play state, `ntf_` notification, `ann_` canvas annotation, `ptl_` playtest link, `qst_` quest, `tsk_` task of a quest.
- Decoding validates the prefix against the expected entity type; a board ID supplied where a node ID is expected is a 400, not a 404.
- A client that creates an entity makes its ID, which must be no other entity's of its type: the server refuses one that an entity of the type has, in any workspace. Two entities of different types may share a UUID, and the prefix tells them apart (plan note N130).
- IDs are **stable for the lifetime of the entity** and are never reused. Import has two ID policies (FR-DATA-01):
  - **Preserve** keeps every ID from the archive. It is the default whenever **no** ID in the archive exists on the target instance: not the project ID, and also no entity, snapshot, comment, play-state, or asset ID. This covers moving a project to another instance, such as self-hosted to hosted. Shipped games' save files and pinned snapshots therefore stay valid.
  - **Remap** assigns fresh IDs to every row in the archive. It is used automatically when any archive ID already exists on the instance, for example when re-importing or duplicating into the same instance, and it can be requested explicitly.

  The collision check runs before any row is written. It runs over the archive's complete ID set through the maintenance path (§5.4) and returns one boolean, so a primary-key conflict can never happen during the insert. An ID is therefore never live twice on one instance. An "import as update" path, if added later, matches by ID.

  **Disclosure accepted.** The policy that was applied tells the importer one bit: whether at least one ID in their archive is in use somewhere on the instance. It never says which ID, which workspace, or anything about the content. IDs carry 74 random bits and cannot be enumerated, so the bit is only informative for IDs copied from published data, and published data is already public. Imports are rate-limited and audited (NFR-SEC-06, FR-TEN-07).
- Human-facing stable keys exist alongside IDs where authors need them: board `slug`, variable `key`, component `key`, attribute `key`, component type `key`, quest `key`, task `key`. These are mutable; IDs are not. Everything machine-consumed references IDs.

### 5.3 Entities

Fields listed are the semantically relevant ones; every table additionally has `created_at`, `updated_at`, and (where the entity is user-authored) `created_by`, `updated_by`. Every tenant-owned table has `workspace_id`.

**Identity and tenancy**

| Entity | Key fields |
| --- | --- |
| `user` | email (citext, unique), password_hash (argon2id), display_name, locale, shortcuts (FR-EDIT-10), mention_emails (FR-COMMENT-02), email_verified_at, status (`active`, `suspended`, `pending_deletion`, `deleted`, `imported`), is_instance_admin, suspended_at, deleted_at, hard_delete_after, deleted_by_instance_admin. An instance admin suspends an account until one lifts the suspension (FR-ADMIN-03): suspended_at stays set while a deletion of the account is pending, which its cancellation then leaves suspended. A deletion by an instance admin is one that only an instance admin may cancel, not the link of its user's deletion. |
| `workspace` | name, slug (unique per instance), plan_key, settings (jsonb), status (`active`, `suspended`, `pending_deletion`), suspended_at, deleted_at, hard_delete_after, deleted_with_account, deleted_by_instance_admin. An instance admin suspends a workspace until one lifts the suspension, as for an account, and a deletion by an instance admin is one that only an instance admin may cancel (FR-ADMIN-03). |
| `membership` | user_id, workspace_id, role (`owner`,`admin`,`editor`,`commenter`,`viewer`,`guest`), invited_by, joined_at — unique (user, workspace) |
| `project_grant` | membership_id, project_id, role — unique (membership, project) |
| `invite` | workspace_id, email (nullable for link invites), role, token_hash, sent_at, email_request, expires_at, accepted_at, accepted_by, revoked_at, created_by, link_holder. The token of an invitation's link is held as the SHA-256 hash of its secret, which only the link holds. An emailed invitation's hash is added by the job that sends it, at sent_at, as an emailed link's is (`email_token`), and its 14 days start then. The job of an invitation made or resent less than 10 minutes after the latest sent_at of the workspace's invitations to its address waits until those 10 minutes have passed. email_request is the request that last asked for the invitation to be emailed, by making or resending it, and only that request's job emails it, so that the jobs of earlier requests, however often they are retried, send nothing. link_holder is the admin who was given the invitation's link as text, by making or resending it, while the invitation has that link, so that removing that admin's membership, or a change of its role, or the end of its instance-admin access, that leaves it a role that may no longer give the invitation's role, revokes it (FR-TEN-02). An address has one open invitation of a workspace at most: one that has been neither accepted nor revoked. |
| `session` | user_id, token_hash, user_agent, ip, created_at, last_seen_at, expires_at, revoked_at |
| `two_factor` | user_id, secret, enabled_at, last_step, pending_secret, pending_at. An account's authenticator of two-factor authentication, whose codes the server computes with its secret, and its setup in progress (FR-AUTH-06), with `recovery_code` (user_id, code_hash, used_at), each recovery code as its SHA-256 hash, and `login_challenge` (user_id, token_hash, failures, expires_at), the second step of a sign-in. Span workspaces. |
| `instance` | setup_completed_at, signup_policy, smtp_host, smtp_port, smtp_security, smtp_username, smtp_password, smtp_from, s3_host, s3_port, s3_security, s3_bucket, s3_region, s3_access_key_id, s3_secret_access_key, asset_store_claim, asset_store_claim_previous, asset_store_conflict_at, last_backup_at, instance_admin_access. The instance's one row: when first-run setup completed, and the signup policy, the SMTP server, and the bucket of the assets' files that it chose (FR-ADMIN-02, FR-AUTH-03, FR-ASSET-01), the orphan collection's claim of the asset store: its last two tokens, and when it last found a copy of the database claiming the store (ADR-009), when the last backup was taken, as the time of the snapshot that its archive holds (FR-DATA-05), and the `InstanceAdminAccess` capability that a server of the instance last started with, or null until one records it, so that the first server to start with it off after one with it on revokes the instance admins' invitations that their own roles may not give (§5.5). Spans workspaces. |
| `email_token` | kind (`email_verification`, `password_reset`), user_id, email, locale, token_hash, sent_at, expires_at, used_at. The token of a link that verifies an account's address or resets its password (FR-AUTH-03), held as the SHA-256 hash of its secret, which only the link holds. An emailed link's hash is added by the job that sends it, at sent_at, and the link's lifetime starts then, as its email says. The job emails an account one link of a kind in 10 minutes at most, while the earlier one still works, so that asking again and again cannot flood an inbox. A token asked for without an account, as by a reset requested for an address of no account, or by a registration of an address that has one already, has no user_id until that job deletes it, so that either request does the same work whatever the address (FR-AUTH-01 AC1, FR-AUTH-03 AC3). Spans workspaces. |
| `instance_key` | name, key (32 random bytes). A key that the server keeps for itself, generated by the migration that adds it, such as the key of the audit log's email hash (§9.6). Spans workspaces. |
| `api_token` | workspace_id, user_id, project_id (nullable), name, token_hash, scopes (text[]), expires_at, last_used_at, revoked_at |
| `playtest_link` | workspace_id, project_id, snapshot_id (whose foreign keys delete it with either), name (1 to 100 characters), token_hash (the SHA-256 hash of its secret, unique), password_hash (argon2id, or none), expires_at, revoked_at, created_by (whose account's deletion deletes it) (FR-PLAY-07) |

**Project content** (all rows carry `project_id`, `rev` (int, incremented on each change), `deleted_at`)

| Entity | Key fields |
| --- | --- |
| `project` | workspace_id, name, slug (derived from the name when the project is created, and changed only when it is changed itself; projects may share one), description, settings (jsonb: entry board/node, publish policy, default locale, and the host functions that the project declares, FR-EXPR-05), archived_at, seq (project-wide operation sequence) |
| `folder` | project_id, parent_id (a folder of the same kind), kind (`board`,`variable`,`component`,`quest`), name, order (a key of base-62 digits by which the children of a folder, or those at the top, are ordered, its boards among its folders, then by ID without its prefix) |
| `board` | project_id, folder_id, order (as a folder's), name, slug (unique per project, its trash included), description, color (`none` or a name of the palette: `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple`, `pink`, `gray`), entry_node_id (a node of the board, in the trash or not) |
| `node` | board_id, type (`element`,`branch`,`jumper`, fixed once the node is created), kind (`dialogue`,`narration`) for elements, title (at most 200 characters, which may be empty), text (rich-text jsonb, for elements), speaker_component_id and cover_asset_id (for elements), color (as a board's), tags (text[], at most 32, compared without regard to case), position (x,y numeric(12,2), each within ±1,000,000,000), size (width,height numeric(12,2), each from 1 to 100,000, or neither), is_ending (for elements), target_board_id + target_node_id (jumpers; without a foreign key, so that a deleted target stays, dangling), and its on-enter and on-exit scripts (expressions, below; elements and branches) |
| `branch_output` | node_id (a branch), board_id (its node's), kind (`if`,`elseif`,`else`: the kind of its place, the first conditional output of its node that is not in the trash its `if`, the others its `elseif`s), order (as a folder's, among its node's conditional outputs; none for the `else`, which comes after them), and its condition (an expression, below; conditional outputs) |
| `connection` | board_id (the board of both of its nodes, fixed once it is created), from_node_id (an element or a branch of the board), from_output_id (the port that it leaves: an output of its branch, whose foreign key deletes it with the output, or none for an element's `out`), to_node_id (a node of the board, of any type), order (as a folder's, among the connections that leave its port), label (rich-text jsonb, an empty paragraph for none), and its condition and on-traverse script (expressions, below) |
| `variable` | project_id, scope (`global`,`board`), board_id (when board-scoped), folder_id, order (as a board's, among the folders and variables of its folder of variables), key (unique per scope among the variables that are not in the trash), type (`bool`,`int`,`float`,`string`), default_value (jsonb, a value of the type), description, reset_on_enter (only when board-scoped) |
| `component_type` | project_id, key (unique among the project's types that are not in the trash), name, icon |
| `attribute_def` | component_type_id, key (unique among its type's definitions that are not in the trash), name, type (`bool`,`int`,`float`,`string`,`text`,`enum`), enum_options (text[]), default_value, is_runtime, order (as a board's, among its type's definitions) |
| `component` | project_id, component_type_id, folder_id, order (as a board's, among the folders and components of its folder of components), key (unique among the project's components that are not in the trash), name, description (rich-text), image_asset_id |
| `attribute_value` | component_id, attribute_def_id, value (jsonb). One for each definition of its component's type; it has neither `rev` nor `deleted_at`: a change of it is a change of its component, whose `rev` it increments, and it is in the trash with its component or its definition. |
| `quest` | project_id, folder_id, order (as a board's, among the folders and quests of its folder of quests), key (unique among the project's quests that are not in the trash), name (1 to 100 characters), description (rich-text), completes_itself (true unless the author clears it, FR-QUEST-05). A project has at most 500 that are not in the trash (FR-QUEST-01). |
| `quest_task` | project_id, quest_id (fixed once it is created, whose foreign key deletes it with the quest), key (unique among its quest's tasks that are not deleted), name (1 to 100 characters), optional, order (as a board's, among its quest's tasks). A task of a quest in the trash is in the trash with it, as `live_quest_task` reads it, though nothing writes the task then, and a quest has at most 50 that are not deleted (FR-QUEST-01). |
| `expression` | project_id, board_id (its owner's), its owner, exactly one of node_id, connection_id, and branch_output_id (back-reference, whose foreign key deletes it with its owner), field (`on_enter`,`on_exit`,`condition`,`on_traverse`, one expression of each of its owner's fields), context (`condition`,`script`), source (text, at most 16,384 characters), ast (jsonb), ast_version, is_valid, error (jsonb), refs and keys (the UUIDs and the keys that its source names, by which a change of them compiles it again, each of which a row of `expression_name` holds; an expression that calls a function that is no built-in has the key `()`, which no entity has, by which a change of the project's host functions compiles it again). It has neither `rev` nor `deleted_at`: a change of it is a change of its owner, whose `rev` it increments, and it is in the trash with its owner. |
| `expression_name` | project_id, expression_id, board_id (its expression's), and exactly one of ref (a UUID of its expression's refs) and key (a key of its keys). One row of each UUID and each key that its expression names, which the server writes as it compiles the expression, and the expression's deletion deletes, by whose indexes a batch finds the expressions that name what it changes, however many things it changes. It has neither `rev` nor `deleted_at`. |
| `expression_ref` | project_id, the site: exactly one of expression_id and the node_id, connection_id, component_id, or quest_id of a text (a node's text, a connection's label, or a component's or a quest's description), board_id (the site's, none for a component's or a quest's description), target_kind (`variable`,`attribute`,`node`,`component`), target_id (the variable, component, or node ID), attribute_def_id (non-null exactly when target_kind = `attribute`), access (`read`,`write`) — the index behind FR-DEP-01. An expression's rows are what the AST of its compilation names, as FR-DEP-01 reads and writes them, and a node reference's node, read; one that does not compile has none. A text's rows are what its value references show and the components that it mentions (`component`), each read. A site names a target in a way once, and its rows are deleted with it; they stay while it, or what it names, is in the trash. An attribute reference is identified by the **(component, attribute definition) pair**: `elara.trust` and `mira.trust` share an attribute definition but are different targets, and different attributes of `elara` are different targets too. Queries can still group by `attribute_def_id` alone, for example "where is `trust` used on any character". A check constraint enforces the nullability rule. |
| `validation_mute` | project_id, its owner: exactly one of node_id, connection_id, branch_output_id, variable_id, and board_id (whose foreign key deletes it with its owner), code (a warning's or an info's about its owner's type, FR-DEP-03), reason (1 to 500 characters), and who muted it first and last, and when. An owner has one mute of a code at most. It has neither `rev` nor `deleted_at`: a change of it is a change of its owner, whose `rev` it increments, and it is in the trash with its owner. |
| `search_entry` | project_id, kind (`node`,`connection`,`variable`,`component`,`comment`,`quest`), entity_id (whose foreign key, by the column of its kind, deletes it with its entity), title, body, vector (the title's words of weight A and the body's of weight B), version (of what a document holds) — the documents behind FR-PROJ-03. An entity has one document whether it is in the trash or not, and a search reads those of the entities outside the trash, a comment's while it is not deleted and its thread's target is outside the trash (FR-COMMENT-01). |
| `search_state` | project_id, version — the version of what a document holds of which the maintenance job has written every document that the project's entities lacked (FR-PROJ-03). |
| `text_statistic` | project_id, kind (`node`,`connection`), entity_id (whose foreign key, by the column of its kind, deletes it with its entity), words, characters, version (of how a text is counted) — the counts of each text behind FR-TEXT-06: a node's text, none for a branch or a jumper, or a connection's label, with the names of what it mentions and shows. A text has one row whether it is in the trash or not, and a read adds up those of the entities outside the trash. |
| `text_statistic_state` | project_id, version — the version of how a text is counted of which the maintenance job has counted every text that the project's entities lacked a row of (FR-TEXT-06). |
| `comment` | project_id, parent_id (a reply's: its thread's first comment, its root, one level deep, whose foreign key deletes it with the root; none of a root), thread_id (generated: its root's ID, a root's own), the thread's target, of a root alone: exactly one of node_id, connection_id, board_id, and variable_id (whose foreign key deletes it with its target), body (rich-text jsonb of formatting, links, and mentions of members alone, without value references or mentions of components, of at most 10,000 characters of text, mentioning at most 50 members, each of whom it notifies, FR-COMMENT-02), rev, resolved_at and resolved_by (a root's alone, which holds its thread's resolution), edited_at (when its body last changed after it was posted), deleted_at, and created_by, its author, the one user who edits, deletes, and restores it, null once their account is deleted, after which nobody does (FR-COMMENT-01), and, of a playtest's feedback, which is a root without created_by, playtest_version, playtest_link_name, and tester_name (none for a tester who gave none), as they were when it was left (FR-PLAY-07). A deleted one is in the project's trash, unlisted, which the undo of its deletion restores, and which purges it once its time there has passed (FR-GDPR-03), but a root only once none of its replies is outside the trash or has been in it for less, whose purge deletes them with it; a thread is in the trash with its target, as `live_comment` reads it, though nothing writes its comments then. |
| `notification` | project_id, comment_id (whose foreign key deletes it with the comment), user_id (its recipient, whose account's deletion deletes it), actor_id (who mentioned the recipient, the comment's author, null once their account is deleted), kind (`mention`, the one kind of the MVP), created_at (when the comment mentioned the recipient, as the server's clock has it as the batch applies, by which, and then by ID, the centre orders its notifications), read_at (none while it is unread), email_counted (whether its email has been counted against its recipient's limit) — unique (comment, user), so that a comment notifies a member once (FR-COMMENT-02). It has neither `rev` nor `deleted_at`: no command changes it, and the trash does not list it; it is shown while its comment is in `live_comment`, its project is not in the trash, and its recipient reads the project, and is back as it was, read or not, once that holds again, and the purges of its comment, of the comment's thread's target, of its project, and of its workspace delete it. |
| `play_state` | project_id, name (1 to 100 characters, not unique), state (jsonb: a save state of the project, §8.5), names (jsonb: the names of the state's values, as play mode named them as it saved it, by the variables' IDs and by the components' and attribute definitions' IDs), stubs (jsonb: the values that play mode answered the calls of the project's host functions with, by the functions' names, `{}` for none), rev, deleted_at, and who saved it and changed it last, and when (FR-PLAY-05). A deleted one is in the project's trash, unlisted, which the undo of its deletion restores, and which purges it once its time there has passed (FR-GDPR-03). |
| `annotation` | project_id, board_id and kind (`note`,`frame`), both fixed once it is created, geometry (x, y, width, and height, each numeric(12,2) within a node's bounds; always a size), text (rich-text jsonb: a note's of formatting and links alone, of at most 10,000 characters, or a frame's label, one paragraph of plain text of at most 200), rev, deleted_at — excluded from published snapshots (FR-EDIT-12). A deleted one is in the project's trash, unlisted, which the undo of its deletion restores, and which purges it once its time there has passed (FR-GDPR-03), and one of a board in the trash is there with it. |

**Versioning and sync**

| Entity | Key fields |
| --- | --- |
| `operation` | project_id, seq (bigint, unique per project), command_ids (uuid[], every command in the batch, in order), actor_user_id, actor_token_id, type, payload (jsonb), inverse (jsonb: the batch's undo, its commands' inverses from the last command's to the first's, each with its type, payload, and `expected_rev`, the revisions that the batch left of what its command changed of the kinds that it touches, though another command changed it too, and nothing of a command that changed nothing; null if a command cannot be undone), entity_refs (jsonb), created_at. One row per applied batch. |
| `applied_command` | command_id (uuid), project_id, seq. The command ID is unique within its project, which is the primary key with it, so that it is recognised in the project that it was sent to, and an ID that a client reuses in another project, or that a client of another workspace sends, neither collides with nor reveals it. One row per command in an applied batch, written in the batch's transaction. Never compacted or pruned while the project exists; this is the `(command_id, seq)` record that FR-API-03 and FR-GDPR-03 rely on. |
| `entity_history` | project_id, entity_kind, entity_id, changes (how many compacted batches changed the entity), first_seq, first_changed_at, first_changed_by, last_seq, last_rev (the entity's revision after the last), last_changed_at, last_changed_by (the users who applied the first and the last of them, null once the account is deleted). One row per entity that a compacted operation changed, whether the entity still exists or not, which each compaction adds its batches to (FR-GDPR-03); the summary of the history that compaction drops, deleted with the project. |
| `idempotency_record` | command_id, project_id, batch_command_id, command_ids, response (jsonb), created_at. One row per command; every command of a batch points to the same stored batch response, which the row of the batch's first command (`batch_command_id`) holds once, with the batch's `command_ids` in order. Pruning deletes a batch's rows together, by that row. |
| `snapshot` | project_id, version (semver, unique per project among non-`failed` snapshots), status (`building`,`ready`,`failed`), failure_code (`validation_failed`,`validation_changed`,`build_failed`), schema_version, content_hash, source_seq (project `seq` the build read), acknowledged_seq, acknowledged_warnings (jsonb), note, published_by (user ID), published_at, built_at, counts (jsonb), validation_report (jsonb) |
| `snapshot_file` | snapshot_id, path, sha256, bytes |
| `draft_restoration` | project_id, command_id (the `draft.restore`, or the `draft.revert`, that changed the entity), entity_kind, entity_id, content (jsonb: the entity as it was before the command, and whether it was in the trash; one that the command added, as in the trash). One row per entity that a restoration of the draft, or the undo of one, changed, from which its undo puts the entity back (FR-SNAP-05). Never exported, deleted by the compaction that drops the command's operation (FR-GDPR-03) and with the project. |
| `audit_entry` | workspace_id (null for an event that belongs to no workspace), actor_user_id, actor_token_id, action, subject_kind, subject_id, project_id (the project that the entry is of, its subject or the project that its metadata names, which the audit log's screen filters by, FR-TEN-08; without a foreign key, as the entry outlives its project), result, ip, user_agent, request_id, metadata, created_at |
| `usage_counter` | workspace_id, key, value, updated_at. Written only by the rollup job. |
| `usage_delta` | workspace_id, key, delta, created_at. One row is inserted per affected key inside the command's transaction and never updated. Rows are removed only by the rollup job, which deletes the deltas it folds in the same transaction that adds them to `usage_counter`. There is no high-water mark: delta IDs do not commit in ID order, so "every delta still present is pending" is the only rule that cannot miss a late commit. |
| `asset` | workspace_id, project_id (nullable), sha256, mime, bytes, width, height, storage_key, thumbnail_key, uploaded_by. One row per content per project, so uploading a file to a project again returns its asset; rows of a workspace with the same content share their blob, `storage_key`, which counts once towards `storage_bytes`. `thumbnail_key` is the derived thumbnail, or `storage_key` for an image that needs none, and is null until the thumbnail job has made one, while the file itself is served as the thumbnail (FR-ASSET-02). |

### 5.4 Tenancy model

- **Workspace is the tenant boundary.** Every tenant-owned row carries `workspace_id`, including rows that also carry `project_id` (denormalised deliberately so RLS policies are uniform and cheap).
- **Isolation:** shared schema with PostgreSQL row-level security (ADR-002). The application connects as a non-superuser role with `FORCE ROW LEVEL SECURITY` on all tenant tables. Migrations run as a separate superuser login, which owns the tables; when they run, they create or update the application's login from its connection URL and grant it the application's role, and likewise the maintenance login (below), and the server refuses an application login that row-level security would not hold, such as a superuser, a role with `BYPASSRLS` or `CREATEROLE`, or an owner. Each request opens a transaction that sets `SET LOCAL app.workspace_id` and `app.user_id`; policies compare against them. Repository code additionally filters by workspace, so a policy regression and a code regression must both occur for a leak.
- **Cross-workspace rows** (`user`, `workspace`, instance configuration and keys, jobs) live in tables without RLS and are accessed through explicitly marked code paths.
- **Context bootstrap.** Some lookups must happen before the workspace is known, yet read RLS-protected tables: resolving an API token by hash, resolving an invite by hash, listing the current user's memberships (workspace switcher, FR-PUB-05 landing, the notification centre of FR-COMMENT-02, which then reads each workspace in a transaction of its own), and mapping a project ID in a URL to its workspace. These go through a closed set of `SECURITY DEFINER` functions owned by a separate role: `auth_resolve_token(hash)`, `auth_resolve_invite(hash)`, `auth_user_memberships(user_id)`, and `route_project_workspace(project_id)`. Each returns only the identifiers needed to authorise the request and set `app.workspace_id`, never content. The request then continues under normal RLS. These four functions are the only RLS bypass reachable from a request. They are declared in one migration file, and a test asserts that the database's set of `SECURITY DEFINER` functions equals this list. A project ID that does not resolve, or that resolves to a workspace the actor cannot access, returns 404 in both cases.
- **Maintenance path.** Most background jobs work one workspace at a time: they list workspaces from the `workspace` table, which has no RLS, and run each workspace's work in a transaction that sets `app.workspace_id`. A few jobs cannot work that way, because they must see rows across workspaces or rows whose workspace no longer exists. Those jobs use a separate database role, `storycreep_maintenance`, which has `BYPASSRLS` and is not a table owner. The role is used only by this closed list of callers:
  - the audit retention job, which deletes `audit_entry` rows past the retention age, including those of hard-deleted workspaces (FR-TEN-05 AC2);
  - workspace and account hard deletion (FR-TEN-05, FR-GDPR-02);
  - the import ID-collision check (§5.2), which returns only a boolean;
  - the personal-data export's build (FR-GDPR-01), which reads one user's own rows of every workspace, as the inventory of §9.6 lists them, writes them into that user's archive alone, and changes no row, so that, unlike the other maintenance runs, it writes no entry naming the job and the rows that it touched: the audit log records its request instead, as `account.data_export`;
  - the instance-wide aggregates on the instance admin screens (FR-ADMIN-03), which return counts, never content. They change no row, so, like the personal-data export's build, they write no entry of their own; where only operator accounts may use the screens, the request that reads them is recorded instead (FR-ADMIN-03 AC3).

  The maintenance role has its own connection pool, which only the `internal/maintenance` package can obtain. A lint test asserts that no other package imports it, and a database test asserts that `storycreep_maintenance` is the only role with `BYPASSRLS`, apart from the superuser that runs migrations. The pool logs in as a login of its own, from `STORYCREEP_DATABASE_MAINTENANCE_URL`, which migrating creates or updates like the application's login and grants `storycreep_maintenance`. PostgreSQL does not pass `BYPASSRLS` on to a role's members, so each of the pool's transactions acts as the role through `SET LOCAL ROLE`; the login itself does not bypass row-level security, and has no privileges but the role's. Each maintenance run writes an audit entry naming the job and the number of rows it touched. The request path never uses this role.
- **A self-hosted instance** is an instance with one or more workspaces; nothing in the model distinguishes it. Single-workspace instances simply never show a workspace switcher (the UI hides it when the user has exactly one).

### 5.5 Effective role resolution

Two functions resolve roles. Each operation in §5.6 is marked with the one that authorises it.

```
workspace_role(user, workspace) =
    if user.is_instance_admin and InstanceAdminAccess: owner
    m = membership(user, workspace)
    if m is absent: none                       // not a member at all
    else if m.role = guest: none               // guests have no workspace-wide capability
    else: m.role

effective_role(user, project) =               // project-scoped operations only
    if user.is_instance_admin and InstanceAdminAccess: owner
    m = membership(user, project.workspace)
    if m is absent: none
    else if project_grant exists for (m, project): grant.role    // never owner (FR-TEN-04)
    else if m.role = guest: none               // guests need an explicit grant
    else: m.role
```

`InstanceAdminAccess` is the capability of §10.3 that lets an instance admin act as `owner` of every workspace and project without a membership. It is off unless the operator sets `STORYCREEP_INSTANCE_ADMIN_ACCESS=on`, which only self-hosted mode accepts; hosted mode refuses to start with it, because there instance admin is restricted to operator accounts (FR-ADMIN-03 AC3). Off, an instance admin resolves like any other user, by their memberships and grants. Its access ends for an account that `grant-role` makes no longer an instance admin, and for every instance admin when a server starts with `InstanceAdminAccess` off after a server of the instance last started with it on, which the instance records. Then the open invitations that the account made, or was last given the link of as text, whose role its own role in the workspace may not give, are revoked in every workspace, so that no link that it holds gives what it may no longer (FR-TEN-02 AC4). A revocation waits for the operations in progress that the account's access authorises. A server that runs with `InstanceAdminAccess` on while another starts with it off, as during a rolling restart, can make such invitations after that start, which no later start revokes; stopping every server before one starts with it off leaves no such server, and `grant-role --revoke` revokes them, for an account that is no longer an instance admin as well.

`none` denies every operation. A request whose resolved role is `none` receives 404 rather than 403, so it does not reveal that the project or workspace exists. Both functions are pure, have no database access beyond their lookups, and are unit-tested exhaustively over the combination space, including the absent membership.

### 5.6 Permission matrix

Roles are ordered `owner > admin > editor > commenter > viewer`; `guest` has no workspace-level capability and acts with its project grant's role on granted projects only.

The **Resolved by** column says which function from §5.5 supplies the role. **P** (project-scoped) means `effective_role(user, project)`, so a project grant applies. **W** (workspace-scoped) means `workspace_role(user, workspace)`, so project grants are ignored, and a guest's or non-member's role is `none`.

| Operation | Resolved by | owner | admin | editor | commenter | viewer |
| --- | --- | --- | --- | --- | --- | --- |
| Read project content, run play mode, view dependencies | P | ✓ | ✓ | ✓ | ✓ | ✓ |
| Export text / project data | P | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create/resolve comments | P | ✓ | ✓ | ✓ | ✓ | ✗ |
| Edit nodes, connections, text, expressions | P | ✓ | ✓ | ✓ | ✗ | ✗ |
| Manage variables, components, component types, quests, host functions | P | ✓ | ✓ | ✓ | ✗ | ✗ |
| Create/rename/archive boards | P | ✓ | ✓ | ✓ | ✗ | ✗ |
| Create, rename, move, and delete folders | P | ✓ | ✓ | ✓ | ✗ | ✗ |
| Upload images (assets) | P | ✓ | ✓ | ✓ | ✗ | ✗ |
| Publish a snapshot | P | ✓ | ✓ | ✓ unless `publish_min_role` is raised to `admin` | ✗ | ✗ |
| Restore draft from snapshot | P | ✓ | ✓ | ✗ | ✗ | ✗ |
| Change project settings, including `publish_min_role` | P | ✓ | ✓ | ✗ | ✗ | ✗ |
| Manage own API tokens narrowed to this project | P | ✓ | ✓ | ✓ | ✗ | ✗ |
| Create/revoke playtest links | P | ✓ | ✓ | ✓ | ✗ | ✗ |
| Import a project (creates a project, so it requires the create-project permission) | W | ✓ | ✓ | ✗ | ✗ | ✗ |
| Create/delete projects | W | ✓ | ✓ | ✗ | ✗ | ✗ |
| Manage project grants | W | ✓ | ✓ | ✗ | ✗ | ✗ |
| List members and their roles | W | ✓ | ✓ | ✓ | ✓ | ✓ |
| Invite/remove members, see the invitations and members' email addresses, change roles, for roles up to `admin` | W | ✓ | ✓ | ✗ | ✗ | ✗ |
| Grant the `owner` role (by role change or invite), demote or remove an owner | W | ✓ | ✗ | ✗ | ✗ | ✗ |
| Manage own workspace-wide API tokens | W | ✓ | ✓ | ✓ | ✗ | ✗ |
| Manage API tokens (others') | W | ✓ | ✓ | ✗ | ✗ | ✗ |
| Workspace settings, retention, 2FA policy | W | ✓ | ✓ | ✗ | ✗ | ✗ |
| View audit log | W | ✓ | ✓ | ✗ | ✗ | ✗ |
| Export the workspace (FR-DATA-02), and read and download one's own exports of it | W | ✓ | ✗ | ✗ | ✗ | ✗ |
| Transfer ownership, delete workspace, billing | W | ✓ | ✗ | ✗ | ✗ | ✗ |

API token scopes intersect with the owner's effective role: the permission check is `allowed(role) AND token_has_scope AND token_covers_project`.

Renaming, describing, archiving, and unarchiving a project change its settings, under "Change project settings". Listing, setting, and removing the members' grants on a project belong to "Manage project grants", and setting or removing the grant of an owner's membership, which replaces the owner's role on the project, also to "Grant the `owner` role (by role change or invite), demote or remove an owner", so that only an owner does it (FR-TEN-04). Restoring a deleted project from the workspace's trash, and listing the trash, belong to "Create/delete projects". Duplicating a project (FR-PROJ-01) reads its content and creates a project, so it needs both "Read project content" of the project and "Create/delete projects" of its workspace, which no grant on a project gives; opening the sample project (FR-PROJ-05) imports it, under "Import a project". Listing a project's playtest links, and deleting and restoring the feedback that testers left with them (FR-PLAY-07), belong to "Create/revoke playtest links". Listing a workspace's projects needs a membership of it: each member is shown the projects on which their effective role is not `none`, so a `guest` sees only the projects granted to them (FR-TEN-04 AC2). Reading a project's assets, their files, and their thumbnails is reading project content, and uploading one belongs to "Upload images (assets)"; an archived project, which is read-only, takes no upload (FR-ASSET-02). Describing a board, changing its colour or its slug, moving it, deleting it to the project's trash, and restoring it belong to "Create/rename/archive boards". Listing a project's trash is reading project content; restoring what it holds belongs to the row of its kind, as restoring a board does to "Create/rename/archive boards". "Create, rename, move, and delete folders" covers restoring a folder too, and the folders of boards, of variables, of components, and of quests alike. Reading boards and folders is reading project content. Creating, renaming, describing, retyping, rescoping, moving, deleting, and restoring a variable, and changing its default or its `reset_on_enter`, belong to "Manage variables, components, component types, quests, host functions"; reading variables, counting their usages (FR-VAR-05), and previewing a rename's rewrites, is reading project content. Forcing the deletion of a variable or a component that the project's content uses (FR-VAR-04) needs "Publish a snapshot" as well, of the actor's role: an API token needs `project:write` for it, as for any change of the draft, and not `snapshot:write`, which publishing needs. So do creating, renaming, rekeying, moving, deleting, and restoring a component type, an attribute definition, or a component, and changing a type's icon, a definition's default, options, type, or `runtime` flag, or a component's description, image, or values; reading them, and listing the values that a change of a definition's type would not convert, is reading project content. Creating, renaming, rekeying, moving, deleting, and restoring a quest or a task of one, describing a quest, and changing whether it completes itself or whether a task is optional, belong there too (FR-QUEST-01); reading quests is reading project content. Declaring a host function (FR-EXPR-05), changing its declaration, and deleting it belong there too, rather than to "Change project settings", though the project's settings hold the declarations, since those who write the expressions that call the functions declare them. Creating, changing, moving, duplicating, deleting, and restoring a node belong to "Edit nodes, connections, text, expressions", and setting a board's entry node to "Create/rename/archive boards"; reading nodes, the jumpers that target a node or a board's nodes, and a project's tags is reading project content. Creating, relabelling, reconnecting, reordering, deleting, and restoring a connection, and changing its condition or its on-traverse script, belong to "Edit nodes, connections, text, expressions" too, and so do creating, changing, reordering, deleting, and restoring a branch's output; reading connections, and a branch's outputs, which a node's read holds, is reading project content. Muting and unmuting a finding of the validation (FR-DEP-03 AC4) belong to "Edit nodes, connections, text, expressions" too, whatever the type of its entity; validating a project is reading project content. Pasting a clipboard (FR-EDIT-07) belongs to "Edit nodes, connections, text, expressions" too; copying a board's nodes as a clipboard, and reporting what a paste of one would resolve to nothing, is reading project content. Saving a play state (FR-PLAY-05), renaming it, replacing its state, deleting it, and restoring it belong to "Edit nodes, connections, text, expressions" too; listing a project's play states, and reading one, as play mode loads it, is reading project content, as running play mode is. Starting a thread of comments (FR-COMMENT-01), replying to any, and resolving and unresolving any belong to "Create/resolve comments", and so do editing, deleting, and restoring a comment, but of the actor's own comments alone, whatever their role, so that anyone else, an owner too, is refused with 403 `author_required`; listing a project's comments, the counts of its threads, the authors of its comments, and the members whom its comments may mention (FR-COMMENT-02) is reading project content. An account's notifications are its own, which it alone lists and marks read, whatever its roles, and which no role of another's reaches.

### 5.7 Content model, revisions, and the operation log

- **Entity-level storage.** Project content is rows, not a document blob. Any entity can be read, queried, indexed, and permission-checked independently. This is what makes the dependency index, search, and partial loading possible, and it is the precondition for collaboration features (ADR-004).
- **Revisions.** Each content row has `rev`, incremented on every change. Mutations may carry `expected_rev`; a mismatch is a `revision_conflict` and the mutation is rejected whole. The conflict names every stale entity of the batch with its current revision and state, and an entity that no longer exists, as one purged from the trash, as such, without a state.
- **Commands.** All writes are typed commands (`node.create`, `node.update_text`, `connection.reorder`, `variable.rename`, `board.delete`, …) with a payload schema. The server validates, authorises, applies in one transaction, writes an `operation` row with the next project `seq`, computes the inverse for undo, updates the dependency index, appends usage deltas, and emits a `NOTIFY`. Commands never update a shared counter row of usage, so concurrent commands in one workspace contend on no lock for it; only the batches of one project wait for each other (operation log, below). Current usage is `usage_counter.value` plus the sum of all `usage_delta` rows still present, read in one snapshot. A periodic job folds deltas into the counter: in one transaction it deletes the committed deltas it can see (`DELETE … RETURNING`) and adds their sum to the counter. A delta whose command has not committed yet is invisible to that delete, so it stays pending and is folded by a later run. Every delta is therefore counted exactly once, either in the counter or as pending.
- **Operation log.** Append-only, per project, monotonically sequenced. A project's batches are applied one at a time, under a lock of the project's row, whose `seq` is the latest batch's, so that its seqs commit in order without a gap, and a reader that has seen one seq has seen every seq before it. It drives: real-time propagation, offline catch-up, undo/redo, the activity feed, and (later) co-editing. Current state is materialised in the entity tables; the log is not replayed to read, so compaction (FR-GDPR-03) is safe.
- **Batching.** A command batch is one transaction and one logical undo step; multi-entity edits (move 100 nodes, rename a variable across 500 sites) are single commands with array payloads.

### 5.8 Expression language

A deliberately small, total, sandboxed language. It exists to gate choices and update narrative state — nothing else. It has no loops, no functions defined in it, no recursion, no collections, no I/O, and no access to anything outside the project's declared variables, component attributes, built-ins, and host functions (FR-EXPR-05), which the game defines.

#### 5.8.1 Lexical structure

- Identifiers: `[A-Za-z_][A-Za-z0-9_]*`, maximum 64 characters (`identifier_too_long`), case-sensitive. Reserved: `true`, `false`, `and`, `or`, `not`, `global`, `board`, `null`, `if`, `else`, `elseif`; a reserved word where a name is read is `reserved_word`.
- Integer literals: decimal, `[0-9]+`, limited to the safe-integer range ±(2^53 − 1) so that all three evaluators represent them exactly (§5.8.9); a literal outside it is a compile error (`integer_out_of_range`). A negative number is the unary `-` of a literal. Float literals: decimal with a point and digits on both sides of it, and an optional exponent, `[0-9]+\.[0-9]+([eE][+-]?[0-9]+)?`, read as the nearest IEEE-754 double, as `to_float` reads a string (§5.8.9); a literal beyond a double's range is a compile error (`float_out_of_range`), and one too small for a double is `0.0` or the nearest subnormal. A number of neither form, as `1.`, `1e5`, or `3abc`, is `invalid_number`.
- String literals: double-quoted, on one line, with escapes `\" \\ \n \t \r \uXXXX`. A `\uXXXX` names a character other than U+0000, which no text holds; a character beyond U+FFFF is written as itself, or as a high surrogate's `\uXXXX` followed at once by a low one's. Maximum 4,096 characters of the value, an escape counted as the one character that it stands for (`string_too_long`).
- Comments: `//` to end of line.
- Whitespace is a space, a tab, a CR, or an LF, and is insignificant except as a statement separator (newline). In a script, a line break (a CR or an LF) outside parentheses ends the statement before it when the token before it is an identifier, a literal, or `)`, which an expression can end with, but not `global` or `board`, which a dot follows, so that a statement goes on onto the next line after an operator, a `,`, or an opening parenthesis; every other line break, and every line break of a condition, is white space. Any other character outside a string literal or a comment, a character that is not ASCII among them, is `invalid_character`, and so is a NUL, or a byte that is not UTF-8, anywhere, though one in place of a `\uXXXX`'s digits ends them, so that the `\u` is `invalid_escape` first.
- A compile error has a stable code and the range of characters that it covers, counted in code points from 0: the offset of its first character, and of the character after its last. The parser reports the first error that it meets reading the source from left to right; `/schema/expr-corpus/README.md` lists the parser's codes, the range of each, and which comes first where a source has several.

#### 5.8.2 Grammar (EBNF sketch)

```ebnf
script          = { terminator | statement terminator } [ statement ] ;
terminator      = ";" | NEWLINE ;                  (* a line break that ends a statement, §5.8.1 *)
statement       = assignment | call_statement ;
assignment      = lvalue assign_op expression ;
assign_op       = "=" | "+=" | "-=" | "*=" | "/=" | "%=" ;
lvalue          = qualified_name ;
call_statement  = call ;

condition       = expression ;                     (* must be pure and of type bool *)

expression      = or_expr ;
or_expr         = and_expr { ( "||" | "or" ) and_expr } ;
and_expr        = equality { ( "&&" | "and" ) equality } ;
equality        = comparison { ( "==" | "!=" ) comparison } ;
comparison      = additive { ( "<" | "<=" | ">" | ">=" ) additive } ;
additive        = multiplicative { ( "+" | "-" ) multiplicative } ;
multiplicative  = unary { ( "*" | "/" | "%" ) unary } ;
unary           = [ "!" | "not" | "-" ] primary ;
primary         = literal | node_ref | call | qualified_name | "(" expression ")" ;
call            = IDENT "(" [ expression { "," expression } ] ")" ;
node_ref        = "node" "(" STRING ")" ;          (* the STRING holds a node's ID *)
qualified_name  = IDENT [ "." IDENT ] | "cmp" "." IDENT "." IDENT
                | ( "global" | "board" ) "." IDENT ;   (* see resolution *)
literal         = INT | FLOAT | STRING | "true" | "false" ;
```

Operator precedence, lowest to highest: `||` → `&&` → equality → comparison → additive → multiplicative → unary → call/primary. `&&` and `||` short-circuit. `and`/`or`/`not` are exact synonyms for `&&`/`||`/`!`, provided because writers prefer words; the editor normalises to one form on display according to a project setting.

Terminators may repeat, so that a script may hold blank lines and `;;`, and start and end with either. A unary operator applies to a primary, so `--x` and `!!x` are refused and `-(-x)` is read. `node(…)` is a node reference literal, not a call (§5.8.4): its one argument is a string literal that holds a node's ID, in any case, or else it is `invalid_node_ref`; `node` is otherwise a name like any other. A qualified name of three parts that does not start with `cmp`, or of more, is `invalid_name`. A statement that is neither an assignment nor a call is `invalid_statement`, an assignment to anything but a variable or an attribute, or to one in parentheses, is `invalid_assignment_target`, and an assignment operator in a condition is `condition_must_be_pure` (FR-EXPR-02 AC3).

#### 5.8.3 Name resolution and types

Resolution of a bare identifier, in order: board-scoped variable of the current board → global variable → component key → error `unknown_identifier` (with near-match suggestions). Explicit forms: `global.x`, `board.x`, `cmp.<component_key>.<attribute_key>`. A component attribute is normally written `<component_key>.<attribute_key>`.

A name resolves at the board of its expression, to its entity's ID. `global.x` names the global variable `x`, and `board.x` the current board's. A bare identifier that resolves to a component is `component_not_value`, since a component is no value. In `<component_key>.<attribute_key>`, the component's key resolves as a bare identifier does, so that a board-scoped variable of the current board or a global one of that key shadows the component, and the name is `variable_not_component`; `cmp.<component_key>.<attribute_key>` names the component whatever shadows it. A board-scoped variable of another board, read or assigned as `board.x`, or by its bare key when neither a variable that the expression reads nor a component has the key, is `board_variable_out_of_scope` (FR-VAR-02 AC2), and an expression of no board reads no board-scoped variable. An attribute that its component does not have is `unknown_attribute`, and one that is not `runtime`, read or assigned, `attribute_not_runtime` (FR-COMP-03 AC2). A runtime `enum` attribute is read as a `string`, and is assigned only with `=` and a string literal of one of its options, or the assignment is `invalid_enum_value`, so that the game's state never holds a value that is none of them. A node reference names a node of the project that is not in the trash, or is `unknown_node`, and one to a jumper is `node_ref_jumper` (§5.8.5). An unknown identifier, attribute, or function suggests at most three near matches, each within an optimal string alignment distance of a third of its length. A function's are of the built-ins and of the host functions that the project declares (§5.8.4). `/schema/expr-corpus/README.md` gives the rule of near matches, the code and the range of each compile error, and which comes first where a source has several.

Types: `bool`, `int`, `float`, `string`. There is no null and no undefined: every variable and runtime attribute has a default and always has a value.

| Rule | Behaviour |
| --- | --- |
| `int` in a `float` position | implicitly widened |
| `float` in an `int` position | compile error; use `to_int()` |
| `+` on two strings | concatenation |
| `+` on string and number | compile error; use `to_string()` |
| `==`, `!=` | operands must be the same type after widening; comparing `string` with `int` is a compile error |
| `<`, `<=`, `>`, `>=` | numeric or string (lexicographic by Unicode code point) |
| `!`, `&&`, `\|\|` | `bool` only; there is no truthiness |
| `/` on two ints | integer division truncating toward zero |
| `%` | integers only |
| division/modulo by zero | `/` by `0` or `0.0`, or `%` by `0`, is runtime error `division_by_zero`, never IEEE 754's infinity or NaN; the expression yields the type's zero value and the error is reported (§5.8.7) |
| integer overflow | any `int` result outside ±(2^53 − 1) is runtime error `integer_overflow`; the expression yields `0` (§5.8.7, §5.8.9) |
| non-finite float | any `float` result that is NaN or ±∞ is runtime error `float_not_finite`; the expression yields `0.0`. A result that underflows is `0.0` or the nearest subnormal, without an error |
| string length | a `string` result of more than 4,096 characters, as a string literal may not be (§5.8.1), which only `+` can give, is runtime error `string_too_long`; the expression yields `""`, so that no script, however many of its statements double a string, builds one longer than a value may be |

A condition's expression is a `bool`. A type error is `type_mismatch`, over the operand that does not fit, with its inferred type and the types that its place takes (FR-EXPR-02 AC4). Of a binary operator, the left operand decides what the right one may be, so that the right one is the operand named when the two do not go together, as the `1` of `name + 1`. An assignment's value is of its target's type, or an `int` for a `float`, and `op=` is checked as `op` of the target and the value is, its result of the target's type, so that `gold += 1.5` of an `int` `gold` is a type error.

#### 5.8.4 Built-in functions

Pure functions, usable in conditions and scripts:

| Signature | Notes |
| --- | --- |
| `min(a, b)`, `max(a, b)` | numeric, same type after widening |
| `abs(x)`, `floor(x)`, `ceil(x)`, `round(x)` | `floor`/`ceil`/`round` return `int`; `round` rounds half away from zero (`round(-2.5) = -3`) |
| `clamp(x, lo, hi)` | numeric; `min(max(x, lo), hi)`, so `hi` when `lo > hi` |
| `to_int(x)`, `to_float(x)`, `to_string(x)` | `to_int` truncates floats toward zero; on a string it parses the integer-literal grammar with an optional sign, or returns 0 with a `conversion_failed` report; `to_float` on a string accepts exactly the grammar in §5.8.9, or returns `0.0` with a `conversion_failed` report; `to_string` uses the canonical formatting in §5.8.9 |
| `len(s)` | string length in Unicode code points |
| `contains(s, sub)`, `starts_with(s, p)`, `ends_with(s, p)` | string predicates, comparing code points |
| `lower(s)`, `upper(s)`, `trim(s)` | `lower`/`upper` use one-to-one *simple* case mapping from the pinned Unicode tables (`upper("ß") = "ß"`); `trim` removes leading and trailing `White_Space` code points (§5.8.9) |
| `visited(node)` | `bool` — has the given node been entered at least once |
| `visits(node)` | `int` — how many times |

`node` arguments are node reference literals: written in source as `node("nd_…")` and rendered in the editor as the node's board and title. They compile to a `node_ref` AST leaf.

`min`, `max`, `abs`, and `clamp` take numbers, and are of the widened type of their arguments; `floor`, `ceil`, and `round` take a number, `to_int` and `to_float` a number or a string, and `to_string` any value. A call of a function that is neither a built-in nor one that the project declares is `unknown_function`, listing near matches (FR-EXPR-04 AC2), and a call of more or fewer arguments than its function takes is `wrong_argument_count`.

**Visit tracking is deliberately node-only.** There are no `visited_board()` or `chosen(connection)` built-ins, because both are expressible with what exists: "has this conversation happened" is `visited(<board entry node>)`, and "has the player already asked this" is `visited(<the choice's target node>)`. One counter map keeps save state small (§8.5) and keeps the autocomplete list short for writers. Adding board- or choice-level variants later is an additive change to the built-in set and the save format, so this is reversible if authoring feedback demands it.

Script-only (side-effecting; rejected in conditions):

| Signature | Notes |
| --- | --- |
| `signal(name)` / `signal(name, value)` | emits a narrative signal the game can react to; `name` must be a string literal so the set of signals is statically known and listed in the project |

`signal` is a script's statement: in a condition it is `condition_must_be_pure` (FR-EXPR-04 AC3), and anywhere else in a script, where a value would be read, `signal_not_statement`. Its name is a string literal of one character or more, or `invalid_signal_name`, and its value, if it has one, any value. A call of any other built-in as a statement does nothing, and is `invalid_statement`.

**Host functions.** The functions that a project declares (FR-EXPR-05) extend these tables for its expressions. A call of one takes an argument for each of its parameters, in order, each of the parameter's type, or an `int` for a `float`, which the call widens, and is of the type that the function returns. A call of one that is not pure in a condition is `condition_must_be_pure`, as `signal` is there, and a pure one's as a statement does nothing, and is `invalid_statement`; one that is not pure may be a statement, or be read as a value anywhere in a script. A declared function whose name a later built-in has is the one that the project's calls name. What the function does is the game's: its arguments are evaluated from left to right, all of them, before it is called, once each time that the evaluation reaches its call, so that an operand of `&&` or `||` that the other decides the result without calls nothing.

#### 5.8.5 Evaluation contexts

| Context | Kind | Purity | Type |
| --- | --- | --- | --- |
| Connection condition | expression | pure | `bool` |
| Branch output condition | expression | pure | `bool` |
| Node on-enter / on-exit | script | side effects allowed | — |
| Connection on-traverse | script | side effects allowed | — |
| Text value reference: one variable or runtime attribute (FR-TEXT-02) | expression | pure | any (rendered as text) |

Execution order when traversing: evaluate the source node's on-exit → the connection's on-traverse → enter the target node (increment visit count) → the target's on-enter → evaluate conditions of outgoing connections to build the choice list. This order is normative and covered by the conformance suite.

**On-exit runs exactly once every time the flow leaves a node, including when the flow ends there.** A node is left either by traversing a connection (the order above) or by the flow ending at it. The flow ends at a node when the choice list is built and no continuation exists: the node is marked `is_ending`, it has no outgoing connections (`dead_end`), or every outgoing connection's condition is false (`no_choices`). In that case the order is: the node's on-enter → build the (empty) choice list → `node_ready` → the node's on-exit → `node_exited` → `flow_ended(reason)`. The terminal node remains the current node for display (`current_node()` still returns it). A branch node whose outputs all fail without an `else` ends the flow the same way, after its own on-exit. A `goto()` call leaves the current node and therefore runs its on-exit, but no on-traverse. `start()`, `reset()`, and `load_state()` do not run on-exit for the node that was current before the call. All of these cases are conformance scenarios.

**Jumpers are transparent redirects, not stopping points.** A jumper has no text, no scripts, and no outgoing connections. When the flow reaches a jumper, whether by traversing a connection into it or through `start()` or `goto()` naming it, the jumper is replaced by its target before anything happens at the jumper itself. The jumper gets no visit count, no `node_entered`, `node_ready`, or `node_exited`, and is never the current node. The flow-end rules above therefore never apply to a jumper; it cannot be a `dead_end`. The order is: the source node's on-exit → the connection's on-traverse → board entry if the board changes (below) → enter the jumper's *target* node (increment its visit count) → the target's on-enter → build the choice list. A jumper must not target another jumper (validation error `jumper_invalid`), so resolution is a single step. `visited()` and `visits()` on a jumper are compile errors (`node_ref_jumper`), because the count would always be zero.

**Board entry.** The flow *enters a board* when the new current node is on a different board from the previous current node, or when `start()`, `goto()`, or `reset()` positions it on a board. A jump or connection within the same board is not a board entry. On board entry, the target board's `reset_on_enter` variables are reset to their defaults (FR-VAR-02) before the target node's visit count is incremented, so the target's on-enter sees the reset values. `load_state()` restores saved values and is not a board entry. Conformance scenarios cover same-board and cross-board jumpers, jumpers reached through `start()` and `goto()`, and `reset_on_enter` in each case.

**Choices.** An element's choices are the connections that leave its `out`, in their `order`, whose condition holds; a connection without a condition always does. They are built once, when the flow arrives at the element, after its on-enter, and again by `load_state()` for a cursor that awaits a choice, so that a value that changes while the flow awaits a choice, as `set_variable()` changes one, shows in the node's text at once but changes no choice: the next node's choices read it, or a `load_state()` that builds them again, as play mode's inspector does once it sets a value while strict mode has not halted the flow (FR-PLAY-02), so that a choice whose condition the value makes true is offered at once, as journey J3's toggle makes its option appear. A choice is its connection's ID, and its text the connection's label. `choose()` takes one of them; `can_advance()` is true while the flow awaits a choice at an element that exactly one connection leaves, without a condition, which `advance()` takes. An ending's choices are none, whatever connections leave it, and their conditions are not evaluated.

**Branches.** A branch never awaits a choice. The flow enters it (its visit count, `node_entered`, its on-enter), evaluates its outputs' conditions in order and picks the first `if` or `elseif` whose condition holds, or else its `else`, and goes on by itself by the first connection of the picked output, in order, whose condition holds, evaluating the conditions of the output's connections in order only until one holds, so that a runtime error of one after it is never reported: the branch's on-exit → `node_exited` → the connection's on-traverse → the connection's target, as a choice of an element goes on. A branch gets `node_ready` only when the flow ends there: as a `dead_end` when it picks no output (FR-EDIT-04 AC1) or no connection leaves the picked one, and with `no_choices` when every such connection's condition is false. So that a cycle of branches whose conditions always hold, which no element stops, cannot run without end, one call passes through at most 100 branches: the branch that the flow would leave once it has left 100 in the call ends the flow there instead, with `runtime_error(flow_loop)`, as a `dead_end`; one whose connection leads to a jumper without a target is no branch that the flow would leave, since the connection's destination is resolved first, and ends the flow with `jumper_broken` alone (below).

**Destinations.** The node that a connection leads to, or that `start()` or `goto()` names, is resolved before anything else happens at the current node: a jumper to its target. A jumper without a target, which only a draft has (§6.5), is `runtime_error(jumper_broken)`: a connection to it is not traversed, so that its on-traverse does not run, and the flow ends at the node that the connection leaves, as a `dead_end`, after that node's on-exit; `start()` and `goto()` of it move the flow nowhere. A runtime that reads a board's file as the flow first needs the board (FR-GODOT-05) reports one whose file does not load with the file's load error, as `runtime_error` of its code (§7.9), and then does as at a jumper without a target: a connection that leads into the board is not traversed, and the flow ends at the node that it leaves, as a `dead_end`, and a `start()`, `goto()`, or `reset()` of a node of it moves the flow nowhere. A jumper whose target its board does not have is `runtime_error(unknown_node)`, and one whose target is a jumper `jumper_broken`, which only a file changed by hand holds, and the flow does alike. A node that `start()` or `goto()` names without its board is found among the boards that the runtime has read, and then among the others, in the order of the manifest's `boards` index, so that a game that names the board reads its file alone; a board on the way whose file does not load is reported, and the call moves the flow nowhere.

**Calls.** `start(board, node)` starts the flow at the node of the board, at the board's entry node when `node` is empty, and at the project's entry when both are. `goto()` does the same once it has left the current node, whose on-exit runs unless the flow has not started or ended there, which ran it already. `reset()` resolves the project's entry first, as `start()` resolves the node that it names, and then sets every variable and runtime attribute to its value in the snapshot, clears every visit count, and starts the flow there as `start()` does, so that a `reset()` whose entry is a jumper without a target is `runtime_error(jumper_broken)` and, as one of a project without an entry, changes nothing. `load_state()` sets the values, the visit counts, and the cursor, and builds the choices of a cursor that awaits a choice again, without ending the flow when none of them holds. A `start()` or a `goto()` of a board or a node that the snapshot does not have, of a node of another board than the one that it names, of a board without an entry node, or of neither when the project has no entry, and a `reset()` of a project without an entry, is `runtime_error(unknown_node)`; a `choose()` of a connection that is not one of the current choices, or while the flow does not await one, is `runtime_error(invalid_choice)`; and an `advance()` while `can_advance()` is false is `runtime_error(cannot_advance)`. A call that reports one of these does nothing.

**Strict mode.** In strict mode (FR-GODOT-08), a call that reports a runtime error runs to its end as in non-strict mode, with the same fallbacks, so that the state after it is the same in both, and then halts the flow: until `start()`, `reset()`, or `load_state()`, which clear the halt, `choose()`, `advance()`, and `goto()` are `runtime_error(flow_halted)` and do nothing. Setting and reading a variable or an attribute, and saving the state, still work, as play mode's inspector needs; a save state does not hold the halt.

**Text.** A node's text and a choice's, as `text()` returns them, are their rich text's plain text, laid out as `/schema/rich-text/README.md` says, with each value written as `to_string` writes it, or a number with its format specifier's digits (§5.8.9), as the value is when the text is read, and each mention as its component's name.

The conformance suite (§8.6) observes `node_entered`, `node_ready`, `node_exited`, `flow_ended`, `narrative_signal`, and `runtime_error`, in the order that a call emits them, and what a game sees after each call: the current node and its phase, its text, its choices, `can_advance()`, and whether strict mode halted the flow.

#### 5.8.6 Sandbox limits

Enforced at compile time by the server (and the client), so a published project can never exceed them at runtime:

| Limit | Value |
| --- | --- |
| AST depth | 64 |
| AST node count per expression | 512 |
| Statements per script | 64 |
| Function arguments | 8 |
| String literal length | 4,096 |
| Identifier length | 64 |
| Evaluation step budget per expression | 10,000 |
| Signals per script | 8 |

The language is total: without loops or recursion, every expression terminates in time linear in its AST size. The step budget exists as a defence-in-depth check, not as a practical constraint.

The parser checks the lengths of identifiers and string literals as it reads them (§5.8.1); that parentheses, whether a group's, a call's, or a node reference's, nest at most 64 deep, the AST depth, so that it never recurses deeper than an AST may be: the parenthesis that opens a 65th level is `ast_too_deep`; and that an AST has at most 512 nodes, which it counts as it reads the tokens that make them, so that no source, however long, costs more than an AST may hold: the token that makes the 513th is `ast_too_large`. The checker checks the other limits of the AST that it returns, before it resolves any name, each node before its children: a node 65 deep, the root being 1 deep, is `ast_too_deep`, as the innermost operands of a chain of 64 operators are, though no parenthesis nests too deep; a script's 65th statement is `too_many_statements`, a call's 9th argument `too_many_arguments`, and a script's 9th call of `signal` `too_many_signals` (FR-EXPR-02 AC2). The evaluation step budget is the evaluator's, which no AST that compiles comes near: an AST of at most 512 nodes, without loops, evaluates each of its nodes at most once. Each node that the evaluator reaches, an assignment's target among them, is one step, but for an operand of `&&` or `||` that the other decides the result without; at the step beyond 10,000, the evaluator reports `runtime_error(step_budget_exceeded)` and evaluates nothing more of the expression: a condition is `false`, and the statement of a script that the step is in, and those after it, have no effect.

#### 5.8.7 Runtime error handling

A runtime error (division by zero, failed conversion, unregistered host function, node reference to a deleted node) never aborts the game. The expression yields the zero value for its type (`false`, `0`, `0.0`, `""`), and the runtime reports the error through `runtime_error` (Godot) or the play-mode error panel, with code, message, board, node, and expression source. In strict mode (default in Godot debug builds and always in play mode) the flow halts at the error so it is noticed during development, once the call that reported it has run as in non-strict mode (§5.8.5). The evaluation's runtime errors are `division_by_zero`, `integer_overflow`, `float_not_finite`, `string_too_long` (§5.8.3), `conversion_failed` (§5.8.4), `step_budget_exceeded` (§5.8.6), and, of a host function's call, `function_unregistered` and `function_result_invalid` (FR-EXPR-05), of which a statement's call, whose value is dropped unchecked, is the second only where the function does not take its arguments (§8.4.2); the flow's are `jumper_broken`, `flow_loop`, `unknown_node`, `invalid_choice`, `cannot_advance`, and `flow_halted` (§5.8.5); and a load's are `schema_unsupported`, `ast_unsupported`, `unknown_construct`, `schema_invalid`, and `file_unreadable` (§7.9).

#### 5.8.8 AST encoding

The AST is JSON with these node kinds: `lit`, `var`, `attr`, `node_ref`, `unary`, `binary`, `call`, `assign`, `script`. Identifier references carry the entity `id` plus a non-normative `name` for readability in diffs. Encoding rules are in §6.2; an example is in §6.5.

| Kind | Fields |
| --- | --- |
| `lit` | `type`, `bool`, `int`, `float`, or `string`, and `value`, of that type (§5.8.9) |
| `var` | `ref`, the variable's ID, and `name`, its key |
| `attr` | `ref`, the component's ID, `attribute`, the attribute definition's ID, and `name`, `<component_key>.<attribute_key>` |
| `node_ref` | `ref`, the node's ID |
| `unary` | `op`, `not` or `neg`, and `operand` |
| `binary` | `op`, one of `or`, `and`, `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `add`, `sub`, `mul`, `div`, and `mod`, for `\|\|`, `&&`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `+`, `-`, `*`, `/`, and `%`; and `left` and `right` |
| `call` | `function`, the name of the built-in or of the host function, and `args`, in order, `[]` for none |
| `assign` | `op`, as written: `=`, `+=`, `-=`, `*=`, `/=`, or `%=`; `target`, a `var` or an `attr`; and `value` |
| `script` | `statements`, each an `assign` or a `call`, in order, `[]` for none |

A condition's AST is its expression's node, and a script's is a `script`. The AST keeps nothing of how its source is written: `and` and `&&` are both `and`, `not` and `!` both `not`, and parentheses, white space, comments, and terminators leave no node, so that sources that differ only in them have one AST. A literal keeps the value that it writes, so that `2.0` and `2.00` are one `float`, and `-3` is the `unary` `neg` of the `int` `3`. Every ID is in its canonical spelling (§5.2). The AST's canonical form, which makes its serialisation deterministic (FR-EXPR-03 AC3), is its JSON without white space, with each object's keys sorted, its numbers and strings written as §6.2 writes them, and the fields that it does not set left out; a file of the published format lays it out as it lays out the rest of its JSON (§6.2).

#### 5.8.9 Cross-implementation numeric and string semantics

The Go, TypeScript, and GDScript evaluators must produce identical results. Each language's built-in behaviour differs in places, so the semantics below are normative and override any platform default. Every rule has cases in the expression corpus (`/schema/expr-corpus/`, whose README gives its format) and the conformance suite; `server/internal/semantics` is the Go implementation that its cases are checked against.

**Numbers**

- `int` is a signed integer restricted to ±(2^53 − 1), written `MAX` below. JavaScript `number` represents that range exactly, so TypeScript needs no BigInt. Go and GDScript use 64-bit integers. A result outside the range is `integer_overflow` and yields `0`. Nothing wraps. The check is defined per operation so that no implementation ever computes a wrapped or rounded intermediate:
  - `+`, `-`, unary `-`, `/`, and `%`: for operands within ±`MAX`, the exact result fits in int64 and in a double, so the bound is checked on the result.
  - `*` (and `*=`): checked **before** multiplying. The result overflows if and only if `a ≠ 0` and `|b| > floor(MAX / |a|)`. All three implementations use this pre-check, so none of them relies on an int64 product, which can wrap back into range (`4294967297 * 4294967296` wraps to `4294967296` in int64), or on a rounded double product.
  - `to_int`, `floor`, `ceil`, and `round` on a `float`: the truncated or rounded value is compared against ±`MAX` as a double **before** it is converted to an integer. Go's float-to-int conversion is implementation-defined out of range, so it must not be reached.
  The expression corpus includes `4294967297 * 4294967296`, `MAX * -1`, `-MAX * 2`, and `to_int(1e300)`.
- `float` is IEEE-754 double. Each operation rounds its result to the nearest double, half to even, once: an implementation never fuses two operations into one that rounds once, as a fused multiply-add, which a Go compiler emits on arm64 unless the product is converted to `float64` explicitly. A NaN or ±∞ result is `float_not_finite` and yields `0.0`. `-0.0` is normalised to `0.0`.
- Integer `/` truncates toward zero, and `%` takes the sign of the dividend (Go and GDScript semantics; TypeScript uses `Math.trunc` and `%`).
- `round` rounds half away from zero. TypeScript must not use `Math.round`, which rounds half toward +∞.
- **Values are typed by their declaration, never by their JSON form.** Godot's JSON parser returns every number as a float, and §6.2 serialises an integral `float` without a decimal point. Runtimes therefore convert every number they load (variable defaults, attribute values, `lit` nodes, save states) using the declared type: the variable's or attribute's `type`, or the `lit` node's `type`. An integral value for an `int` is converted to an integer. A non-integral value for an `int` is a load error (`schema_invalid`) in published data, and in a save state it is handled as `retyped` (§8.5). An `int` value for a `float` is widened.

**String to number** (`to_int`, `to_float`)

- `to_float(s)` accepts exactly `[+-]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?` over the whole string. Nothing else is accepted: no leading or trailing whitespace, no `inf`, `nan`, or `infinity` in any case, no hexadecimal or hex-float forms (`0x1p-2`), no `_` separators, no leading or trailing `.` (`.5`, `5.`), and no trailing characters (`3abc`). A string outside the grammar returns `0.0` with `conversion_failed`.
- A string inside the grammar converts to the **correctly rounded** nearest double (round half to even), the same result as Go's `strconv.ParseFloat`. A result that overflows to ±∞ is `float_not_finite` and yields `0.0`. Underflow yields `0.0` (or the nearest subnormal), and `-0.0` is normalised to `0.0` as above.
- Each implementation checks the grammar itself before converting, so no platform parser's leniency is reached: Go's `ParseFloat` accepts `inf` and hex floats, JavaScript's `Number()` accepts whitespace and hex, and GDScript's `String.to_float()` returns `3.0` for `"3abc"`. If a platform conversion is not correctly rounded on a supported version, as GDScript's may not be, the implementation uses its own conversion.
- `to_int(s)` accepts exactly `[+-]?[0-9]+` over the whole string, under the same no-whitespace and no-trailing-characters rules. A value outside ±`MAX` is `integer_overflow` and yields `0`.
- The expression corpus includes `"3abc"`, `" 3"`, `"inf"`, `"NaN"`, `"0x1p-2"`, `".5"`, `"5."`, `"1e400"`, `"-0"`, `"2.2250738585072011e-308"`, and halfway cases such as `"9007199254740993"` for `to_float`.

**Text formatting** (`to_string`, interpolation, plain-language rendering)

- Formatting is locale-independent and uses `.` as the decimal separator.
- `int` values are plain decimal integers with a leading `-` when negative.
- `float` values use the shortest decimal that round-trips. Values with magnitude in [1e-6, 1e21) are written in positional notation; others use `d.ddde±X`: the shortest digits, with a point after the first only when there are more, `e`, the exponent's sign, and the exponent without leading zeros, as `1e+21` and `1.5e-7`, as JavaScript's `String` writes them. Integral values in positional notation keep one fractional digit (`2.0`).
- Interpolation format specifiers (FR-TEXT-02) round half away from zero. A specifier of `d` digits rounds the decimal that `to_string` writes, not the double's exact binary value, at the `d`th digit after the point, and writes it in positional notation, however large or small, with exactly `d` digits after the point and no point for `d` = 0, and without a sign when it rounds to zero: `1.005` with 2 digits is `1.01`, though its double is a little less than 1.005, so that JavaScript's `toFixed` gives `1.00`; `-0.001` with 2 is `0.00`; `1e21` with 1 is `1000000000000000000000.0`; and the `int` `5` with 2 is `5.00`. A value that is not a number is shown as `to_string` writes it.

**Strings**

- A string is a sequence of Unicode code points. `len`, comparisons, and `contains`/`starts_with`/`ends_with` operate on code points. TypeScript iterates code points (`for…of`, `codePointAt`) and must not use UTF-16 code units, `.length`, or the native `<` on strings. Ordering is lexicographic by code-point value.
- `upper`, `lower`, and the `White_Space` set used by `trim` come from one pinned Unicode version, Unicode 18.0.0. Tables are generated from the Unicode Character Database, the simple mappings of its `UnicodeData.txt` and the `White_Space` of its `PropList.txt`, which `/schema/unicode/ucd/` holds with Unicode's licence, into `/schema/unicode/tables.json`, and used by all three implementations instead of `strings.ToUpper`, `toUpperCase`, or `String.to_upper`. Case mapping is the one-to-one simple mapping only, so a string's length never changes. Changing the Unicode version is an `ast_version` bump that applies to `upper`, `lower`, and `trim`. A snapshot that uses any of them declares at least that `astVersion` (FR-EXPR-04), so a runtime with older tables refuses it at load instead of silently computing different results.
- Strings are not normalised (no NFC or NFD). Equality compares code points exactly.
- A string has at most 4,096 code points, as a string literal does (§5.8.1): `+` of strings whose result would be longer is `string_too_long` and yields `""` (§5.8.3), counting code points, not UTF-16 code units or bytes.

---

## 6. JSON data format

### 6.1 Principles

1. **Two formats, one model.** The *published game format* (what the Godot addon pulls) contains only what a game needs to run the narrative. The *authoring export format* (FR-DATA-01) is a superset including comments, annotations, play states, folders, and editor metadata. Both carry `schemaVersion` and are described by JSON Schema.
2. **Deterministic.** Identical content always produces identical bytes (§6.2). This is what makes git diffs meaningful and snapshot hashes comparable.
3. **Split for diffability.** One file per board, plus project-level files, plus a manifest (§6.3).
4. **Self-describing.** Every file states its schema version; the manifest states the generator, the snapshot, and a hash per file.
5. **No parsing required at runtime.** Expressions ship as ASTs; rich text ships as segments; the runtime walks data structures only.

### 6.2 Determinism rules

- UTF-8 without BOM, LF line endings, trailing newline, 2-space indentation.
- Object keys sorted ascending by Unicode code point.
- HTML-unsafe characters (`<`, `>`, `&`) are **not** escaped (Go's default `SetEscapeHTML(false)`); `/` is not escaped. In a string, `"`, `\`, and the control characters U+0000 to U+001F are escaped, as `\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t`, or `\u00XX` with lowercase hexadecimal digits, and so are U+2028 and U+2029, as their `\u` escapes, as Go's `encoding/json` writes them; no other character is escaped.
- Arrays are ordered semantically where order is meaningful (choices by author order, branch outputs, text segments, script statements) and otherwise sorted ascending by `id`.
- Integers serialise without a decimal point; floats use the shortest representation that round-trips, as JavaScript's `JSON.stringify` writes it: in positional notation for a magnitude from 1e-6 to less than 1e21, which takes in every value within ±1e9 but those nearer 0 than 1e-6, and otherwise as `d.ddde±X`, as `1e+21` and `1e-7`, with `-0` written as `0`. Node positions are rounded to 2 decimal places before serialisation. As a result, an integral `float` and an `int` look the same in JSON. Consumers must type every number by its declaration, never by its lexical form (§5.8.9).
- Optional fields are omitted when unset rather than emitted as `null`. `null` never appears in the published format: every JSON Schema forbids it, and both the runtime loader and `Validate` treat a `null` anywhere in published data as `schema_invalid`. Examples: a global variable has no `boardId` key, and a draft manifest has no `snapshot.version` key (§7.8).
- No timestamps, hostnames, or random values appear anywhere except the manifest's `snapshot` and `generator` blocks.
- **No personal data appears in any published file**, including the manifest. There are no user names, emails, or user IDs. Published snapshots are immutable and get copied into game repositories, so anything personal in them could never be erased (FR-GDPR-02). The publisher is a property of the `snapshot` row (`published_by`, a user ID) and is resolved to a display name, or to the tombstone identity, only when the API is read.
- File paths in the manifest use forward slashes and are sorted.

### 6.3 File layout in the Godot project

```
res://storycreep/
  connection.json           # hand-editable, committed, no secrets: instance URL, workspace, project
  storycreep.json           # manifest: schema version, project, snapshot/pin, counts, file hashes
  project/
    settings.json           # entry point, project-level flags, declared signals, host functions
    variables.json          # all global and board-scoped variable declarations
    component_types.json    # component types and attribute definitions
    components.json         # components and their attribute values
  boards/
    harbour-intro.json      # one file per board, named by the board slug
    elara-first-meeting.json
    harbourmaster.json
  assets/                   # optional, only when "include assets" is enabled
    01HQ8Z3XK4F7NAWR5TCQ9M2BVD.webp
```

Outside the game's source tree, the addon maintains:

```
user://storycreep/
  cache/<projectId>/<snapshotId>/   # previously pulled snapshots, for diff and offline rollback, each with cache.json
  backup/<timestamp>/               # pre-apply copies of locally modified files
  pull/<time>-<random>/             # a headless pull's download, removed as the pull ends (FR-GODOT-11)
  index.jsonl                       # pulled-version history: one JSON line per release applied, appended
```

During an apply, `res://storycreep/.apply/` temporarily holds the staged files (`new/`), the displaced files (`old/`), the apply plan (`plan.json`), and, after the commit point, the `committed` marker. It has a `.gdignore` and a `.gitignore` containing `*`, and it is removed when the apply commits or is rolled back. The apply state lives in the checkout, never in `user://`, because `user://` is shared by every checkout of a game with the same project name (§7.5).

Rationale: the board slug keeps file names meaningful and stable (slugs do not change implicitly), board-level granularity keeps diffs scoped to what the author actually edited, and project-level declarations live in their own files so a variable addition does not touch every board.

### 6.4 Schema versioning and migration strategy

- `schemaVersion` is a single integer for the published format, incremented on any change that an existing consumer could misinterpret. Purely additive changes (a new optional field) do not bump it; consumers **must ignore unknown object keys** and **must fail loudly on unknown enum values** in `type`, `kind`, and `op` fields. This rule is stated in the schema documentation and tested with fixtures.
- The server stores content at the current internal version and can **render** exports at the current and the previous schema version (down-rendering). If a construct cannot be expressed in the older version, the export fails with a precise message, 409 `schema_unrepresentable`, which names each construct (FR-SYNC-01); it is never silently dropped.
- The addon declares `supported_schema = {min, max}`. Pull negotiates `min(server_max, addon_max)`; if that is below `addon_min` or `server_min`, the pull is refused with a message naming which side to upgrade (FR-SYNC-07).
- The server declares the versions that it reads at `/version`, as `published_schema` `{min, max}`, from the oldest to the newest. A release declares real versions alone, whose schemas `/schema/published` holds, and every one of them until a version's support window (below) ends and the server stops reading it. A runtime (the Godot addon's, play mode's, and the reference runtime) refuses a manifest whose `schemaVersion` is outside its range as `schema_unsupported`, before it checks anything else of the manifest, a newer `astVersion` included, but that it is JSON as the files of every version are: UTF-8 without a byte order mark, nested at most 10,000 deep, and without `null` (§6.2), an escape of a lone surrogate, or a number written with an exponent beyond ±999. No version changes those rules, since a runtime reads a newer manifest's version by them.
- **Expression semantics are versioned separately** by `ast_version` (FR-EXPR-04), because new built-ins and Unicode table updates are additive at the JSON level, so `schemaVersion` does not change, but they still change what a runtime must be able to evaluate, as the call of a host function does (`ast_version` 2). The manifest carries `astVersion`, the highest `ast_version` among the constructs the snapshot uses. The addon declares `supported_ast_max`, and the runtime has the same value because it ships in the same addon. A snapshot with `astVersion` above it is refused at pull ("update the addon") and, if it is already on disk, at load with `runtime_error(ast_unsupported)`. As a second line of defence, the runtime loader checks every `call` name against its built-in table (and the project's declared host functions) and reports an unknown one as `unknown_construct` at load.
- Stored-content migrations (internal) are forward-only, pure functions with fixtures per version, run on upgrade; every published schema version keeps a fixture project in `/schema/fixtures/vN/` that CI migrates and validates. The synthetic test version of FR-DATA-03 keeps its fixtures outside `/schema`. A migration runs one version at a time. Each step reports every value that the next version cannot hold as it was: its file, its entity, its field, and its values before and after, with no "after" for a dropped value. The project's migration log stores that report once for each snapshot and step, in the transaction that stores what the migration wrote (FR-DATA-03 AC2). A renderer down to the previous version fails and names each construct that version cannot express (AC3). Whatever a migration or a renderer takes and returns validates against its version. A version's fixture never changes once another version supersedes it.
- Support window: a published schema version is readable by the server for at least 12 months and at least two minor releases after it is superseded; the deprecation appears in the changelog and in `/docs`.
- The save-state format (§8.5) is versioned independently, because it changes for different reasons.

### 6.5 Examples

**`storycreep.json` (manifest)**

```json
{
  "astVersion": 1,
  "boards": [
    { "entryNodeId": "nd_01HQ8Z41M9D2PK7VW3RB6XGHTY", "file": "boards/harbour-intro.json", "id": "bd_01HQ8Z3XK4F7NAWR5TCQ9M2BVD", "name": "Harbour Intro", "slug": "harbour-intro" },
    { "entryNodeId": "nd_01HQ8Z9R2M5K8W3XTVNPQ7DCBA", "file": "boards/elara-first-meeting.json", "id": "bd_01HQ8Z9N4T7K2W5XRVNPQ8DCBE", "name": "Elara — First Meeting", "slug": "elara-first-meeting" },
    { "entryNodeId": "nd_01HQ8ZB1T4V7K2MC9XRPW5NDYF", "file": "boards/harbourmaster.json", "id": "bd_01HQ8ZAX6P3R9T1K7MWVND2CQJ", "name": "Harbourmaster", "slug": "harbourmaster" }
  ],
  "counts": { "boards": 3, "components": 4, "connections": 58, "nodes": 42, "variables": 6 },
  "entry": { "boardId": "bd_01HQ8Z3XK4F7NAWR5TCQ9M2BVD", "nodeId": "nd_01HQ8Z41M9D2PK7VW3RB6XGHTY" },
  "files": {
    "boards/elara-first-meeting.json": "sha256:7b1e84cc413fe273e190ecee734b4c6021588589e8445ce6b7575406f5a11671",
    "boards/harbour-intro.json": "sha256:0ac9d71fa2c808777b7b27a17e20f7940d7ffa2f67251f9ef86d32e6b6a8ca1c",
    "boards/harbourmaster.json": "sha256:31f4a75bae9af1993eed5e17762ae6f8469f874fc5352dc61bd5c3465dcfd141",
    "project/component_types.json": "sha256:a9021a2cc974b32d40c775d432206eaf8502d205b05cee1d2035d68e711c09e0",
    "project/components.json": "sha256:c7710aa17083079d59b058cb5cc1bdd9d151edf60ab244f6b599126917401517",
    "project/settings.json": "sha256:4e0d5d8cdcc789e42b0ec2f60affb1940e2a76385581b8b468734f9c3a1d660b",
    "project/variables.json": "sha256:9d3acc5d88a51aca0a50d5cc3dc65c0ee46853e8f5dc44c8e20eb779d31747f9"
  },
  "generator": { "name": "storycreep", "version": "0.9.0" },
  "project": { "id": "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP", "name": "Harbour", "slug": "harbour" },
  "schemaVersion": 1,
  "snapshot": {
    "channel": "release",
    "contentHash": "sha256:5f2ced7002b439e9ac845f22357d822bac1444730fbdb6016d3ec9432297b9ec",
    "id": "snp_01HQ9A7TBE5N2WQX8K4YJ3MDCR",
    "note": "Harbour intro + keeper gate",
    "publishedAt": "2026-10-12T18:04:31Z",
    "version": "1.4.0"
  }
}
```

The `boards` index (sorted by `id`, per §6.2) maps every board ID to its slug, name, entry node, and file. Jumpers, `entry.boardId`, save-state cursors, and `get_board()` all address boards by ID, so the runtime resolves a board through this index alone. It opens exactly one board file per board entered and never scans board files to find an ID. Every `file` in the index must also appear in `files`; `Validate` and the runtime loader both check this.

**`project/variables.json`**

```json
{
  "schemaVersion": 1,
  "variables": [
    {
      "default": false,
      "description": "Player has met Elara at the lighthouse.",
      "id": "var_01HQ8Z5BRT9C4F2M7XKDPV6NHA",
      "key": "met_elara",
      "scope": "global",
      "type": "bool"
    },
    {
      "default": 0,
      "id": "var_01HQ8Z5C2K8W1D5J9NTQZR4YBE",
      "key": "harbour_rumours",
      "scope": "global",
      "type": "int"
    }
  ]
}
```

**`project/settings.json`**

```json
{
  "entry": { "boardId": "bd_01HQ8Z3XK4F7NAWR5TCQ9M2BVD", "nodeId": "nd_01HQ8Z41M9D2PK7VW3RB6XGHTY" },
  "functions": [
    {
      "description": "Whether the player carries the item.",
      "name": "has_item",
      "parameters": [{ "name": "item", "type": "string" }],
      "pure": true,
      "returns": "bool"
    }
  ],
  "schemaVersion": 1,
  "signals": ["lighthouse_lit"]
}
```

`signals` names the signals that the project's scripts emit with `signal()`, sorted, which `list_signals()` returns (§8.4.1). `functions` declares the project's host functions (FR-EXPR-05), sorted by name, which `list_functions()` returns, whether or not an expression calls them, and a project that declares none leaves it out: an addition to the format that changes nothing of what a runtime of before reads, which ignores it (§6.4). A project-level flag is an optional field, added when one exists.

**`project/component_types.json`**

```json
{
  "componentTypes": [
    {
      "attributes": [
        { "default": 0, "id": "atr_01HQ8Z8M4K7R2W9XTVNPQ5DCBF", "key": "trust", "name": "Trust", "runtime": true, "type": "int" },
        { "default": "calm", "id": "atr_01HQ8Z8N5K2R7W4XTVNPQ6DCBG", "key": "mood", "name": "Mood", "options": ["calm", "wary", "angry"], "runtime": true, "type": "enum" },
        { "default": "", "id": "atr_01HQ8Z8P6M3R8W5XTVNPQ7DCBH", "key": "title", "name": "Title", "runtime": false, "type": "string" },
        { "default": "", "id": "atr_01HQ8Z8Q7N4R9W6XTVNPQ8DCBJ", "key": "bio", "name": "Biography", "runtime": false, "type": "text" }
      ],
      "id": "ct_01HQ8Z6T2M5K9W3XRVNPQ7DCBA",
      "key": "character",
      "name": "Character"
    },
    {
      "attributes": [],
      "id": "ct_01HQ8Z6V3N6K0W4XRVNPQ8DCBB",
      "key": "item",
      "name": "Item"
    }
  ],
  "schemaVersion": 1
}
```

**`project/components.json`**

```json
{
  "components": [
    {
      "attributes": {
        "atr_01HQ8Z8M4K7R2W9XTVNPQ5DCBF": 1,
        "atr_01HQ8Z8N5K2R7W4XTVNPQ6DCBG": "wary",
        "atr_01HQ8Z8P6M3R8W5XTVNPQ7DCBH": "Keeper of the Lighthouse",
        "atr_01HQ8Z8Q7N4R9W6XTVNPQ8DCBJ": "Raised on the rock.\nKnows every ship by its lamp."
      },
      "componentTypeId": "ct_01HQ8Z6T2M5K9W3XRVNPQ7DCBA",
      "id": "cmp_01HQ8Z7KD3M9P2W5XRTVNQ4BCF",
      "image": "ast_01HQ8ZG2K5M8W1R4XTVNPQ6DCB",
      "key": "elara",
      "name": "Elara"
    },
    {
      "attributes": {},
      "componentTypeId": "ct_01HQ8Z6V3N6K0W4XRVNPQ8DCBB",
      "id": "cmp_01HQ8Z7M5E4N1Q3W6YSVPR5CDG",
      "key": "brass_key",
      "name": "Brass Key"
    }
  ],
  "schemaVersion": 1
}
```

A component holds a value of every attribute definition of its type, runtime or not, by the definition's ID, each of the definition's type: one that is not `runtime` is static data that a game may show, as a character's title, which expressions do not read (FR-COMP-03). A component's rich-text description is for its authors, and is in the authoring export alone (FR-DATA-01). A component's `image`, as an element's `cover`, is an asset's ID, whose file is `assets/<the ID's body>.<its extension>` when the snapshot includes assets.

**`boards/harbourmaster.json`** (abridged — one element, one gated choice, one branch)

```json
{
  "board": {
    "entryNodeId": "nd_01HQ8ZB1T4V7K2MC9XRPW5NDYF",
    "id": "bd_01HQ8ZAX6P3R9T1K7MWVND2CQJ",
    "name": "Harbourmaster",
    "slug": "harbourmaster"
  },
  "connections": [
    {
      "condition": {
        "ast": {
          "kind": "binary",
          "left": { "kind": "var", "name": "met_elara", "ref": "var_01HQ8Z5BRT9C4F2M7XKDPV6NHA" },
          "op": "eq",
          "right": { "kind": "lit", "type": "bool", "value": true }
        },
        "source": "met_elara == true"
      },
      "from": "nd_01HQ8ZB1T4V7K2MC9XRPW5NDYF",
      "fromPort": "out",
      "id": "cn_01HQ8ZC4M7D1F8K3NRTQW9XJVB",
      "label": { "segments": [{ "kind": "text", "marks": [], "value": "The keeper sent me." }] },
      "onTraverse": {
        "ast": {
          "kind": "script",
          "statements": [
            {
              "kind": "assign",
              "op": "+=",
              "target": { "kind": "var", "name": "harbour_rumours", "ref": "var_01HQ8Z5C2K8W1D5J9NTQZR4YBE" },
              "value": { "kind": "lit", "type": "int", "value": 1 }
            }
          ]
        },
        "source": "harbour_rumours += 1"
      },
      "order": 0,
      "to": "nd_01HQ8ZB9W2K5R8T4MCXVND7QPJ"
    }
  ],
  "nodes": [
    {
      "id": "nd_01HQ8ZB1T4V7K2MC9XRPW5NDYF",
      "isEnding": false,
      "kind": "dialogue",
      "position": { "x": 240, "y": 120 },
      "speaker": "cmp_01HQ8Z7KD3M9P2W5XRTVNQ4BCF",
      "text": {
        "preview": "Harbour's closed to strangers. State your business.",
        "segments": [
          { "kind": "text", "marks": [], "value": "Harbour's closed to strangers. State your business." }
        ]
      },
      "title": "Harbourmaster greets you",
      "type": "element"
    },
    {
      "id": "nd_01HQ8ZD2P5K8W1M4RTXVNQ9CBJ",
      "outputs": [
        {
          "condition": {
            "ast": {
              "kind": "binary",
              "left": { "attribute": "atr_01HQ8Z8M4K7R2W9XTVNPQ5DCBF", "kind": "attr", "name": "elara.trust", "ref": "cmp_01HQ8Z7KD3M9P2W5XRTVNQ4BCF" },
              "op": "gte",
              "right": { "kind": "lit", "type": "int", "value": 3 }
            },
            "source": "elara.trust >= 3"
          },
          "id": "bo_01HQ8ZE5R8K2M7W4XTVNPQ3DCB",
          "kind": "if",
          "order": 0
        },
        { "id": "bo_01HQ8ZE6T9M3K8W2XRVNPQ4DCB", "kind": "else", "order": 1 }
      ],
      "position": { "x": 640, "y": 120 },
      "title": "Does he trust the keeper?",
      "type": "branch"
    }
  ],
  "schemaVersion": 1
}
```

A node's `text` and a connection's `label` ship rich text as its `segments` (ADR-020): its texts, values (`value`, with the variable or the component and attribute that it reads), and mentions (`mention`, with the component's name), in order, each with its `marks`, and the segments where its paragraphs (`paragraph`), list items (`item`, with its depth, its list's kind, and an ordered list's number), and line breaks (`break`) begin. A document of one paragraph has only inline segments, as above. A node's text also has a `preview`, its plain text cut to 100 characters. `/schema/rich-text/README.md` describes each kind, the plain text, and the preview. An element's empty text, a connection's empty label, an empty title, and a node without tags leave the field out (§6.2), and an element always has `isEnding`.

Each file's JSON Schema is in `/schema/published/v1/`, with one of an expression's AST, which the server generates from its Go types, and from which the web app's TypeScript types are generated (FR-DATA-04); each schema's `$id` is the URL of its file, which names the format's version. Every example of this section is one of the schemas' examples. `/schema/published/README.md` describes every file's fields, the rules that a consumer reads them by, and what a consumer checks beyond the schemas, as that every reference resolves. Every object may hold a key that its schema does not define, of any value but `null`, which a consumer ignores (§6.4). A node is an element, a branch, or a jumper by its `type`, and a manifest's snapshot a release or a draft by its `channel`, and each of these variants takes no key that another variant of its kind defines, so that a jumper has no `text` and a draft no `version` (§7.8): a field that one variant has is added to another only with a new `schemaVersion`.

**Jumper node**

```json
{
  "id": "nd_01HQ8ZF7K2M9W4R8XTVNPQ5DCB",
  "position": { "x": 980, "y": 320 },
  "target": { "boardId": "bd_01HQ8ZAX6P3R9T1K7MWVND2CQJ", "nodeId": "nd_01HQ8ZB9W2K5R8T4MCXVND7QPJ" },
  "title": "→ Quest: The Dark Light",
  "type": "jumper"
}
```

---

## 7. Sync and versioning design

### 7.1 The core guarantee

> Editing in the web app can never change a game build. Game data changes only when a human, in the Godot editor or in an explicitly scripted CI step, reviews a diff and confirms it.

Everything in this section exists to make that guarantee hold, and to make it *visible* — a developer should be able to tell, at a glance, which version their game is on and what would change if they moved.

### 7.2 Draft and snapshots

| | Draft | Snapshot (release) |
| --- | --- | --- |
| Mutability | changes continuously as authors work | immutable once `ready` |
| Identity | the project itself | `snp_…` + semantic version |
| Validation | continuous, advisory | gate: errors block publishing |
| Pullable | yes, explicitly, marked as draft | yes, the default path |
| Pinnable | no | yes |
| Retained | n/a | forever (self-hosted); plan-based (hosted) |

### 7.3 Snapshot lifecycle

```
draft ──publish()──► snapshot(building) ──build ok──► snapshot(ready) ──► (immutable forever)
                              │
                              └──build/validation failure──► snapshot(failed) ──► kept as a record, never pullable; its version is free again
```

1. The author triggers publish with a version and a required changelog note.
2. The server runs validation (FR-DEP-03) as a pre-check so the author gets an immediate answer; errors abort, warnings require acknowledgement. The request records the project `seq` the author validated against (`acknowledged_seq`), which may not be past the project's, and the set of acknowledged warnings, each named as the report names it: its code, its entity, its field, and what else it names, of which the snapshot keeps those that name a warning of the draft that the pre-check validated. An error is answered with 409 `publish_blocked`, and a warning that is neither muted nor acknowledged with 409 `warnings_unacknowledged`, each listing those findings, and nothing is published; a warning muted on its entity needs no acknowledgement, since its mute is the recorded decision to publish with it (FR-DEP-03 AC4). A version that is not greater than the newest of the project's `building` and `ready` snapshots is answered with 409 `version_not_newer`. Otherwise the snapshot is added, `building`, and the publication is recorded in the audit log (FR-TEN-07).
3. A job opens one read-only `REPEATABLE READ` transaction, so everything it reads is a single consistent view of the draft, and records that view's project `seq` as the snapshot's `source_seq`. Inside that same transaction it **re-runs validation**, serialises the project at the current schema version into the published file layout, computes per-file SHA-256 and an overall content hash, and validates every file against the JSON Schema. The content hash is the SHA-256 of a line for each file but the manifest, in the order of their paths, of its path, a space, its hash as the manifest's `files` holds it, and a line feed, so that it covers what the content files hold and nothing of the manifest's `generator` and `snapshot` blocks, and unchanged content published again has the same one (FR-SNAP-01 AC2); a draft's is computed alike (§7.8). Edits committed after the transaction starts are invisible to the build, and edits committed between the pre-check and the build are validated before they can be published.
4. If the job's validation finds any error, the snapshot becomes `failed` with code `validation_failed`. If `source_seq` differs from `acknowledged_seq` and the job finds a warning that was not acknowledged, the snapshot becomes `failed` with code `validation_changed`, and the author re-publishes to acknowledge it, with the same version if they like, because a `failed` snapshot does not reserve its version. A muted warning counts for neither. A build that fails itself, as on a file that does not validate against the JSON Schema (FR-DATA-04 AC1), or on every attempt of its job, makes the snapshot `failed` with code `build_failed`. The report stored with the snapshot is always the job's report, so it describes exactly the published content.
5. Otherwise the files and metadata are stored, and the snapshot becomes `ready` and is from then on byte-stable. Database-level protection (revoked `UPDATE` grant on content columns plus a trigger) prevents mutation even by buggy code. Deleting a whole snapshot is still allowed, but only for the retention job (FR-SNAP-06) and for workspace or project hard deletion.
6. The snapshot appears over the API and in the Godot dock.

**Versioning:** semantic-ish, author-controlled. The system proposes a patch bump of the newest version of the project's `building` and `ready` snapshots, or `0.1.0` for a project that has none; the author may choose minor or major or type a version. Versions are unique and increasing per project among `building` and `ready` snapshots; a `failed` build releases its version. The version has no automatic semantics — it is a label for humans — but the UI suggests major for "content removed or variables retyped" based on the diff against the previous release: the diff of the newest `ready` release into the draft, where it removes any entity or changes a variable's `type`, which suggests the next major version after the newest of the `building` and `ready` snapshots, for the author to take or leave. None is made while a snapshot newer than that release is building, since the diff would not be against the previous release.

### 7.4 Entity-level diff

Diffs are computed over entities, not files or text, so the result reads like a change list rather than a patch. One diff structure, whose JSON Schema is `/schema/diff/v1/diff.schema.json`, generated from the server's Go types (FR-DATA-04), is consumed by the web UI, the Godot addon, and CI. `/schema/diff-corpus/README.md` specifies it whole, with a corpus of pairs of file sets and their diffs that every implementation gives (FR-SNAP-04 AC4).

Both sides are snapshots' files at one version of the published format, which the diff names as its `schemaVersion`. An entity is compared by its ID, by every field that its file holds it with but its ID and what is an entity of its own: a branch's outputs, whose branch is a field of their own, and a component type's attribute definitions, whose type and place among the type's are fields of their own, as each value of a component's attributes is. A key that the format does not define, which a consumer ignores (§6.4), is no field, and an optional field written with the value that the format leaves out, a `resetOnEnter` of `false` or `tags` of `[]`, is one that its side does not have. A field that one side has and the other does not is a changed field. Two values are the same where they are one JSON value, each number read as the double that it is, `-0` as `0`, as a consumer reads each value of a declaration's type, a variable's default, an attribute definition's default, or a component's value of an attribute, so that `2` and `2.0` of an `int` are one value. A rich text and an expression are compared as their files hold them, and shown as their plain texts and their sources, so that a text whose marks alone changed is modified with the same plain text on both sides. Both sides are snapshots that validate.

Classification rules:

| Situation | Classification |
| --- | --- |
| Entity ID present in `to` only | `added` |
| Entity ID present in `from` only | `removed` |
| Same ID, different field values | `modified`, with a per-field before/after list |
| A node or a connection with the same ID on a different board | `moved`, with its source and target board, and the fields that also changed, never `cosmetic` |
| A branch output with the same ID on a different board, as one whose branch moved, or that another board's branch holds | never `moved`: `modified` if its own fields changed, its `branch` among them |
| Variable with same ID, different `key` | `modified` on field `key` (never add+remove) |
| Variable with same ID, of another board or scope | `modified` on `boardId`, and on `scope` too where its scope changed |
| Rich-text field changed | `modified` with both plain texts and a word-level text diff for display |
| Expression changed | `modified` with both `source` strings and a flag, `refsChanged`, for whether the referenced entity set changed |
| Only `position` changed | `modified` but tagged `cosmetic`, collapsed by default in the UI |

A change names its entity by what identifies it, as the `to` side has it, or as the `from` side had it where it was removed, each that is not empty: a node's type, title, and preview, a variable's key and type, a connection's label and its two nodes. An added or removed entity lists no fields. The changes of the project's files are listed by kind, and those of what boards hold are grouped by board, the nodes, then their branch outputs, then the connections, each sorted by ID, an entity that was removed on the board that it was on and every other on the board that it is on. `summary` counts every change, of every kind, and of each kind. The server's diff (FR-SYNC-02) may leave changes out to size it for display, which `truncated` and each list's `omitted` count; its summary still counts every change.

```json
{
  "boards": [
    {
      "board": { "id": "bd_01HQ…", "name": "Harbourmaster", "slug": "harbourmaster" },
      "changes": [
        { "change": "added", "id": "nd_01HQ…", "kind": "node", "preview": "Harbour's closed to strangers. State your business.", "title": "Harbourmaster greets you", "type": "element" },
        { "change": "modified", "fields": [{ "after": "met_elara == true", "before": "met_elara == true && harbour_open", "field": "condition", "refsChanged": true }], "from": "nd_01HQ…", "id": "cn_01HQ…", "kind": "connection", "label": "The keeper sent me.", "to": "nd_01HQ…" }
      ],
      "omitted": 0
    }
  ],
  "from": { "contentHash": "sha256:5f2c…", "id": "snp_01HQ…", "kind": "snapshot", "version": "1.3.0" },
  "project": {
    "attributes": [],
    "componentTypes": [],
    "components": [],
    "fields": [],
    "omitted": 0,
    "variables": [
      { "change": "added", "id": "var_01HQ…", "key": "harbour_rumours", "kind": "variable", "type": "int" },
      { "change": "modified", "fields": [{ "after": 0, "before": false, "field": "default" }, { "after": "int", "before": "bool", "field": "type" }], "id": "var_01HQ…", "key": "keeper_state", "kind": "variable", "type": "int" }
    ]
  },
  "schemaVersion": 1,
  "summary": {
    "added": 14,
    "cosmetic": 23,
    "kinds": {
      "attribute": { "added": 0, "cosmetic": 0, "modified": 0, "moved": 0, "removed": 0 },
      "board": { "added": 0, "cosmetic": 0, "modified": 0, "moved": 0, "removed": 0 },
      "branch_output": { "added": 0, "cosmetic": 0, "modified": 0, "moved": 0, "removed": 0 },
      "component": { "added": 0, "cosmetic": 0, "modified": 0, "moved": 0, "removed": 0 },
      "component_type": { "added": 0, "cosmetic": 0, "modified": 0, "moved": 0, "removed": 0 },
      "connection": { "added": 1, "cosmetic": 0, "modified": 5, "moved": 0, "removed": 0 },
      "node": { "added": 12, "cosmetic": 23, "modified": 3, "moved": 1, "removed": 2 },
      "project": { "added": 0, "cosmetic": 0, "modified": 0, "moved": 0, "removed": 0 },
      "variable": { "added": 1, "cosmetic": 0, "modified": 1, "moved": 0, "removed": 0 }
    },
    "modified": 9,
    "moved": 1,
    "removed": 2
  },
  "to": { "contentHash": "sha256:9a41…", "id": "snp_01HQ…", "kind": "snapshot", "version": "1.4.0" },
  "truncated": false
}
```

### 7.5 Pull protocol

1. **Check** (optional, user-initiated, or, once the developer turns it on, when the editor opens the project and when it regains focus, at most every 15 minutes, FR-SYNC-03): `GET /projects/{id}/snapshots?status=ready&limit=1`, the newest release (FR-SNAP-02) — metadata only. No file is written.
2. **Negotiate schema:** the addon reads the server's range at `GET /version` (`published_schema` `{min, max}`, which every client reads without a token) and fetches at the highest version that both sides support; where they support none in common, the pull is refused before anything is downloaded, naming the side to upgrade with both ranges (§6.4, §7.9). The target snapshot's `astVersion` is read from the manifest of the archive that step 3 downloads, which is checked before the cache keeps any of it: one that exceeds the addon's `supported_ast_max` is refused there, and nothing is written (§6.4, FR-EXPR-04 AC4); so is one that the cache holds already, as a newer addon of another checkout may have kept. A rollback whose release the cache holds whole, at a version that the addon reads, skips this step and takes it at that version, so that it needs no network (§7.6).
3. **Fetch into the cache** (on *Review changes*, a user action): if the target is not already in `user://storycreep/cache/…`, download `GET /projects/{id}/snapshots/{snap}/export?schema=n` as a zip into the cache. The archive is checked before anything is kept (path rules below, SHA-256 of every file against its manifest). Nothing under `res://` is touched. A download takes at most 256 MiB, in at most 5 minutes. The checks read the archive's central directory itself, and refuse the archive, naming the offending member where there is one, if it is not one zip of one disk, or is of ZIP64, or has a comment, or bytes between its central directory and the record that ends it, any of which could have a zip reader read another central directory than the one checked; if a member's path breaks the path rules, or is a second of one name, or of one that differs only by case; if a member is not a file, as a link or a directory, is encrypted, or is compressed otherwise than stored or with Deflate; if a member is larger than 64 MiB unpacked, or the members together are larger than 512 MiB, as they declare their sizes; or if there is no manifest. The manifest must be of the release and the project asked for, and of the version asked for, and list every other member in its `files` map and no file that is not one, and each file must be of its declared size and of its manifest's hash.
4. **Diff locally:** the addon computes the entity-level diff (§7.4) itself, comparing the files currently in `res://storycreep/` with the cached target. Both sides are local files, so the same code path serves pulls, rollbacks, draft pulls, and offline use, and the diff carries full before/after field values in every case. The addon also re-hashes local files against the current manifest to detect local modifications. The GDScript diff and the Go diff service (FR-SNAP-04) must produce identical output for the shared diff corpus in `/schema/diff-corpus`. The target is always fetched at the negotiated version, the highest one both sides support (FR-SYNC-07), never at the local files' version, so a project moves to a newer schema on its next pull. The entity diff needs both sides at one schema version. If the local files are at a different version, the addon fetches the *local* snapshot (`manifest.snapshot.id`) at the negotiated version, from the cache or the server, and diffs that against the target. The local-modification check still re-hashes the files on disk against the local manifest. If the local side cannot be obtained at the negotiated version (draft data, a snapshot deleted by retention, or no network and no cache), the addon shows a file-level comparison labelled "schema upgrade — entity diff unavailable", names the reason, and allows the apply only after an extra confirmation: each file that the apply adds, removes, or writes again is listed, and the Apply changes dialog counts them, and enables its button only once the developer ticks that they apply it without an entity diff. The apply writes the target at the negotiated version.
5. **Confirm:** the user confirms a dialog naming the target version, the number of changes, and any locally modified files that will be overwritten.
6. **Apply (planned, all-or-nothing):**
   1. *Preflight:* check that no earlier apply's `.apply/` is there, that no link is at a target path or at a folder between `res://storycreep/` and it, and no folder at a target path, that every file that the apply moves aside can be read and is not read-only, which Windows lets a rename move but not a deletion remove, and that free space, where the system reports it, is at least twice the size of the new files; where it does not, the first write that fails catches a full disk. Any failure refuses the apply before anything changes. The operations are each file of the target that is not on disk (add) or differs from the one there (replace), each file of the current manifest's `files` map that the target lacks and that is on disk (delete), and `storycreep.json`; a file that is the target's already is left as it is.
   2. *Plan:* make `res://storycreep/.apply/`, with a `.gdignore`, so Godot neither imports nor exports it, and a `.gitignore` containing `*`, so it is never committed, and write `.apply/plan.json` once. It lists every planned operation (replace, add, delete) in order, with the path, the SHA-256 of the current file (replace, delete), and the SHA-256 of the new file (replace, add). It also carries a checksum of its own contents. The addon closes the file, reads it back, and verifies the checksum before any file is moved or staged. The plan is never rewritten, and no per-step progress is recorded anywhere: recovery works out progress from the files themselves.
   3. *Stage:* check that no file that the apply moves aside is locked, by moving each to `.apply/old/<path>` and back, which refuses the apply, rolled back by its plan, before any file is replaced; on Windows this catches files held open by the editor or antivirus. Then write every new file into `.apply/new/`, and check it against the hash that the target's manifest records. It is on the same volume, so renames are atomic.
   4. *Swap:* for each operation in order, rename the existing file (replace, delete) to `.apply/old/<path>`, and then rename the staged file (replace, add) into place. `storycreep.json` is always swapped last, so the manifest never describes files that are not on disk.
   5. *Commit:* create the empty file `.apply/committed`. Creating it is the commit point. Then delete `.apply/old/`, `.apply/new/`, `plan.json`, and `committed`, and delete the ignore files and the directory last, so that Git never sees what a deletion that stops leaves of it.

   The plan and the commit marker live inside the checkout's own `res://storycreep/.apply/`, not under `user://`. Godot keys `user://` by the project's configured name, not by its folder, so two clones or worktrees of one game share `user://`. A journal there could be recovered against the wrong checkout.

   **Recovery** runs when a step fails before the commit point, and at every addon start while `.apply/` exists, before anything else happens. A step that fails before the plan is verified has moved no file, so the apply removes `.apply/` itself. A step that fails after it has the apply reconcile, as below, only the operations that it started: the stage's own move of a file that it could not move back, or the swaps that started, the failing one's once it has moved its file aside. The file of an operation that never started is left as it is, even one that someone edited during the apply, as a refusal leaves it. Recovery at an addon start or a retry cannot tell which operations started, since nothing records progress, so it reconciles every one.
   - **`committed` exists:** the new files are all in place, so **never roll back**. Finish the cleanup in the order of step 5. Cleanup is idempotent, so a second crash during cleanup is handled the same way. Files that do not match the manifest's hashes, as after a power loss, keep `.apply/` and enter the blocking state below instead.
   - **`plan.json` is readable and its checksum matches:** roll back by reconciling each operation, in reverse order, against the filesystem, using the hashes in the plan. If `<path>` holds the planned old hash, the operation never started, or was rolled back already, or the file was restored, as from version control: remove `.apply/old/<path>`, the same file, if it is there, and stop, as below, where it is another file. Otherwise, if `.apply/old/<path>` exists, the original was moved aside. Remove the file at `<path>` if one is there and its hash equals the planned new hash, then move the original back. If the operation is an add, and `<path>` holds the planned new hash, delete it; where it holds nothing, the add never started. In any other case recovery stops, as below. Each reconciliation is idempotent and needs no progress record, so a crash between the two renames of a swap (original moved aside, new file not yet in place) is recovered by moving the original back, and a crash during recovery is recovered by running it again. Then delete `.apply/` in the order of step 5, as every deletion of it is, so that one that stops before the plan is deleted leaves the plan, which the next recovery rolls back by again; one that stops after it, while the ignore files or the directory are deleted, leaves a directory without it, as below.
   - **`plan.json` is missing or its checksum does not match:** files are moved or staged only after the plan has been verified, and the plan is deleted only once every file is back in place or the apply is committed, so after a process crash this means no file is out of place. Move back every file found in `.apply/old/`, if any, removing it instead where `<path>` holds the same file, then delete `.apply/new/` and the plan, and run `Validate`. If `Validate` passes, delete `.apply/`. Otherwise keep `.apply/` and enter the blocking state below. `Validate` fails on a file changed by hand before the apply, so a crash while `.apply/` and its plan are written, or after its plan is deleted, blocks on such a file; the order of step 6 confines that to those moments.

   If a rollback step itself fails, or a file at a planned path that it reconciles matches neither the planned old hash nor the planned new hash (someone edited it during the apply), recovery stops without deleting anything. The dock shows a blocking "incomplete apply — retry recovery" state that offers *Retry recovery*, and *Repair (re-pull pinned)* where the manifest pins a release that it can re-pull (FR-GODOT-04), and `Validate` fails until one of them succeeds. *Repair* first checks what the apply's preflight checks, but for `.apply/` itself, and backs up the files changed by hand that it overwrites, unless the developer turned that off (§7.7), and checks again that the disk has the room that the apply needs, which that backup may have taken, so that a repair that any of them refuses leaves this state as it is. It then copies every file of `.apply/` but its ignore files to a new backup, `user://storycreep/backup/<timestamp>/.apply/`, checks each copy against its file, and only then removes those files, in the order of step 5, and the folder, so that a copy in `.apply/old/` that holds a change is kept; a link in `.apply/`, or a file that cannot be copied, stops it before it removes anything, and keeps no copy of `.apply/`; a file that cannot be removed stops it, which changes nothing more, and keeps the backup. Last, it applies the pinned release as any apply does. Apply is disabled meanwhile. Putting back the file that recovery names as it was before the apply, as from version control or from the backup of the files changed by hand (§7.7), or removing it where the apply added it, and retrying, for each file that it names, ends it too: recovery then finds the file of before the apply in place. Version control alone does not always do it: it restores the committed file, which is not the one of before the apply where that was changed by hand and not committed, it keeps a file that it does not track, as one that the apply added, and it ignores `.apply/`. Where `Validate` fails, restoring `res://storycreep/` from version control and retrying ends it. A copy in `.apply/old/` that is not the planned original, as a file changed during the apply that the apply moved aside and could not move back, holds that change, and version control does not restore it: the dock says to move it out of `.apply/`, and keep it, before putting back the file of before the apply. A failure while cleaning up a `committed` apply is not blocking: the data on disk is already the new version, and the dock offers to retry the cleanup.

   **Durability limit.** Pure GDScript cannot fsync: `FileAccess.flush()` empties Godot's buffer but does not force data to stable storage. The all-or-nothing guarantee therefore covers failures of the editor process: a failed write or rename, a locked file, a full disk, a crash, or a kill. After an operating-system crash or power loss, the renames, the plan, or the staged bytes may not have reached the disk in the order they were written. Recovery then does what the files allow, and `Validate` (manifest hashes against files) decides the outcome. Anything inconsistent ends in the blocking state above, from which *Repair* restores the pinned version. The game's own VCS is the outer safety net (§7.6).
7. **Record:** once the commit point is passed, or at once where the files are the target's already, append the target to the local version index, unless it is its project's last entry already, at that schema version, as when recovery finishes an apply that recorded it, and request a Godot filesystem rescan.

**Path rules.** Paths come from a downloaded archive, so they are untrusted. Every manifest entry and archive member must match exactly one of these forms: `storycreep.json`, `project/{settings,variables,component_types,components}.json`, `boards/<slug>.json` where `<slug>` matches `[a-z0-9]+(-[a-z0-9]+)*` (at most 64 characters, not a Windows reserved device name), or `assets/<26-character Crockford ID>.<png|jpg|webp|gif|svg>`. Absolute paths, `..`, backslashes, drive letters, empty segments, symlinks, and duplicate names that differ only by case are rejected. A single violation refuses the whole pull before anything is written, with the offending path named in the error.

**Deletion scope.** The apply deletes only files that are listed in the *current* manifest's `files` map and absent from the new one. `connection.json`, files the addon never wrote, and anything outside the managed paths are never deleted. `Validate` reports such files as "unmanaged" but leaves them alone.

### 7.6 Pinning and rollback

- The pin *is* `manifest.snapshot.id`: the data on disk and the recorded version are the same fact, so they cannot disagree.
- `connection.json` may additionally declare `"pinnedVersion": "1.4.0"` to make CI fail if someone applies a different version — a policy pin, checked by `Validate` and by the headless CLI. The Status tab's *Pin* writes the version of the release that the files hold there, and *Unpin* removes it, keeping the file's other keys; *Pin* is disabled while the files are the working draft (§7.8). `Validate` fails where the files are another release, the working draft, or none, or where `pinnedVersion` names no version, or where the file names it but cannot be read as JSON (FR-GODOT-04), and the Apply changes dialog says so before an apply of a target that the pin does not name.
- Rollback uses the same pipeline as a pull, with `to` set to an older snapshot. The diff is therefore the reverse change, shown with the same UI.
- The local cache makes rollback work offline. If the cache is cold, the addon re-fetches; if there is no network and no cache, it says so and changes nothing. *Roll back to…* lists the versions that the local version index records (FR-SYNC-05).
- The game's own VCS remains the outer safety net: `res://storycreep/` is normal project content and should be committed.

### 7.7 Local modification detection

The manifest's `files` map is the authority. Before applying, the addon re-hashes every file; mismatches are reported as "locally modified", and so are files of the map that are gone, which the target writes again, and files at the target's paths that the map does not record (FR-SYNC-04). The user may back them up (default on) to `user://storycreep/backup/<timestamp>/` before they are overwritten. Hand-editing pulled files is not a supported workflow — it is detected, named, and surfaced so nobody loses work by accident.

### 7.8 Draft channel

Draft pulls set `snapshot.channel = "draft"`, record `pulledAt` and the draft content hash, and **omit** `snapshot.id` and `snapshot.version`, because a draft has neither. Following §6.2, absent values are omitted, never written as `null`. The runtime reports an omitted string field as `""` (`StorycreepProject.version` and `snapshot_id`, §8.4.1), and a draft-based save state omits `snapshotId` and `snapshotVersion`. Consequences:

- The Status tab's `Pin` is disabled; CI policy pins fail against a draft (`Validate`, §7.6).
- The runtime emits one warning per load and exposes `is_draft`, so a debug overlay can show it.
- The addon shows a persistent "draft data applied" indicator in the dock.
- Trade-off accepted: a draft pull can bring in half-finished work. The mitigation is labelling and friction, not prohibition — otherwise authors publish throwaway releases to test one line, which pollutes the release history and makes the release list useless.
- A draft may hold what no release may, each of it an error of the validation (FR-DEP-03), which blocks a release's build: the draft's files stand in for each as play mode does (FR-PLAY-01), so that a draft pull is never refused for it, and a runtime never meets an expression that failed to compile (FR-EXPR-03 AC1). A condition that does not compile is written as `false`, beside its source, and so is a branch's conditional output without one, so that its choice is never offered and its output never picked; a script that does not compile is left out, so that it does nothing; and a text's value reference or mention of what the draft does not hold or its board does not read, an element's speaker, a jumper's target, a board's entry node, or the project's entry that the draft does not hold, and a connection that leaves a port that its node does not have or enters a node that its board does not hold, are left out, the texts on either side of a reference joining.

### 7.9 Behaviour on schema mismatch

| Case | Addon behaviour | Runtime behaviour |
| --- | --- | --- |
| Server renders a version within the addon's range | pull proceeds at the highest common version | loads normally |
| Server's minimum > addon's maximum | refuse, message: "Update the Storycreep addon (server requires schema ≥ N, addon supports ≤ M)" | n/a |
| Addon's minimum > server's maximum | refuse, message: "Update the Storycreep server" | n/a |
| On-disk data outside the runtime's range (e.g. addon downgraded) | `Validate` flags it | `runtime_error(schema_unsupported)` and loads nothing; the game can react rather than crash mid-scene |
| Unknown object key in a known structure | ignored | ignored |
| Unknown `type`/`kind`/`op` enum value | reported by `Validate` | `runtime_error(unknown_construct)` at load, not at evaluation time: the manifest's and the project's files' as the project loads, and a board's file's as `get_board` first reads it (FR-GODOT-05) |
| Manifest `astVersion` above the addon's `supported_ast_max` | refuse, message: "Update the Storycreep addon (snapshot uses expression features from version N, addon supports ≤ M)" | `runtime_error(ast_unsupported)` at load and loads nothing |
| `call` to a function name the runtime does not know | reported by `Validate` | `runtime_error(unknown_construct)` at load, not at evaluation time, as its board's file is first read |
| A file that is not JSON as every version's is, holds `null` or a number of a power of 10 beyond ±400, which the server never writes, or lacks a value that the runtime reads, or holds one of another type, as an `int` that is not whole (§5.8.9) | reported by `Validate` | `runtime_error(schema_invalid)` at load, as for an unknown construct |
| A file of the snapshot that is not there, or cannot be read | reported by `Validate` | `runtime_error(file_unreadable)` at load, as for an unknown construct |

### 7.10 Conflict handling inside the editor

Three mechanisms, all built on per-entity revisions:

1. **Online concurrent edits.** Every mutating command carries `expected_rev` for the entities it touches. A mismatch rejects the whole batch with `revision_conflict` and the current state. The client, having a live WebSocket, will normally have applied the other user's change already and simply retries against the new revision when the edits do not overlap at field level; when they do, the user is shown both values. No change is ever silently overwritten.
2. **Offline queue.** Commands are stored locally with the revision they were authored against and replayed on reconnect (FR-OFF-04). Non-conflicting commands apply silently; conflicting ones land in a review queue that persists until resolved.
3. **Field-level merge (Collaboration phase).** Rich-text fields move to a CRDT representation so simultaneous typing merges without any dialog, while structural changes keep going through commands.

### 7.11 Push from Godot

**Not in the MVP** (ADR-025). Pull is strictly one-directional. The rationale and the design for a later opt-in push are in ADR-025; the shape is: `project:write` token, text and metadata only, per-entity revision checks, all-or-nothing apply, attributed in the operation and audit logs.

### 7.12 Trade-offs recorded

| Decision | Benefit | Cost accepted |
| --- | --- | --- |
| Explicit pull only | A build never changes under the developer | Authors cannot "just make it live"; every change needs a developer action |
| Immutable snapshots | Reproducible builds, meaningful pins | Storage grows; hosted plans need retention |
| Draft channel exists | Tight iteration loop for a solo developer | Possible to ship draft data if the warnings are ignored |
| Board-level files | Small, readable diffs | A rename of a board slug renames a file (visible as add+remove in git unless rename detection fires) |
| Deterministic export | Hash-comparable, git-friendly | Serialisation must avoid map iteration order, timestamps, and locale-dependent formatting — enforced by tests |
| IDs, not names, in references | Renames never break the published data | JSON is less human-readable; mitigated by `name` debug fields. Game code that addresses variables by key is not rename-proof; it gets a loud `unknown_variable` error, and code that needs rename safety uses IDs (§8.4) |
| Local cache outside `res://` | Rollback works offline without bloating the game repo | Cache is per-developer; a fresh clone must re-fetch to roll back |

---

## 8. Godot addon

### 8.1 Supported versions and distribution

- Godot **4.3 up to the newest stable 4.x minor** (FR-GODOT-10). The range is a rolling policy: a new minor is added within 30 days of its release. The addon warns and disables network actions in editors older than 4.3. In newer, untested editors it shows a notice and keeps working.
- Pure GDScript; no GDExtension, no compiled binaries, so it works on Windows x64/ARM64, macOS (Apple Silicon and Intel), and Linux without per-platform builds.
- Distributed as a GitHub release zip and through the Godot Asset Library, installed at `addons/storycreep/`. The addon has no third-party dependencies. The zip, `storycreep-godot-<version>.zip`, holds `addons/storycreep/` in one top-level directory of the zip's name, as GitHub's archive of a commit does, which the Asset Library's installer leaves out, so that the addon installs at `res://addons/storycreep/`, and never at the game's `res://storycreep/`. The Asset Library's entry downloads that zip, rather than an archive of the whole repository, and gives the minimum as its Godot version and the tested range in its description (FR-GODOT-10, plan note N114).
- The addon version and the schema range it supports are printed in the dock and included in support bundles.

### 8.2 Editor UI

A single bottom-panel dock named **Storycreep** with four tabs, plus one modal:

1. **Connection** — instance URL, project, which the Releases tab can pick, token status (stored in editor settings), "Test connection", addon version, supported schema range.
2. **Releases** — the workspaces and projects that the token reads, with *Use this project*, which makes one the connection's, the release list for the selected project (version, date, author, note, counts), the current local pin highlighted, whether an update exists, *Check for updates*, with its opt-in to checking automatically (FR-SYNC-03), and actions: *Review changes*, *Roll back to…*, which lists the versions that the local version index records (FR-SYNC-05), and *Pull working draft* (visually separated, amber, FR-SYNC-06).
3. **Changes** — the diff viewer: a tree grouped by board, whose groups list their changes as the user expands them, with filters (hide cosmetic, on at first; only breaking changes, the entities removed and the variables whose type changed, as the web's publish dialog counts them; only text, the changes of a node's text or a connection's label, and the nodes and connections added or removed with one), a word-level text diff for changed lines, a section for locally modified files, and *Apply*, which opens the apply confirmation, beside the diff that it needs to have displayed (FR-GODOT-03 AC2).
4. **Status** — local manifest summary (project, version/channel, pulled at, file count), *Validate*, *Repair (re-pull pinned)*, the policy pin of `connection.json`, with *Pin* and *Unpin* (§7.6), the cache's size, how many releases of each project it keeps, and *Clear cache* (FR-SYNC-08), export-preset warning (FR-GODOT-04).

Modal: **Apply changes** — names the target version, lists counts, lists files to be overwritten that were locally modified, offers "back up local files first" (default on), and requires explicit confirmation. A rollback is named as one; the working draft's is its own, naming the project and when the draft was exported in the warning colour (FR-SYNC-06 AC1); a file-level comparison's needs the extra confirmation of §7.5 step 4; and a target that the policy pin does not name is said to fail `Validate` (§7.6). All network calls are asynchronous with a cancel button; the editor never blocks.

Above the tabs, the dock shows the blocking state of an apply that did not end (§7.5) and, while the game's files are the working draft, that draft data is applied (§7.8, FR-SYNC-06 AC4).

Design constraints: the dock follows the editor theme, uses no custom fonts or icons that assume a theme, and remains usable at 1280×720.

### 8.3 Settings and secret handling

| Setting | Location | Committed? |
| --- | --- | --- |
| Instance URL, workspace ID, project ID, policy pin, include-assets flag | `res://storycreep/connection.json` | yes |
| API token | `EditorSettings` key `storycreep/tokens/<instance key>/<project ID>`, falling back to `…/<instance key>/default` (per developer, keyed so several game projects on one machine never share a token; FR-GODOT-01) | **never** |
| Plain HTTP to an instance that is not at a private address, allowed by the developer (FR-GODOT-01, NFR-SEC-18) | `EditorSettings` key `storycreep/insecure_http/<instance key>` | no |
| Check for updates automatically, off until the developer turns it on (FR-SYNC-03) | `EditorSettings` key `storycreep/check_for_updates` | no |
| Cache retention: how many releases of each project the cache keeps, 1 to 100, 10 while it is not set (FR-SYNC-08) | `EditorSettings` key `storycreep/cache_retention` | no |
| Backup-before-apply | `EditorSettings` under `storycreep/` | no |

The addon refuses to write a token into anything under `res://`, and the headless CLI reads the token only from an environment variable.

### 8.4 Runtime API

All runtime classes live under `addons/storycreep/runtime/` and are usable without the editor plugin enabled (so exported builds carry only the runtime).

#### 8.4.1 `StorycreepProject` (RefCounted)

```gdscript
static func load(path: String = "res://storycreep/", error: Dictionary = {}) -> StorycreepProject   # null where it does not load, with error set
var schema_version: int
var project_id: String
var snapshot_id: String        # "" for draft (omitted in the manifest, §7.8)
var version: String            # "" for draft (omitted in the manifest, §7.8)
var is_draft: bool
var entry: Dictionary          # { board_id, node_id }, or {} for a project without an entry
func get_board(board_id_or_slug: String, error: Dictionary = {}) -> Dictionary   # resolved via the manifest's boards index; lazily loads and caches
func list_boards() -> Array[Dictionary]                   # from the manifest's boards index; loads no board file
func get_variable_def(key_or_id: String, board: String = "") -> Dictionary   # see "Addressing variables" below
func variable_id(key: String, board: String = "") -> String                  # "" if no such variable
func list_signals() -> PackedStringArray
func list_functions() -> Array[Dictionary]                # the host functions that the project declares, sorted by name (FR-EXPR-05)
```

`load` returns `null` where the snapshot does not load (FR-GODOT-05, §7.9), and sets `error`, where it is given, to why: `{code, message, context}`, as `runtime_error` reports one, whose `context` names the snapshot's directory (`path`), its file (`file`), and the JSON Pointer of what is wrong in it (`pointer`), or `""` for the whole file. `get_board` returns `{}` for a board that the index does not have, and for one whose file does not load, whose error it sets as `load` does, with the board's ID as the context's `board`; a board's file is read once, whether it loads or not. A board is its file's JSON, `board`, `nodes`, and `connections`; an entry of the index is the manifest's, `id`, `name`, `slug`, `file`, and `entryNodeId` where the board has one; and a declaration is `project/variables.json`'s, or, of `list_functions`, `project/settings.json`'s. Each is read-only, as are the arrays of `list_boards` and `list_functions`, and so is each Dictionary and Array within it, but those under a key that the format does not define, which the runtime ignores (§7.9); its numbers are typed by their declarations (§5.8.9), and `duplicate(true)` gives a copy that a game may change. The fields say what the snapshot is, for a game to read; the project reads none of them back, so that a game that sets one changes only what it reads of it. A `key_or_id` spelled as a variable's ID, `var_` and 26 characters of an ID's alphabet, the first of them 0 to 7 (§5.2), is read as an ID.

#### 8.4.2 `StorycreepRuntime` (Node)

```gdscript
# Lifecycle
func load_project(path: String = "res://storycreep/") -> Error
func start(board: String = "", node: String = "") -> void   # defaults to project entry
func reset() -> void

# Flow
func current_node() -> StorycreepNode
func get_choices() -> Array[StorycreepChoice]
func get_choices_debug() -> Array[StorycreepChoice]        # includes hidden, with reasons
func choose(choice_id: String) -> void
func can_advance() -> bool
func advance() -> void                                      # single unconditional outgoing connection
func goto(board: String, node: String) -> void              # explicit jump, bypasses conditions
func is_finished() -> bool
func is_halted() -> bool                                    # strict mode halted the flow (§5.8.5)

# State
func get_variable(key_or_id: String, board: String = "") -> Variant
func set_variable(key_or_id: String, value: Variant, board: String = "") -> void
func get_attribute(component: String, attribute: String) -> Variant
func set_attribute(component: String, attribute: String, value: Variant) -> void
func visits(node_id: String) -> int
func save_state() -> Dictionary
func load_state(state: Dictionary) -> StorycreepStateResult
func snapshot_info() -> Dictionary                          # id, version, channel, schema_version, is_draft

# Configuration
var strict_mode: bool = OS.is_debug_build()
var allow_cross_project: bool = false                       # load_state() of a state of another project (§8.5)
func register_function(name: String, callable: Callable) -> void   # host functions, below
```

**Addressing variables.** Variable keys are unique only within a scope (FR-VAR-01): a global and a board-scoped variable, or variables on two boards, may share a key. Every variable lookup therefore names its scope:

- A `var_…` ID identifies exactly one variable. `board` must then be empty. IDs never change, so code that addresses variables by ID survives every rename made in the web app.
- A key with an empty `board` means the **global** variable with that key. It never falls back to a board-scoped one.
- A key with `board` set (a board ID or slug) means the variable with that key scoped to that board.
- A lookup that matches nothing emits `runtime_error(unknown_variable)` and returns `null` or writes nothing. In strict mode it halts (FR-GODOT-08). It never guesses.

Keys and slugs are human-facing and mutable (§5.2). Game code that addresses a variable by key breaks when an author renames it, and the failure is a loud `unknown_variable` error, not a silent change of meaning. Code that must be rename-proof stores IDs, which `variable_id()` and `get_variable_def()` provide. The same advice applies to `get_attribute` and `set_attribute`: pass IDs where code must survive renames.

**Attributes and values.** `get_attribute` and `set_attribute` name a component by its ID (`cmp_…`) or key, and an attribute by its definition's ID (`atr_…`) or key; one that matches nothing is `runtime_error(unknown_attribute)`. `get_attribute` reads a static attribute's value too, as the snapshot holds it, and `set_attribute` of one is `runtime_error(attribute_not_runtime)`. `set_variable` and `set_attribute` take a value of the declared type (§5.8.9): an `int`, which a whole `float` within ±(2^53 − 1) is too, a `float` or an `int` for a `float`, a `bool`, a string of at most 4,096 code points without a NUL, or an enum's option; any other is `runtime_error(type_mismatch)`, and writes nothing. Each of these errors halts the flow in strict mode, as `unknown_variable` does.

**Host functions.** `register_function` gives a host function that the project declares (FR-EXPR-05) the game's callable, instead of the one that it had, or removes it, for an empty `Callable()`. A name that the project does not declare may be registered, and nothing calls it. What the game registered stays, whatever `load_project`, `reset`, and `load_state` do, and is no part of a saved state, so that a game registers its functions once, before or after `load_project`, and before `start`. An evaluated call calls the callable with the arguments, each a `bool`, an `int`, a `float`, or a `String`, as its parameter's type says, and reads the value that it returns as `set_variable` reads one of the function's type: an `int` may be a whole `float`, and a `float` an `int`. Nothing registered, or a callable whose object was freed, is `function_unregistered`; a value of any other type, `null` of a callable that returns nothing or that awaits among them, and a callable that does not take the arguments, is `function_result_invalid`. A statement's call drops the value unchecked, so that it is `function_result_invalid` only of a callable that does not take the arguments, by their number or their types, which is not called, and then the context has no `value`. The callable runs within the call that moves the flow, as a signal's handler does, so that a call that it makes of one that moves the flow runs once that call has ended.

#### 8.4.3 Signals

| Signal | Payload | Emitted when |
| --- | --- | --- |
| `node_entered(node: StorycreepNode)` | the node just entered | after visit count increment and before on-enter scripts |
| `node_ready(node: StorycreepNode)` | the node | when the flow comes to rest at the node, after on-enter scripts: it awaits a choice there, or ends there (§5.8.5); text and choices are final |
| `node_exited(node_id: String)` | previous node | after the node's on-exit, before traversing a connection or before `flow_ended` (§5.8.5) |
| `choices_changed(choices: Array)` | current choices | once at the end of a call whose choices differ from those before it |
| `variable_changed(variable_id: String, key: String, board_id: String, old_value, new_value)` | `board_id` is `""` for a global | on each write that changes a variable's value, of a script, of `set_variable`, or of the defaults that a board's entry (`reset_on_enter`) or `reset()` sets, but not of the values that `load_state` sets, which emits `state_loaded`, though of the board entry where it starts the flow instead of at a state's cursor (§8.5); handlers that must survive renames match on `variable_id` |
| `attribute_changed(component_id: String, attribute: String, old_value, new_value)` | `attribute` is the attribute definition's ID | on each write that changes a runtime attribute's value, as `variable_changed` |
| `narrative_signal(name: String, value: Variant)` | — | `signal()` executed in a script |
| `flow_ended(reason: String)` | `ending`, `dead_end`, `no_choices` | flow cannot continue; emitted after the terminal node's on-exit has run |
| `runtime_error(code: String, message: String, context: Dictionary)` | an expression's `board`, `node`, the ID of its entity, `at` (a node, a connection, or a branch's output), its `field` (`onEnter`, `onExit`, `onTraverse`, or `condition`), and its source, `expression`, and, of a host function's call, its `function`, and the `value` that it gave, where that is not of its type; a `jumper_broken`'s or a `flow_loop`'s jumper or branch as `at`; what a call named; a load's or a board's file's `path`, `file`, `pointer`, and `board` (§8.4.1) | any runtime error (§5.8.7) |
| `state_loaded(result: StorycreepStateResult)` | whether it loaded, and what it dropped, defaulted, and retyped, and the cursor's fallback (§8.5) | after `load_state`, its last signal |

#### 8.4.4 `StorycreepNode` / `StorycreepChoice` (RefCounted)

```gdscript
# StorycreepNode
var id: String
var board_id: String
var title: String
var kind: String                  # "dialogue" | "narration", or "" for a branch that the flow ended at
var speaker: Dictionary           # { id, key, name, image_path } or {}; image_path "" without the image's file
var is_ending: bool
var tags: PackedStringArray
func text() -> String             # plain text with values resolved
func bbcode() -> String           # BBCode for RichTextLabel, marks + resolved values
func segments() -> Array          # raw segments for custom rendering

# StorycreepChoice
var id: String
var target_node_id: String        # the connection's target, a jumper's own where it leads to one
var order: int
var available: bool               # false only in get_choices_debug()
var hidden_reason: String         # human-readable failing condition, in every build
func text() -> String
func bbcode() -> String
```

### 8.5 Save and load of narrative state

`save_state()` returns a plain `Dictionary` (JSON-serialisable; the game decides how to persist it):

```json
{
  "stateVersion": 1,
  "projectId": "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP",
  "snapshotId": "snp_01HQ9A7TBE5N2WQX8K4YJ3MDCR",
  "snapshotVersion": "1.4.0",
  "schemaVersion": 1,
  "cursor": { "boardId": "bd_01HQ8ZAX6P3R9T1K7MWVND2CQJ", "nodeId": "nd_01HQ8ZB1T4V7K2MC9XRPW5NDYF", "phase": "awaiting_choice" },
  "variables": { "var_01HQ8Z5BRT9C4F2M7XKDPV6NHA": true, "var_01HQ8Z5C2K8W1D5J9NTQZR4YBE": 2 },
  "attributes": { "cmp_01HQ8Z7KD3M9P2W5XRTVNQ4BCF": { "atr_01HQ8Z8M4K7R2W9XTVNPQ5DCBF": 3 } },
  "visits": { "nd_01HQ8Z41M9D2PK7VW3RB6XGHTY": 1, "nd_01HQ8ZB1T4V7K2MC9XRPW5NDYF": 2 }
}
```

Loading rules (FR-GODOT-07), all reported in `StorycreepStateResult`:

| Situation | Behaviour |
| --- | --- |
| Entity ID no longer exists | value dropped, listed in `dropped`, as is the value of an attribute that is no longer `runtime`, and the visit count of a node that no longer exists, or of a jumper, which the flow never enters |
| New variable/attribute since save | default applied, listed in `defaulted` |
| Type changed | a value that the new declaration reads, as an `int` for a `float`, is converted and kept, and not reported, since a state does not record a value's type; otherwise dropped and defaulted, listed in `retyped`, as is an enum's value that is no longer one of its options |
| Number whose JSON form differs from its declared type (e.g. `2.0` for an `int` after the game round-tripped the state through Godot's JSON) | normalised by declared type per §5.8.9; an integral float for an `int` is **not** a type change and is not reported |
| Cursor where the flow can no longer rest: its node missing, of another board, a jumper, or awaiting a choice at a branch, an ending, or an element that no connection leaves | once the values and the visit counts are set, the flow starts, as `start()` starts it there, a board entry, at the entry node of the cursor's board if the snapshot has the board and the board has an entry node, otherwise at the project's entry, otherwise at no node, and where that start moves the flow nowhere, as at an entry that is a jumper without a target, which it reports as `start()` does, the flow has not started; `cursor_fallback` says which (`board`, `project`, or `none`), and `state_loaded` follows |
| `stateVersion` newer than the runtime | load refused with `runtime_error(state_version_unsupported)`; nothing is applied |
| `projectId` mismatch | load refused unless the runtime's `allow_cross_project` is set, which loads it by these rules, by its entities' IDs: of a state of the project that a project was duplicated from, whose entities have new IDs in the copy (FR-PROJ-01), the copy keeps no value and no visit count |

The cursor's `phase` is `awaiting_choice` when its node's choices are built and the game chooses one, or advances by its one unconditional connection, and `ended` when the flow ended at its node, after the node's on-exit ran (§5.8.5), so that a loaded state neither rebuilds the choices of a node that the flow left by ending there nor runs its on-exit again; a state saved before `start()` has no `cursor`. A game may read a state back with every number a float, as Godot's `JSON.parse_string` does, so a state's integers, `stateVersion`, `schemaVersion`, and the visit counts, are read as integers when they are integral, as its values are typed by their declarations (§5.8.9). The state's JSON Schema is `/schema/save-state/v1/save-state.schema.json`, which `/schema/save-state/README.md` describes, and the example above is one of its examples.

`dropped`, `defaulted`, and `retyped` name a value by its variable's ID, or by its component's ID and its attribute definition's, joined by a slash (`cmp_…/atr_…`), and a visit count by its node's ID, each list sorted by its code points. A state saved against the loaded snapshot itself is read by the same rules, and loses nothing; one that is no save state, as one whose visit count is not a whole number from 1 to 2^53 − 1 or whose cursor is in neither phase, is refused, and nothing is applied. The Godot runtime checks a state's structure by hand rather than against its JSON Schema, which the Go reference runtime's decoder and play mode's engine read it by: it drops a key of `variables`, `attributes`, or `visits` that is no ID of the snapshot's, as of an entity that the snapshot does not have, and reads a `snapshotId` or `snapshotVersion` that is no string as of another snapshot. A cursor that awaits a choice at an element where the flow can rest loads there though none of its connections' conditions holds of the values loaded, with no choices, as §5.8.5 has `load_state()` build them without ending the flow. To find the nodes of the visit counts of a state saved against another snapshot than the loaded release, the Godot runtime reads the board files that it has not read, in the order of the `boards` index, until it has found them all, without keeping the boards that it reads so (FR-GODOT-05); a count of a node that only a board whose file does not load may hold is kept, and a cursor on such a board is refused. The Godot runtime takes the nodes of the visit counts of a state of the loaded release, as its `save_state()` writes them, to be the release's, without looking for them, so that it keeps a count of such a state edited to name a node that the release does not have, or a jumper, which the other runtimes drop.

Visit counts are keyed by node ID so renaming and moving nodes does not reset them. State never contains text, only IDs and values, so it stays small (a 5,000-node project with 500 tracked variables is well under 100 KB).

### 8.6 Conformance suite

`/schema/conformance/` contains, as plain data, a set of scenarios: a tiny project fixture, a sequence of inputs (choices, variable pokes), and the expected observations (node sequence, text, choice IDs, emitted signals, final variable state). The suite is executed by:

- the Go server (used by play-mode parity tests and as the reference implementation),
- the TypeScript play-mode engine,
- the GDScript runtime under each supported Godot version.

Any divergence fails CI. The suite is published so third-party runtimes (Unity, web, Ren'Py) can claim conformance.

Each suite is a published snapshot, as a game's `res://storycreep/` holds it, which a runtime loads as it loads any, and its scenarios. A scenario is a new runtime of the snapshot, in strict mode or not, and its steps, each a call (`start`, `goto`, `reset`, `choose`, `advance`, `set_variable`, `set_attribute`, `register_function`, or `load_state`), the events that it emits, in order (§5.8.5), what a game sees after it, and, where the step has one, the state that `save_state()` returns after it, its values compared as their declarations type them. `/schema/conformance/README.md` describes the format; the Go reference runtime that runs it is `server/internal/flow`. A `load_state` step observes too what the load could not keep of its state (§8.5), and a scenario may set `allowCrossProject`, the runtime's `allow_cross_project`; the scenarios of a state saved against another snapshot of the project, whose entities have changed since, are the suite `saves`. A `register_function` step registers a function that gives the step's value, or none, and a step whose call calls registered functions observes the calls, each function's name and its arguments, in order; the scenarios of host functions (FR-EXPR-05) are the suite `functions`.

### 8.7 Packaging notes

- The export preset must include `res://storycreep/*.json`; the addon warns when it does not (FR-GODOT-04). Documentation shows the exact filter string.
- The editor plugin's code and the headless pull's (FR-GODOT-11) are excluded from exported builds; only `runtime/` is needed at run time. A game's export preset excludes them with the filter that the addon's documentation gives, since Godot's exporter compiles a game's scripts in an export plugin of its own, which runs before an addon's could leave them out; CI exports the addon's own project with that filter, and checks that the game carries the runtime alone (plan note N101).
- The runtime performs no file writes and no network access. Pulling is done in the editor, or in a build before it exports the game (FR-GODOT-11), and never in a game.
- A release zip holds the addon alone: every file of `addons/storycreep/` but its hidden ones, as its build writes them; none of the synthetic schema version's test data (FR-DATA-03), by its text or by a reference to it, as its registration hook; and a registry of the versions of the published format that it reads of real versions alone, whose newest, `supported_schema.max`, is the newest real version. A packaging check, in CI and in the release, refuses a zip that holds any of that test data, another registry, or an entry outside `addons/storycreep/` (plan note N114).

---

## 9. Non-functional requirements

### 9.1 Performance

**Reference devices.** *Tablet:* mid-range Android, Snapdragon 695-class, 4 GB RAM, 1920×1200, Chrome stable (e.g. Galaxy Tab A9+). *Desktop:* 4-core laptop from 2019 or later, Chrome/Firefox/Safari stable. **Reference fixtures:** `small` (200 nodes, 3 boards, 30 variables), `medium` (2,000 nodes, 20 boards, 300 variables), `large` (10,000 nodes, 100 boards, 1,000 variables), `dense` (2,000 nodes on a single board, 300 variables). The seeded generator of NFR-Q-06 builds each through the command pipeline, with components, branches, jumpers, conditions, scripts, and texts that show values, in fixed proportions.

**Documented supported scale.** The product documentation states "tested up to **10,000 nodes and 100 boards per project, 2,000 nodes per board**". These are the `large` and `dense` fixtures, so the published number is exactly what CI exercises; the `dense` fixture must meet NFR-PERF-01 on the reference tablet, since a single crowded board is the hardest rendering case. Nothing in the data model, the API, or the file format enforces a cap; larger projects are expected to work with degraded canvas performance, and the wording must stay "tested up to", never "maximum". Raising the documented figure requires raising the fixtures first.

| ID | Metric | Target |
| --- | --- | --- |
| NFR-PERF-01 | Board canvas pan/zoom, `medium` fixture, tablet | ≥30 fps sustained, p95 frame time <33 ms |
| NFR-PERF-02 | Board canvas pan/zoom, `medium` fixture, desktop | ≥60 fps, p95 frame time <16 ms |
| NFR-PERF-03 | Time to interactive after opening a cached pinned project, tablet | <2 s |
| NFR-PERF-04 | Initial load of `medium` project over LAN, tablet | <3 s to first rendered board |
| NFR-PERF-05 | Initial load of `large` project, desktop | <6 s, with boards loaded on demand |
| NFR-PERF-06 | Local edit → visible result (optimistic) | <50 ms |
| NFR-PERF-07 | Command round trip, server-side p95 | <150 ms |
| NFR-PERF-08 | Change visible in another session p95 | <2 s |
| NFR-PERF-09 | Project search, `large`, server p95 | <300 ms |
| NFR-PERF-10 | Validation of `large` project | <3 s server-side |
| NFR-PERF-11 | Dependency view render, 60 boards, tablet | <1 s |
| NFR-PERF-12 | Snapshot build, `large` | <20 s |
| NFR-PERF-13 | Diff of two `large` snapshots | <2 s |
| NFR-PERF-14 | Godot manifest load, mid-range Android device | <100 ms; board load <50 ms per board |
| NFR-PERF-15 | Godot runtime step (advance/choose) | <2 ms, no allocation of parsed expressions |
| NFR-PERF-16 | Marketing page LCP, mobile 4G | <2.0 s |
| NFR-PERF-17 | Server memory per 1,000 idle WebSocket connections | <250 MB |
| NFR-PERF-18 | Editor memory, `medium` fixture, tablet | <400 MB, no growth >10% after 5 min of panning |

Performance targets are enforced by a benchmark suite run in CI for server metrics, and by a manual-but-scripted checklist on the reference devices per minor release for device metrics, whose results a patch release goes by, unless it changes what they measure (plan note N127). NFR-PERF-14 and NFR-PERF-15 are measured on a mid-range Android phone of the reference tablet's class. CI measures a change's server metrics and its base's on one runner, in turn, so that both are measured on the same hardware, whatever runner the job is given. A regression >20% of a time metric fails the build where a significance test finds it beyond the runner's noise (p < 0.05), and each benchmark checks its own target in the same run.

### 9.2 Touch and tablet UX

| ID | Requirement |
| --- | --- |
| NFR-TOUCH-01 | Every interactive target is ≥44×44 CSS px, with ≥8 px spacing between adjacent targets. |
| NFR-TOUCH-02 | No action is available only via hover, right-click, or double-click; long-press (400 ms, with haptic feedback where available) opens context menus. |
| NFR-TOUCH-03 | Pinch-to-zoom and two-finger pan work on the canvas; single-finger drag pans by default and the mode switch to selection is a visible toggle. |
| NFR-TOUCH-04 | Text editing works with the on-screen keyboard: the focused field is scrolled into the visible area and stays visible while typing. |
| NFR-TOUCH-05 | Drag operations have a 8 px activation threshold so taps are not misread as drags, and an undo affordance appears after any accidental bulk move. |
| NFR-TOUCH-06 | The app works in portrait and landscape; panels become sheets below 900 px width. |
| NFR-TOUCH-07 | No interaction requires more than two simultaneous touch points. |
| NFR-TOUCH-08 | Browser pull-to-refresh and overscroll are suppressed over the canvas. |

### 9.3 Accessibility

| ID | Requirement |
| --- | --- |
| NFR-A11Y-01 | Marketing site, docs, and tool chrome (menus, panels, dialogs, forms) conform to WCAG 2.2 AA. |
| NFR-A11Y-02 | The script/outline view (FR-TEXT-04) is the conforming alternative to the canvas: every narrative structure can be read and edited there with a keyboard and a screen reader. This is stated in the accessibility documentation. |
| NFR-A11Y-03 | The canvas exposes an accessibility tree of nodes and connections with roles and labels, and announces selection changes through an ARIA live region. |
| NFR-A11Y-04 | All functionality is reachable by keyboard; focus order is logical; focus is visible at ≥3:1 contrast; no keyboard traps. |
| NFR-A11Y-05 | Colour is never the sole carrier of meaning (node colours, validation severities, and diff categories all carry an icon or text label). |
| NFR-A11Y-06 | Contrast ≥4.5:1 for text and ≥3:1 for UI boundaries, in both light and dark themes. |
| NFR-A11Y-07 | `prefers-reduced-motion` disables canvas animations and transitions. |
| NFR-A11Y-08 | Automated axe checks run on every page and dialog in CI; one manual screen-reader pass (NVDA + VoiceOver) per minor release covers the core journeys. The checks are axe's rules of WCAG 2.2 AA, run by the end-to-end tests in their desktop and tablet profiles against the app as the server serves it (plan note N60). |

### 9.4 SEO (public presentation)

| ID | Requirement |
| --- | --- |
| NFR-SEO-01 | All public content is in the initial HTML response; no content requires JavaScript. |
| NFR-SEO-02 | Unique title/description, canonical URL, OG/Twitter metadata, and JSON-LD per page. |
| NFR-SEO-03 | `sitemap.xml`, `robots.txt`, and `hreflang` (from v1) generated at build time. |
| NFR-SEO-04 | Core Web Vitals in the "good" band on mobile: LCP <2.0 s, INP <200 ms, CLS <0.1. |
| NFR-SEO-05 | Tool routes are `noindex`, the login page among them, at `/app/login` (FR-PUB-02 AC4); with the public site off, `/`, which serves it, is `noindex` too (FR-PUB-04, plan note N115). |
| NFR-SEO-06 | Images are responsive, lazy-loaded below the fold, and served in modern formats with explicit dimensions. |

### 9.5 Security

**Threat model — hosted.** Adversaries: anonymous internet attackers; a malicious or compromised tenant trying to read another tenant's data; a stolen API token; a compromised collaborator account; an attacker uploading hostile content (SVG, HTML in rich text) to attack other users.

**Threat model — self-hosted.** Adversaries: anyone on the same network when the instance is exposed without TLS; a malicious project import archive; a hostile pulled snapshot (an instance the developer does not control); supply-chain attack on the container image or the addon zip. Note that in self-hosted deployments the operator and the workspace owner are usually the same person, so instance-admin threats matter less than data-integrity ones.

| ID | Requirement |
| --- | --- |
| NFR-SEC-01 | **Tenant isolation:** every tenant table has RLS with `FORCE ROW LEVEL SECURITY`; the application role is not the table owner. A test suite attempts cross-tenant reads and writes through the repository layer with a deliberately broken filter and asserts the database still denies them. |
| NFR-SEC-02 | **Authorisation:** every endpoint declares its required capability; a test enumerates routes and fails on any route without a declared capability. |
| NFR-SEC-03 | **Passwords:** argon2id (documented memory/time/parallelism), per-user salt, rehash on parameter change at next login. |
| NFR-SEC-04 | **Sessions:** opaque, hashed at rest, `HttpOnly`/`SameSite=Lax`, plus `Secure` with the `__Host-` prefix whenever the public base URL is HTTPS (always in hosted mode; see FR-AUTH-02). Rotated on privilege change, revocable instantly, CSRF-protected for non-GET. |
| NFR-SEC-05 | **Tokens:** shown once, stored as SHA-256, prefixed `scp_`, scoped by workspace/project and read/write, optional expiry, revocable; token use is rate-limited and audited; a token never exceeds its owner's current permissions. |
| NFR-SEC-06 | **Rate limiting:** per IP, per user, and per token, with separate buckets for auth, reads, writes, exports, WebSocket connects, and the requests made with a playtest link, which has one for its feedback too (FR-PLAY-07), one per mailbox for the invitations that the instance emails it (FR-TEN-02), and one per account for the mentions that it emails it (FR-COMMENT-02); enforced across processes via PostgreSQL counters; `RateLimit-*` and `Retry-After` headers. |
| NFR-SEC-07 | **Input validation:** strict JSON decoding, size limits on every field and on request bodies (default 5 MB; 50 MB for asset uploads). Import archives are not request bodies: they arrive as chunked uploads limited by `STORYCREEP_IMPORT_MAX_BYTES` (FR-DATA-01), depth limits on rich text and AST payloads. |
| NFR-SEC-08 | **Output safety:** rich text is stored as a constrained document model and rendered through the editor's own renderer — never as raw HTML. Any HTML rendering path sanitises with an allowlist. |
| NFR-SEC-09 | **CSP:** `default-src 'self'`, no `unsafe-inline` for scripts, nonce-based where inline is unavoidable, `frame-ancestors 'none'`, plus `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, and HSTS in hosted mode. The tool's entry page has a nonce of its own in each response, 130 random bits, which its policy adds to `script-src` and `style-src`, its scripts and stylesheet carry, and the app gives the styles that its libraries add to the page; the page is never stored (plan note N60). The public site's documentation search page, the site's one page with a script, adds `script-src 'self' 'wasm-unsafe-eval'`, which lets it compile its search's WebAssembly, and nothing that runs a string as a script (plan note N116). |
| NFR-SEC-10 | **Uploads:** content-type sniffing, size and quota limits, SVG sanitised or rejected, served from a path that cannot execute scripts in the app's origin context (sandbox CSP header; in hosted mode a separate asset domain). |
| NFR-SEC-11 | **SSRF:** the server makes no outbound requests on behalf of user input. No URL fetching, no webhooks in the MVP; when webhooks arrive they will use an allowlist and block private address ranges. |
| NFR-SEC-12 | **Expression sandbox:** §5.8.6 limits enforced at compile time; the evaluator has no access to the host environment in any implementation. |
| NFR-SEC-13 | **Import safety:** imported archives are validated against the schema before any row is written; zip extraction guards against path traversal and zip bombs (entry count, total size, compression ratio limits). |
| NFR-SEC-14 | **Secrets:** never logged, never returned by the API, redacted in the admin config view and in support bundles; a test greps logs produced by the test suite for known secret values. |
| NFR-SEC-15 | **Transport:** hosted mode requires HTTPS and sets HSTS. Self-hosted mode supports plain HTTP so that `docker compose up` works without certificates (G5), but it warns loudly on non-loopback addresses. The warning says that credentials travel unencrypted and that the PWA, offline pinning, and offline editing need HTTPS. The docs cover reverse-proxy TLS termination, including the Caddy compose variant with a public domain or a local CA. The web app shows the warning at the top of every page that is served over plain HTTP from a host other than a loopback address, which browsers take for a secure context: `localhost` and its subdomains, `127.0.0.0/8`, and `[::1]` (plan note N61). |
| NFR-SEC-16 | **Dependencies:** `govulncheck`, `pnpm audit`, `osv-scanner`, and container scanning in CI; a documented policy for patching high-severity issues within 7 days. |
| NFR-SEC-17 | **Disclosure:** `SECURITY.md` with a contact address and a 90-day disclosure policy; security releases are announced in the changelog (`/changelog`, FR-PUB-01) and, from v1, in the release feed (FR-PUB-09). |
| NFR-SEC-18 | **Addon:** the Godot addon validates TLS certificates, refuses plain HTTP to non-private addresses without an explicit opt-in flag, the developer's own for each instance, in their editor settings (§8.3), follows no redirect, and never writes tokens into the project. Downloaded archives are untrusted: every path is checked against the strict allowlist in §7.5 before anything is kept, so no pull can write outside `res://storycreep/` or into a path Godot executes. File writes are confined to `res://storycreep/` and `user://storycreep/`. |

### 9.6 Privacy and data inventory

Personal data processed, and how each item appears in the personal-data export (FR-GDPR-01):

| Data | Fields | In export |
| --- | --- | --- |
| Account | email, display name, locale, keyboard shortcuts (FR-EDIT-10), whether mentions are emailed (FR-COMMENT-02), status, email verified at, whether the account is an instance admin, created at | value |
| Credentials | password hash; 2FA secret and recovery-code hashes (v1) | metadata only: "password set", last changed at, "2FA enabled", enabled at, recovery codes remaining. Never the hash or the secret. |
| Email links | kind (verification or password reset), address verified, locale of the email, created, sent, expiry, used at | metadata only: kind, created, sent, expiry, used at. Never the token's hash. |
| Sessions | IP, user agent, created, last seen, expiry | value; the session identifier hash is never exported |
| API tokens | name, workspace, project, scopes, created, last used, expiry, revoked | value; the token hash is never exported |
| Memberships and grants | workspace, role, project grants, joined at | value |
| Audit entries about the user | action, subject, result, IP, user agent, timestamp | Entries where the user is the **actor**: the value, including IP and user agent. Entries where the user is only the **subject** (someone else acted on them): action, result, and timestamp only. The actor appears as a role label ("a workspace admin", "an instance administrator"), never with the actor's ID, IP, or user agent, because those are the other person's personal data. |
| Comments | body, target, timestamps | value |
| Notifications | the comment that mentioned the user, its workspace and project, kind, created, read at (FR-COMMENT-02) | value; never who mentioned the user, which is the other person's personal data |
| Authored content attribution | created/updated-by references on content rows | references (entity type, ID, timestamp), not the content itself, which belongs to the workspace |
| Invites addressed to the user's email | workspace, role, status, timestamps | value |
| Imported identities | the user's display name as an archive that named them gave it, in the imported identities of a workspace that it was imported into (FR-DATA-01) | workspace ID, display name, created; telling the user that a workspace imported an archive that names them |
| Billing (hosted) | held by the payment provider | pointer to the provider's own export |

The export leaves out what names the user without being theirs: the operation log, the history of the changes of each project's content, which belongs to its workspace and whose commands hold its content, and of which the authored content attribution holds what the user created and last changed; other people's rows that name the user only as who did something for them, as the memberships of the members whom the user invited, the invitations that the user made, and the notifications of the members whom the user mentioned, of which the audit entries of what the user did record the invitations, and the user's comments the mentions; the playtest links that the user made (FR-PLAY-07), which belong to their workspaces, of which the audit entries of what the user did record the making, and the revocation by the user, while an entry of one's revocation by someone else is about the link, though its metadata names who made it; and the requests for exports and imports, which are kept for 7 days, and which the audit log records, an export's as it is asked for, and an import's once the import has created its project. A test fails on a foreign key to an account that the export neither holds nor leaves out with a reason, and on a column of the account that it does neither with (plan note N94).

The name that a playtest's tester gives with their feedback (FR-PLAY-07) is personal data of someone without an account, so it is in nobody's personal-data export. The feedback's comment holds it (`tester_name`, §5.3), with what they wrote, for everyone who may read the project's comments, and so do a full authoring export of the project and an export of its workspace (FR-DATA-01, FR-DATA-02). It goes with the comment, which those who may create and revoke the project's playtest links delete (§5.6), and which the project's trash purges once its time there has passed, or with the project or its workspace. The instance keeps nothing else that tells who a tester is: its rate limits count their IP address by a keyed hash (NFR-SEC-06).

Audit metadata identifies users only by ID, never by email or display name. A failed login for an unknown address records a keyed hash of the attempted address, not the address itself: HMAC-SHA256 of the address in lower case, as addresses compare, with a random key that migrating generates once for the database and keeps in `instance_key`. Nothing needs configuring for it (FR-ADMIN-07 AC1), and the hashes of one address match across entries and survive a backup and its restore. Whoever has the log without the key, such as an export of it, cannot tell which address a hash is of. A copy of the whole database holds the key too, so it lets a guessed address be confirmed, as it lets the accounts' own addresses be read.

No analytics or telemetry is collected from any instance (ADR-026); the hosted marketing site may use cookieless, self-hosted aggregate statistics, disclosed in the privacy policy.

Retention defaults: sessions until expiry (max 90 days), email links until expiry (24 hours for verification, 1 hour for a password reset), audit log 365 days (the instance's `STORYCREEP_AUDIT_RETENTION_DAYS`), operation log 180 days then compacted, trash 30 days, idempotency records 24 hours (each a setting of the workspace's, FR-GDPR-03), deleted accounts and workspaces 30 days then hard-deleted, backups 30 days.

### 9.7 Backups and disaster recovery

| ID | Requirement |
| --- | --- |
| NFR-BAK-01 | Self-hosted: `storycreep backup` produces a consistent archive of database and assets while running; the restore path is documented and tested in CI. |
| NFR-BAK-02 | Hosted: nightly full backups plus continuous WAL archiving (PITR), 30-day retention, encrypted at rest, stored in the EU, in a different failure domain from the primary. |
| NFR-BAK-03 | Hosted targets: RPO ≤15 minutes, RTO ≤4 hours. |
| NFR-BAK-04 | A restore drill is performed and documented at least quarterly for the hosted service, and the result recorded. |
| NFR-BAK-05 | Object storage uses versioning (hosted) so an accidental delete is recoverable. |

### 9.8 Observability

| ID | Requirement |
| --- | --- |
| NFR-OBS-01 | Structured JSON logs (`log/slog`) with request ID, workspace ID, user ID, route, status, and duration; no secrets and no narrative content in logs. |
| NFR-OBS-02 | Prometheus metrics: HTTP rate/latency/errors by route, command throughput and conflict rate, WebSocket connections and broadcast lag, job queue depth/duration/failures, snapshot build duration, database pool saturation, offline-replay conflict counts. Broadcast lag is the time from the start of a batch's transaction, the operation's `created_at`, to the write of its operation to each socket that subscribed to its project before it committed, of the operations that the socket is sent once subscribed, not those that it catches up on as it subscribes. Pool saturation is each pool's connections in use, idle, and being opened, its most, and its acquires, those that waited for a connection, how long they waited in all, and those that gave up, of the requests' pool, the job workers' own, and the maintenance login's, each once it is open. The offline-replay counts are the results of the batches that their client marked with `offline_replay` (FR-API-03, FR-OFF-04), `revision_conflict` among them. A snapshot build's duration is labelled by its outcome: ready, its failure's code, or an attempt that failed, to be tried again (plan note N122). |
| NFR-OBS-03 | OpenTelemetry tracing, disabled by default, enabled by configuration with an OTLP endpoint. `STORYCREEP_OTLP_TRACES_URL`, an OTLP/HTTP endpoint used as written, turns it on; unset, the server records no span and sends nothing. It traces each request but the probes' and the real-time socket's, each batch of commands, each attempt at a job, and the database queries of each as their children, never a query of its own; a request from a proxy of `STORYCREEP_TRUSTED_PROXIES` continues the trace of its `traceparent` header, which the server ignores from any other client. A span holds what the logs may (NFR-OBS-01): no narrative content, no email address, no secret, and no query's arguments. The OpenTelemetry SDK's own `OTEL_` variables tune the exporter and the sampler, but none turns tracing on, and the URL names the endpoint whatever they say (plan note N122). |
| NFR-OBS-04 | Error reporting integration (e.g. Sentry) is opt-in and off by default; self-hosted instances send nothing unless the admin configures it. `STORYCREEP_ERROR_REPORTING_DSN`, the DSN of a project of Sentry or of a service that takes its protocol, turns it on: each record that the server logs at the error level is sent as an event, with the record's message, which groups the events, its fields, the IDs of its request, workspace, user, and trace as tags, and the server's version as its release, and so holds no more than the log does (NFR-OBS-01). The events are sent in the background; those that wait are sent as the server stops (plan note N122). |
| NFR-OBS-05 | `storycreep doctor` and `storycreep support-bundle` produce redacted diagnostics for bug reports: the bundle holds doctor's report, the configuration with its secrets redacted and the values of the first-run setup's keys and of the senders' addresses left out, the build, the database's and the job queue's statistics, and the instance's counts, and no content, no user's name or email address, and no secret (plan note N120). |
| NFR-OBS-06 | Client-side: a local error console in the tool with copyable details; no automatic error transmission. It lists the tab's uncaught errors, unhandled rejections, errors of rendering, and failed requests of the API, newest first, kept in memory alone, the last 100, an error that happens again in a row counted once; its details, which the user copies as text, one error's or all, name the time, the page, the browser, the locale, the server's version, and a failed request's URL, status, error code, and request ID. The header's button opens it, with the number of errors, and so does the page of an error that kept a page from being shown (plan note N60). |

### 9.9 Compatibility

- **Browsers:** last two major versions of Chrome, Edge, Firefox, and Safari (desktop), Chrome and Samsung Internet on Android 11+, Safari on iPadOS 16+ (best effort; the Android tablet is the committed target).
- **Server:** Linux amd64/arm64 container; PostgreSQL 15, 16, and 17, tested against all three.
- **Development:** Windows on ARM64 and macOS (Apple Silicon and Intel) are first-class. The toolchain is Go, Node with pnpm, Docker, and Godot — all available natively on both. No tool in the required workflow may be x86-only or require WSL; CI runs the test suite on `windows-11-arm`, `macos-latest`, and `ubuntu-latest` runners to keep this honest. The database tests (NFR-Q-01) need Linux containers, which the Windows and macOS runners cannot run, so CI runs them on `ubuntu-latest` and the other two runners skip them.
- **Godot:** every 4.x minor from 4.3 to the newest stable release (FR-GODOT-10), on Windows (x64/ARM64), macOS, and Linux.

### 9.10 Quality bar

| ID | Requirement |
| --- | --- |
| NFR-Q-01 | Server unit and integration tests run against real PostgreSQL (testcontainers); no mocked database in integration tests. |
| NFR-Q-02 | Every FR acceptance criterion maps to at least one automated test; a traceability report (requirement ID → test names) is generated in CI and published with each release. |
| NFR-Q-03 | End-to-end tests (Playwright) cover journeys J1–J7, including a touch-emulated tablet profile and an offline profile. |
| NFR-Q-04 | The conformance suite (§8.6) passes for all three evaluator implementations on every commit. |
| NFR-Q-05 | Property-based tests cover: command apply/undo round-trips, dependency index correctness, deterministic serialisation, and expression evaluation against a reference implementation. |
| NFR-Q-06 | A seeded fixture generator produces `small`/`medium`/`large`/`dense` projects deterministically for benchmarks and manual testing: it builds each through the command pipeline, and the same seed gives the same batches of commands, byte for byte, on every platform. |
| NFR-Q-07 | CI runs on Linux, Windows ARM64, and macOS; the Godot matrix runs headless on Linux. |

---

## 10. Architecture overview

### 10.1 Components

```mermaid
flowchart TB
    subgraph Clients
        A[Anonymous visitor<br/>static HTML]
        B[Tool PWA<br/>React + PixiJS]
        C[Godot editor addon<br/>GDScript]
        D[CI / scripts<br/>REST]
    end
    subgraph AppServer["Storycreep server (single Go binary, stateless, N replicas)"]
        E[HTTP router<br/>REST + OpenAPI]
        F[WebSocket hub]
        G["Command pipeline<br/>validate → authorise → apply → log → notify"]
        H[Query services<br/>search, dependencies, validation, diff]
        I[Snapshot builder]
        J[Job workers - River]
        K[Entitlements + metering]
        L[Blob store adapter]
        M[Embedded static assets<br/>site + app bundles]
    end
    N[(PostgreSQL<br/>content, op log, jobs, sessions, LISTEN/NOTIFY)]
    O[(Blob storage<br/>local disk or S3-compatible)]

    A --> M
    B --> E
    B <--> F
    C --> E
    D --> E
    E --> G
    E --> H
    G --> N
    H --> N
    F <--> N
    I --> N
    I --> O
    J --> N
    J --> O
    L --> O
    K --> N
```

There is exactly one deployable service. Workers run in-process by default and can be split out with a flag. PostgreSQL is the only required dependency; blob storage defaults to a local directory.

### 10.2 Request lifecycle for a mutation

1. Transport authenticates (session cookie or `Authorization: Bearer scp_…`) and resolves the actor and workspace through the context-bootstrap functions (§5.4). It then opens a transaction that sets `app.user_id` and `app.workspace_id` for RLS.
2. The command batch is decoded strictly and validated against the command's payload schema.
3. Authorisation: effective role (§5.5) × required capability × token scopes.
4. Idempotency, once the project's lock is held: if the batch was sent before, its stored response, applied or rejected, is returned, or, if every `command_id` in the batch was already applied but the record is pruned or the commands are grouped otherwise, an `already_applied` response built from `applied_command`, and processing stops. A batch mixing applied and unapplied `command_id`s is rejected with `idempotency_mismatch` (FR-API-03).
5. Entitlements: limit checks for commands that create entities.
6. Apply: entity rows are updated with `expected_rev` checks; the dependency index, usage deltas (§5.7), search vectors, and audit entries are written in the same transaction; an `operation` row is appended with the next project `seq`; follow-up jobs are enqueued transactionally.
7. Commit, then `pg_notify` on the instance's one channel, `storycreep_operations`, with the project's ID and the `seq` (FR-RT-02).
8. Each app server's hub receives the notification, fetches operations after each subscriber's last-seen `seq`, and pushes them to that project's sockets.

### 10.3 One codebase, two deployment modes

A single `capabilities` struct is resolved once at startup from configuration, and every mode-dependent behaviour reads from it:

| Capability | Self-hosted default | Hosted |
| --- | --- | --- |
| `PublicSite` | off | on |
| `Signup` | the policy chosen at first-run setup (FR-ADMIN-02), `closed` until then; configurable | open |
| `EnforceEntitlements` | off (unlimited plan) | on |
| `Billing` | off | on |
| `EmailRequired` | off | on |
| `BlobDriver` | the driver chosen at first-run setup (FR-ADMIN-02): an S3-compatible bucket, or local disk if it chose none; configurable | S3-compatible |
| `MetricsEndpoint` | on, unauthenticated on the admin port | protected |
| `InstanceAdminUI` | on | operator-only |
| `InstanceAdminAccess` | off, configurable | off, cannot be turned on |
| `SSO` | off (later: configurable) | plan feature |

There is no build tag, no fork, and no second image. `STORYCREEP_MODE` is read in exactly one package (FR-ADMIN-01 AC3). Hosted-only code (billing, plan management) lives in its own package behind an interface with a no-op implementation that is selected in self-hosted mode; the package is present in the open-source repository (ADR-011 — AGPL, not open-core).

### 10.4 Command pipeline

- Commands are declared in one registry: name, payload type, required capability, limit keys, inverse function, and the entity kinds it touches.
- Adding a feature that mutates content means adding a command — there is no other write path. A lint test asserts that no HTTP handler calls a repository write method directly.
- The inverse function is what makes undo, rollback, and (later) operational transforms possible. Commands without a meaningful inverse are explicitly marked non-undoable.
- The same command types are used by: the web client (online and offline), the API, the importer, and the future push-from-Godot path. One validation and authorisation surface for all of them.

### 10.5 API style

- **REST** for reads and resource shapes: `/api/v1/workspaces/{ws}/projects`, `/api/v1/projects/{id}/boards/{boardId}`, etc. Cursor pagination, `ETag`/`If-None-Match` on large read endpoints.
- **Command endpoint** for writes: `POST /api/v1/projects/{id}/commands` with a batch. Resource-shaped convenience endpoints (e.g. `POST /projects/{id}/nodes`) exist for API ergonomics and internally dispatch the same commands.
- **WebSocket** at `/api/v1/ws` for operation push, presence (later), and server notices. It is strictly an accelerator: every state it carries is also reachable through REST.
- **Error envelope:** `{"error": {"code": "revision_conflict", "message": "…", "details": {...}, "request_id": "…"}}`, with a documented, stable code list.
- **Versioning:** `/api/v1` is stable; breaking changes require `/api/v2`, but for the removal of a deprecated part whose support is over (FR-API-05). Additive changes are allowed within a version, and clients must ignore unknown fields.

### 10.6 Frontend architecture

Two bundles, one design system:

- **`/web/site` (Astro):** static output, MDX content collections for docs and changelog, Pagefind for client-side docs search, zero client JS but on the docs' search page. Built into `dist/` and embedded in the Go binary.
- **`/web/app` (Vite + React):** the tool. Routing with TanStack Router (file-based, typed, code-split per route). Server state with TanStack Query; the project document lives in a Zustand store fed by the command pipeline and the WebSocket. The canvas is PixiJS v8 with a React overlay layer for the active text editor, context menus, and panels. Rich text uses TipTap (ProseMirror) with a constrained schema. Styling is Tailwind v4 with tokens shared with the site; interactive primitives come from Radix UI; components are local, not a third-party kit. The tokens are a Tailwind theme in `/web/shared/src/tokens`, which replaces Tailwind's palette with colours named for their use, each a light and a dark value that follow the system's mode. The build is written to `server/internal/webassets/dist/app`, which a binary built with the `webdist` tag embeds, as the container image's is; a binary built without it, as by `go test`, serves a page that says so. The server serves the entry page at `/app/`, at every path under it that is neither a file of the build nor named like one, whose last segment has no extension, so that the router shows it, and at `/` while the public site is off; the files under `assets/`, whose names hold a hash of their content, are cached for a year (plan note N60).
- **Offline:** `vite-plugin-pwa`/Workbox for the shell; IndexedDB (via `idb`) holds pinned project entities, the command queue, and the conflict review queue. The store applies commands locally first (optimistic) and reconciles with server operations by `seq`.
- **i18n:** i18next with ICU message format, catalogs in `/web/shared/i18n`, used by both bundles.
- **Testing:** Vitest + Testing Library for units, Playwright for end-to-end (desktop, tablet-touch, and offline profiles), plus a canvas benchmark harness. The end-to-end tests run against the server built with the app's bundle, in Chromium: Playwright's own build, or Windows's Edge on Windows on ARM64, for which Playwright has none (§9.9). The tablet profile is a touch screen of the size of a mid-range Android tablet, on which the tests tap, never click (plan note N60).

### 10.7 Repository layout

```
/server          Go module — cmd/storycreep, internal/{config,http,auth,commands,domain,store,expr,
                 snapshot,diff,validate,jobs,realtime,blob,entitlements,audit,search,importer,maintenance}
/web/app         Vite + React tool (PWA)
/web/site        Astro public presentation + docs
/web/shared      design tokens, i18n catalogs, generated API client and types
/godot/addons/storycreep   editor plugin + runtime (GDScript)
/godot/example             example game wiring the runtime to a dialogue UI
/schema          JSON Schemas, fixtures per schema version, expression corpus, conformance suite
/deploy          Dockerfile, docker-compose.yml, development compose, example configs
/docs            PRD, ADRs, release notes, contributor and operations documentation
```

Everything that must agree between languages lives in `/schema` and is generated or verified in CI: JSON Schemas from the Go types, TypeScript types from the JSON Schemas, and the expression/conformance corpora consumed by all three evaluator implementations.

### 10.8 Deployment

**Self-hosted (primary).** The published `docker-compose.yml` defines two services. The first is `db`: the official PostgreSQL 17 image, a named volume for `/var/lib/postgresql/data`, a password supplied through an environment variable or a file, and a `pg_isready` healthcheck. The second is `app`: the Storycreep image, depending on `db` being healthy, publishing one HTTP port, with a named volume mounted at the asset directory, and environment variables for the three database URLs (the application's login, the maintenance jobs' login, and the superuser that applies migrations, §5.4), the public base URL, the secret key, the mode, and optional SMTP and object-storage settings. The app container runs as a non-root user, runs migrations at startup under an advisory lock, serves the API, the WebSocket endpoint, the embedded tool bundle, and (if enabled) the marketing site, and runs the job workers in-process. Upgrading means pulling a new image tag and restarting the app service; migrations apply automatically, and the documentation puts a backup step before that. TLS is expected to be terminated by the operator's reverse proxy; a documented variant adds Caddy as a third service for automatic certificates. A development compose file additionally exposes the database port and mounts source for hot reload.

**Hosted.** The same image, run as several stateless replicas behind a load balancer in an EU region, with a managed PostgreSQL instance (PITR enabled), S3-compatible object storage with versioning, a separate replica set dedicated to job workers (`--no-inline-workers`), and the metrics endpoint scraped privately. Sessions, locks, rate-limit counters, and jobs all live in PostgreSQL, so replicas are interchangeable and can be scaled or replaced without draining state. WebSocket fanout works across replicas through `LISTEN/NOTIFY`, so no sticky sessions are required (a reconnect to a different replica resumes from the client's last `seq`).

### 10.9 Proposed stack and rationale

| Layer | Choice | Rationale |
| --- | --- | --- |
| Language (server) | Go 1.23+ | Required by the brief; single static binary makes self-hosting trivial, good concurrency story for WebSocket fanout, embeds frontend assets. |
| HTTP | `chi` + `huma` v2 | `chi` for idiomatic middleware; `huma` generates the OpenAPI 3.1 document from typed handlers, which keeps FR-API-02 honest without hand-maintained specs. |
| Database access | `pgx/v5` + `sqlc` | Native PostgreSQL types (jsonb, arrays, RLS session settings), compile-time-checked SQL, no ORM magic hiding tenant filters. |
| Migrations | `goose`, embedded | Simple, forward-only, embeddable in the binary, advisory-lock friendly. |
| Jobs | `river` | PostgreSQL-backed, transactional enqueue, retries, periodic jobs — no Redis (ADR-008). |
| WebSocket | `coder/websocket` | Small, context-aware, no global state, actively maintained. |
| Realtime fanout | PostgreSQL `LISTEN/NOTIFY` | No extra infrastructure; the operation log is the durable channel, notifications only carry `(project, seq)` (ADR-005). |
| Auth | opaque sessions + argon2id + hashed PATs | Instant revocation, no JWT key handling, simple to reason about (ADR-018). |
| Object storage | `aws-sdk-go-v2` S3 client + local driver | One interface, MinIO-compatible for tests and self-hosters who want S3 (ADR-009). |
| Frontend framework | React 19 + TypeScript | Fixed by the brief. |
| Tool build | Vite 8 | Fast dev loop, first-class PWA and code-splitting plugins, no server runtime. |
| Public site | Astro 7 | Static HTML by default with islands only where needed, MDX docs, trivially embeddable in the Go binary (ADR-012). |
| Routing | TanStack Router | Typed routes and search params, code-splitting, no framework server requirement. |
| Server state | TanStack Query | Caching, invalidation, and offline-friendly mutation handling. |
| Document state | Zustand | Small, imperative-friendly store that the command pipeline and WebSocket can drive without React re-render overhead on the canvas. |
| Canvas | PixiJS v8 | WebGL/WebGPU batching is the only approach that meets NFR-PERF-01 on a mid-range Android tablet with thousands of nodes (ADR-013). |
| Rich text | TipTap v3 (ProseMirror) | Constrained schema, deterministic JSON document model, and a documented path to collaborative editing via `y-prosemirror` in the Collaboration phase (ADR-020). |
| Styling | Tailwind CSS v4 + Radix UI primitives | Token-driven theming shared between site and app; Radix gives accessible, touch-friendly primitives without adopting a visual kit. |
| i18n | i18next + ICU | Mature, works in both bundles, ICU plurals cover Czech. |
| Offline | Workbox (`vite-plugin-pwa`) + `idb` | Standard service-worker tooling plus a thin IndexedDB wrapper for the entity store and command queue. |
| JS workspaces | pnpm | Strict dependency isolation catches undeclared imports; native on Windows ARM64 and macOS. |
| Lint/format | Biome | One fast tool for both bundles; fewer moving parts for agent-driven development. |
| Tests | Vitest, Testing Library, Playwright, Go `testing` + `testcontainers-go`, GUT | Covers unit, integration (real PostgreSQL), end-to-end (incl. touch/offline), and GDScript. |
| CI | GitHub Actions | Matrix across OS and Godot versions; publishes images, addon zips, and the traceability report. |

---

## 11. Architecture decision records

Each ADR is binding for the MVP and is implemented in the MVP codebase even where the MVP UI does not expose it. Changing one requires amending this document.

### ADR-001 — PostgreSQL is the only supported database

**Context.** Self-hosted tools often add SQLite for a zero-dependency single-file deployment. We need row-level security, `jsonb`, full-text search, `LISTEN/NOTIFY`, `SKIP LOCKED` queues, and concurrent writers from multiple replicas.

**Options.** (a) PostgreSQL only. (b) PostgreSQL + SQLite for self-hosting. (c) An ORM-level abstraction over several databases.

**Decision.** PostgreSQL 15+ only, including for self-hosting, matching the brief.

**Consequences.** One SQL dialect, one test matrix, and features (RLS, NOTIFY, queue) can be used directly instead of being emulated. Self-hosting requires a second container, which docker-compose makes a non-issue. No single-file "download and run" distribution; this is accepted. Queries may use PostgreSQL-specific syntax freely.

### ADR-002 — Shared schema with row-level security for tenant isolation

**Context.** A workspace is the tenant boundary from day one. A cross-tenant leak is the worst failure mode for the hosted service, and a forgotten `WHERE workspace_id = …` is the most likely cause.

**Options.** (a) Shared schema, application-level scoping only. (b) Shared schema + PostgreSQL RLS. (c) Schema per tenant. (d) Database per tenant.

**Decision.** (b). Every tenant-owned table carries `workspace_id` and has `FORCE ROW LEVEL SECURITY` with policies comparing against `current_setting('app.workspace_id')`, set per transaction. The application role is not the table owner. Repository code also filters explicitly, so a leak needs two independent bugs.

**Consequences.** Migrations stay single-schema and fast. Connection pooling works normally (settings are `SET LOCAL`, transaction-scoped). Admin and cross-workspace jobs need an explicitly marked elevated path, which is audited. That path is the `storycreep_maintenance` role with `BYPASSRLS`, usable only by a closed list of jobs (§5.4). It is separate from the four request-path `SECURITY DEFINER` functions. Per-tenant physical isolation is not available; a very large customer wanting it would need a dedicated deployment — acceptable, and the same image supports it. There is a small per-query cost for policy evaluation, mitigated by indexing `workspace_id` first in composite indexes.

### ADR-003 — Full RBAC and scoped tokens in the model from day one

**Context.** The MVP targets a solo author but must serve a small team immediately and studios later. Retrofitting authorisation is where multi-tenant products leak.

**Options.** (a) Single-user MVP, add roles later. (b) Two roles now, expand later. (c) Full role set in the model and API now, partial UI.

**Decision.** (c). Roles `owner`, `admin`, `editor`, `commenter`, `viewer`, `guest` at workspace level with project-level overrides, enforced in the API from the MVP (§5.6). API tokens are scoped by workspace, optionally project, and by read/write, and never exceed their owner's current permissions.

**Consequences.** Every endpoint must declare a capability, and the permission matrix needs exhaustive tests — real but bounded cost, well-suited to agent-driven implementation. Role semantics are exercised from day one rather than discovered later. The MVP UI can still present a simplified picker.

### ADR-004 — Server-authoritative command/operation log, not CRDT, as the content foundation

**Context.** The content model must support dependency queries, permissions, validation, and audit now, and real-time co-editing later. The two candidate foundations are a CRDT document and a server-authoritative operation log over entity rows.

**Options.** (a) CRDT (Yjs/Automerge) as the source of truth, server as relay. (b) Server-authoritative typed commands + per-entity revisions + append-only operation log. (c) Hybrid: (b) for structure, CRDT for individual rich-text fields.

**Analysis.** A CRDT gives excellent offline and concurrent editing semantics for free, but it makes the server a dumb relay: server-side validation of a mutation becomes awkward, fine-grained permissions (commenter may add a comment but not edit a node) are hard to enforce inside one shared document, entity-level queries (variable usage, search, dependency graphs) require maintaining a projection anyway, and audit/metering lose meaning when every change is a byte-level delta. Our highest-value features — dependency visibility, validation, publish gating — are all server-side analyses over structured entities. Conversely, a pure operation log handles concurrent *structural* edits well (they are rarely to the same field) but produces conflicts when two people type in the same paragraph.

**Decision.** (b) now, with (c) as the planned endpoint: the operation log is authoritative for all structure and all non-text fields, permanently. In the Collaboration phase, individual rich-text fields gain a CRDT representation for character-level merging (FR-RT-04), synchronised over the same WebSocket and stored on the same entity row. The CRDT is scoped to one field; it never becomes the project's source of truth.

**Offline fit.** Offline edits are the same commands, queued locally with the revision they were authored against and replayed on reconnect. Conflicts are detected per entity and resolved by the user (ADR-007). This is weaker than CRDT auto-merge for simultaneous text typing, which is exactly the case (c) addresses later.

**Consequences.** Undo/redo, audit, activity feed, and offline replay all fall out of one mechanism. Every mutation must be modelled as a typed command — more up-front design, fewer ad-hoc write paths. Live co-editing requires the later CRDT work rather than coming free. Storage is normal relational data, so backup, export, and analysis are ordinary.

### ADR-005 — WebSocket push with PostgreSQL LISTEN/NOTIFY fanout

**Context.** App servers are stateless and horizontally scaled; clients (and the same user's other tabs/devices) must see changes promptly. The MVP already needs this to keep two tabs consistent and to drive offline catch-up.

**Options.** (a) Polling. (b) SSE. (c) WebSocket + Redis pub/sub. (d) WebSocket + NATS. (e) WebSocket + PostgreSQL `LISTEN/NOTIFY`.

**Decision.** (e). Each process keeps a WebSocket hub and one dedicated PostgreSQL connection for `LISTEN`. Notifications carry only `(project_id, seq)`; clients fetch missed operations from the log by sequence number.

**Consequences.** docker-compose stays two services. The 8 KB `NOTIFY` payload limit is irrelevant because payloads are tiny. `LISTEN/NOTIFY` does not guarantee delivery across reconnects, which is fine: the operation log plus `since={seq}` resume is the actual correctness mechanism, and notifications are only an accelerator. Throughput is bounded by PostgreSQL's notification machinery; at the scale implied by this product (thousands of projects, modest write rates) that is ample, and swapping in Redis or NATS later is a contained change behind the hub interface. Bidirectional WebSocket is chosen over SSE because presence and co-editing (later phases) need a client→server channel.

### ADR-006 — Optimistic concurrency with per-entity revisions

**Context.** Even before live co-editing, two tabs, two devices, an offline queue, and the API can all write the same entity. Silent overwrite is unacceptable (pillar 7 applies inside the editor too, not only to the game).

**Options.** (a) Last write wins. (b) Pessimistic locking / entity checkout. (c) Optimistic concurrency with per-entity revisions. (d) Automatic three-way merge.

**Decision.** (c). Every content row has `rev`; mutating commands carry `expected_rev`; a mismatch rejects the whole batch with the current state. Field-level automatic rebase is allowed on the client only when the concurrent changes touch disjoint fields; otherwise the user chooses.

**Consequences.** Clients must track revisions and handle 409s — a uniform, testable pattern. No locks to expire or leak, which matters for a tablet that loses connectivity. Users occasionally see conflict prompts in the MVP; the Collaboration phase removes most of them for text. Batch-level atomicity means a large multi-entity command can be rejected because of one stale entity; the UI must report which one.

### ADR-007 — Offline: explicitly pinned projects, queued commands, and a review queue

**Context.** The tablet is a primary device and the brief requires offline editing, not just reading. Offline support interacts directly with ADR-004 and ADR-006.

**Options.** (a) Read-only offline. (b) Offline editing with queued commands and conflict review. (c) CRDT-based offline with automatic merge.

**Decision.** (b), scoped by explicit pinning: a project marked *Available offline* (plus the last-opened one automatically) is cached in full in IndexedDB; edits are applied locally and queued as the same commands the server accepts; on reconnect they replay in order; commands whose target entity revision moved land in a persistent review queue with keep-mine / keep-theirs / side-by-side. Nothing is discarded without an explicit decision.

**Consequences.** The client needs a durable local store, a replay engine, and conflict UI — the largest single piece of MVP complexity, accepted deliberately. Storage is bounded and user-controlled. Because offline and online use the same command types, there is no divergent code path. Simultaneous offline text edits to the same paragraph still require a human decision until FR-RT-04 lands.

### ADR-008 — River as the background job queue

**Context.** Snapshot builds, exports, imports, thumbnails, hard deletions, retention, and usage rollups must run reliably across replicas without new infrastructure.

**Options.** (a) Hand-rolled `SELECT … FOR UPDATE SKIP LOCKED`. (b) River (PostgreSQL-backed Go queue). (c) Asynq (Redis). (d) Temporal or similar.

**Decision.** (b). Workers run in-process by default; a flag disables them so dedicated worker replicas can be run in hosted mode.

**Consequences.** Transactional enqueue means a job never runs for a change that rolled back — directly useful for snapshot builds and deletions. No Redis in docker-compose. We inherit River's schema and its migrations alongside ours. If job volume ever outgrows PostgreSQL, the job interface is narrow enough to swap.

### ADR-009 — Blob storage abstraction with local and S3 drivers

**Context.** Self-hosters should not need object storage; the hosted service must not store blobs on instance disks.

**Options.** (a) Database bytea only. (b) Local disk only, with S3 later. (c) An interface with local and S3-compatible drivers from day one.

**Decision.** (c). Content-addressed keys per workspace (`{workspaceId}/{sha256}.{ext}`) so uploads deduplicate and the key is stable. Local driver serves through authenticated, access-checked routes; S3 driver issues short-lived signed URLs. Both drivers run the same test suite (MinIO in CI).

**Consequences.** One extra interface, negligible cost. Blob lifecycle (orphan collection on delete) must be implemented once per driver; a background job reconciles. It deletes a blob that its own database does not refer to, so it deletes blobs only in a store that its database owns: each run claims the store with an object, `storycreep-owner`, that names the database, and a token that the database records, and deletes nothing while another database has claimed the store within the week, or a copy of this one's files, which has its identity, claims it too, nor any blob stored within the last day, which a copy that has not yet found the other's claim would delete, because an instance that runs on a copy of another's database, which names the same bucket, would otherwise delete the other's newer files (plan note N37). Database size stays bounded, so backups and restores stay fast.

### ADR-010 — Entitlements and metering present from day one

**Context.** Plan limits must not be retrofitted into every creation path when the hosted service launches.

**Options.** (a) Add later. (b) Feature flags only. (c) A declarative plan→limits/features layer with a single check API and usage counters, defaulting to unlimited when self-hosted.

**Decision.** (c). One declarative plan file drives the server checks, the pricing page, and tests. Counters for projects, boards, nodes, members, storage, snapshots, and API requests are maintained incrementally and reconciled by a job.

**Pricing shape (settled; values deliberately not).** The hosted service will be **per-seat with a free tier**: `free` (one member, a small number of projects, limited storage), `team` (per member per month, unlimited projects, collaboration features, audit export), `studio` (per member per month, SSO, longer snapshot retention, priority support). This fixes which entitlement keys must exist and which are billable — `members` is the billing metric; `projects`, `storage_bytes`, `snapshot_retention` are plan limits; `collaboration`, `sso`, `audit_export` are feature flags. Rationale: revenue scales with the thing the hosted service actually adds — people working together — rather than with the thing authors want to grow (nodes), and it leaves solo authors a genuinely good free or self-hosted path instead of squeezing them. Prices, free-tier numbers, and annual discounting are set at Phase 3 (§12.4).

**Consequences.** Every creation path calls `entitlements` once — cheap and testable. Self-hosted users see no limits and no upgrade prompts. Billing can be added later without touching feature code; because the billing metric is seats, the subscription integration only has to react to membership changes, not to content volume. A small risk of counter drift, mitigated by periodic reconciliation (FR-ENT-02 AC1).

### ADR-011 — AGPL-3.0-only with a Contributor License Agreement

**Context.** The project must be genuinely open source and self-hostable, while leaving room for a paid hosted service and possible commercial editions later. The repository already carries AGPL-3.0.

**Options.** (a) AGPL-3.0 + CLA. (b) AGPL-3.0 + DCO. (c) Open-core: permissive core plus a commercially licensed directory. (d) Source-available (BSL 1.1) converting to Apache after four years.

**Analysis.** AGPL makes self-hosting unrestricted while requiring anyone who offers a modified Storycreep as a network service to publish their modifications — the clearest protection against a hyperscaler or competitor re-hosting the product without contributing. Open-core would force a feature-boundary judgement on every new feature and invites a community fork of the core; it also conflicts with the "one codebase, two modes" pillar, which keeps hosted-only concerns in the same repository behind configuration. BSL is not OSI-approved, which costs adoption, packaging, and goodwill in exactly the indie-developer community this targets. DCO keeps contribution friction lowest, but makes relicensing or dual-licensing practically impossible later because every contributor would have to be contacted.

**Decision.** AGPL-3.0-only for the whole product, with a CLA required from the first external contribution, granting the maintainer the right to relicense and dual-license. The CLA is a standard, narrow agreement (Apache ICLA-style), automated through a bot, and documented in `CONTRIBUTING.md` with an explanation of why it exists.

**Consequences.** Hosted-only code (billing, plan management) lives in the open repository under the same licence — acceptable because the moat is operations and data, not source secrecy. Some contributors decline CLAs; that cost is accepted in exchange for keeping a commercial edition or a licence change possible. AGPL deters some corporate adopters from embedding Storycreep in closed products; for a standalone authoring tool this is a low cost, and the data format and API remain unencumbered so games using the output are unaffected. The addon and the published JSON output impose no obligations on games — this must be stated explicitly in the licensing FAQ, since AGPL confusion is a common adoption blocker. The Godot addon is licensed MIT to remove any doubt about linking it into a game project.

### ADR-012 — Static Astro site plus a Vite React SPA, both embedded in the Go binary

**Context.** The public presentation must be fast and SEO-friendly; the tool is a heavy, installable PWA. Self-hosting must not require a Node runtime.

**Options.** (a) Next.js for both, Node runtime next to the Go API. (b) One Vite SPA with prerendered marketing routes. (c) Astro static site + separate Vite SPA, both served by Go.

**Decision.** (c).

**Consequences.** Marketing pages are pure HTML with no tool JavaScript, which is the easiest way to hit the SEO and LCP targets. docker-compose stays two services, with no Node in production. The cost is two build pipelines and a shared package for tokens and i18n; component reuse between site and app is limited to primitives, which is acceptable because they look different anyway. Server-side rendering of tool routes is unavailable — irrelevant, because the tool is behind authentication and `noindex`.

### ADR-013 — PixiJS v8 for canvas rendering

**Context.** Thousands of nodes must pan and zoom smoothly on a mid-range Android tablet (NFR-PERF-01), and the canvas is where users spend their time.

**Options.** (a) React Flow (DOM/SVG). (b) Canvas 2D (Konva or custom). (c) PixiJS v8 (WebGL/WebGPU).

**Decision.** (c), with a React DOM overlay for the active text editor, context menus, and panels.

**Consequences.** Node visuals, hit-testing, selection, and text layout are implemented by us rather than inherited — the largest rendering cost, accepted because implementation volume is not the constraint and because DOM-based libraries do not reach the tablet target at this scale. Rich text editing happens in a DOM overlay positioned over the canvas, which must stay synchronised with pan/zoom (a known, contained problem). Accessibility cannot come from the DOM for free, which is why NFR-A11Y-02 makes the script view the conforming alternative and NFR-A11Y-03 requires an accessibility tree. A software-rendering fallback (Canvas 2D) is required for devices without WebGL, with reduced limits.

### ADR-014 — A custom, total expression language compiled to a published AST

**Context.** Conditions and assignments must be authored once and evaluated identically by the server, the browser play mode, and GDScript — three implementations in three languages.

**Options.** (a) Embed an existing expression library per platform (e.g. `expr-lang` in Go) and hand-port it. (b) Ship expression source text and write three parsers. (c) Define a small language, parse and type-check server-side, publish the AST, and ship evaluators only.

**Decision.** (c). The server owns the parser and type checker; a client implementation validated against a shared corpus provides instant feedback; the published JSON carries the AST (plus source for debugging); Godot ships a ~200-line AST evaluator.

**Consequences.** Three parsers cannot drift, because there is one parser and one near-copy kept honest by the corpus. Invalid expressions can never reach a release. The AST becomes part of the public schema and must be versioned (`ast_version`) like the rest. Expressions cannot be hand-authored in the game project — acceptable, since hand-editing pulled files is explicitly unsupported. Totality (no loops, no recursion) means the sandbox is structural rather than enforced by timeouts.

### ADR-015 — Immutable snapshots, explicit pull, diff before apply, pin and rollback

**Context.** Pillar 7: the game must never change by accident.

**Options.** (a) The game reads the live draft. (b) Auto-sync with versioning. (c) Immutable releases plus explicit, diff-gated pulls with pinning and local rollback.

**Decision.** (c), with a clearly labelled, unpinnable draft channel for iteration (§7.8).

**Consequences.** Game data changes only through a reviewed human action, and builds are reproducible from a pin. Authors cannot push changes to a build themselves, which is a deliberate workflow property, not an oversight. Storage grows with releases, handled by retention policy in hosted mode. The draft channel is the one place where unreviewed content can reach a developer's machine; it is heavily labelled, warned about at runtime, and cannot be pinned.

### ADR-016 — Manifest plus per-board files, integer schema version, server-side migrations

**Context.** The published output lives in the game's git repository and is read by GDScript.

**Options.** (a) One `project.json`. (b) Manifest + file per board + project-level files. (c) File per entity.

**Decision.** (b), with strict determinism rules (§6.2) and an integer `schemaVersion` per file plus a manifest-level version. Migrations live in the Go server; the server can render any snapshot at the current or previous schema version; the addon negotiates.

**Consequences.** Diffs stay scoped to the board that changed, and file counts stay in the dozens. A board slug change renames a file (visible as add+remove unless git detects the rename) — accepted, and slugs never change implicitly. Keeping migrations server-side means the GDScript runtime stays small and never implements migration logic; the cost is that an old addon cannot read a new snapshot without a server that still renders the old version, which the support window (§6.4) guarantees.

### ADR-017 — Versioned REST plus a command endpoint, OpenAPI-generated

**Context.** The Godot addon is the API's first external client and must work against self-hosted and hosted instances of varying versions.

**Options.** (a) REST only, resource-shaped writes. (b) GraphQL. (c) REST reads + a typed command endpoint for writes.

**Decision.** (c) under `/api/v1`, with the OpenAPI document generated from the implementation and used to generate the TypeScript client.

**Consequences.** One write path shared by UI, API, importer, and offline replay (ADR-004). Resource-shaped convenience endpoints exist for third-party ergonomics and dispatch the same commands. GraphQL is rejected because the read patterns are few and well known, and because per-field authorisation across tenants would add risk without benefit. Breaking changes require `/api/v2`, but for the removal of a deprecated part whose support is over (FR-API-05), and a CI check enforces backwards compatibility within `v1`.

### ADR-018 — Opaque server-side sessions and hashed personal access tokens

**Context.** Browser sessions and machine tokens have different requirements; revocation must be immediate for both.

**Options.** (a) JWT access + refresh. (b) Opaque server sessions + hashed PATs. (c) Mixed: opaque for browsers, JWT for machines.

**Decision.** (b). No JWT anywhere in the MVP. Signed tokens may be introduced later for service-to-service or SSO flows (ADR-003/FR-AUTH-07).

**Consequences.** A database lookup per request, trivially cached and cheap compared to the rest of the request. Instant revocation, a real device list, and no key rotation or algorithm-confusion risk. Stateless verification is unavailable, which only matters at a scale far beyond the plan.

### ADR-019 — One image, one codebase, configuration-driven modes

**Context.** Hosted-only concerns must not fork the project (pillar 1).

**Options.** (a) Separate repositories or build tags. (b) Runtime configuration resolved into a capability set.

**Decision.** (b). `STORYCREEP_MODE` plus discrete flags resolve into a capability struct at startup; `STORYCREEP_MODE` is read in exactly one package; hosted-only behaviour lives behind interfaces with no-op implementations.

**Consequences.** Every release is tested in both modes by construction. Hosted-only code ships in the open-source image (dead weight measured in kilobytes, and consistent with AGPL). A discipline risk — mode checks leaking into feature code — is addressed by a lint test.

### ADR-020 — Rich text as a constrained ProseMirror document

**Context.** Node text and choice labels need formatting, inline variable references, and component mentions; they must be diffable, exportable, and later collaboratively editable.

**Options.** (a) Markdown strings. (b) Custom JSON block model. (c) ProseMirror/TipTap document with a constrained schema.

**Decision.** (c), stored as JSON validated against a published schema, with inline atom nodes for value references and mentions, and a derived `segments` array in the published format so runtimes never parse a document tree.

**Consequences.** Editing, validation, and diffing are well-trodden; `y-prosemirror` gives a credible path to FR-RT-04. The schema must be constrained deliberately (no arbitrary HTML, no tables in the MVP) and enforced server-side. Markdown is rejected because inline entity references with stable IDs cannot be expressed safely in it.

### ADR-021 — UUIDv7 primary keys, prefixed Crockford base32 public identifiers

**Context.** Identifiers appear in the database, URLs, published JSON, save states, and git diffs for years.

**Options.** (a) Sequential integers. (b) Canonical UUID strings everywhere. (c) UUIDv7 stored as `uuid`, rendered as a type-prefixed Crockford base32 string.

**Decision.** (c): `nd_01HQ8Z3XK4F7NAWR5TCQ9M2BVD` — 26 characters, case-insensitive, URL-safe, bijective with the UUID.

**Consequences.** Time-ordered keys keep B-tree inserts local. The prefix catches whole classes of bugs (a board ID passed where a node ID is expected is a 400, not a mysterious 404) and makes logs and JSON readable. Encoding and decoding must be a single tested utility. Identifiers are longer than integers in the published JSON; mitigated by `name` debug fields next to references.

### ADR-022 — Godot 4.3+, pure GDScript, dual distribution

**Context.** The addon must work on Windows ARM64, macOS, and Linux, and be installable the way Godot users expect.

**Options.** (a) Support 4.2+. (b) Support 4.3+. (c) 4.4+ only. (d) GDExtension for performance.

**Decision.** (b), pure GDScript, distributed via GitHub release zips and the Asset Library, CI-tested headless against every minor from 4.3 to the newest stable release. The upper end rolls forward as Godot releases (FR-GODOT-10).

**Consequences.** No per-platform binaries and no compilation toolchain for contributors; the developer-environment constraint (Windows ARM64 + macOS) is satisfied trivially. Evaluation performance is adequate because the runtime walks a small AST rather than parsing. Projects still on 4.2 are excluded; they can upgrade or use the REST API directly.

### ADR-023 — EU hosting, GDPR posture decided now

**Context.** The hosted service will operate in the EU, and the data model must support subject rights without redesign.

**Options.** (a) Decide at launch. (b) Build export, deletion, retention, and audit into the MVP, EU-pin the infrastructure at launch.

**Decision.** (b). The MVP ships personal-data export, account and workspace deletion with grace periods, configurable retention, and an immutable audit log, because all four are structural. Legal artefacts (privacy policy, DPA, sub-processor list) and region pinning land with the hosted phase.

**Consequences.** Deletion must cascade correctly across every table from the start, which is also a correctness win for self-hosters. Audit retention and operation-log compaction must coexist with undo, driving the retention defaults in §9.6. Choosing EU infrastructure constrains provider selection later; accepted.

### ADR-024 — Localisation scaffolding from day one, English first, Czech in v1

**Context.** Retrofitting i18n touches every component; Czech is the second UI language, and narrative-content localisation is a separate, later feature.

**Options.** (a) Hardcode English, retrofit later. (b) Full i18n layer now, English catalog only, Czech in v1. (c) English and Czech both in the MVP.

**Decision.** (b), with a CI check against hardcoded user-facing literals and ICU formatting throughout. Product UI localisation (FR-I18N-*) and narrative content localisation (FR-TEXT-07) are explicitly separate systems.

**Consequences.** Slight overhead on every string from the start, and a translation workflow to maintain. Czech can land without touching feature code. Keeping the two localisation systems separate avoids the common mistake of localising author content through the UI catalog.

### ADR-025 — Pull-only in the MVP; push from Godot deferred

**Context.** Developers sometimes want to fix a typo in Godot and send it back.

**Options.** (a) Bidirectional sync. (b) Pull-only, permanently. (c) Pull-only in the MVP, opt-in restricted push later.

**Decision.** (c). The MVP is strictly one-directional. A later push would be: opt-in per project, `project:write` token, text and node metadata only (never structure, logic, or variables), per-entity revision checks, all-or-nothing apply, recorded in the operation and audit logs, and surfaced in the web UI as changes authored by the token's owner.

**Analysis.** Bidirectional sync between a mutable draft and files that live in the game's VCS creates a three-way merge problem (server draft, pulled snapshot, local edits) that is far harder than the one-way guarantee this product is built on. The value — a typo fix without alt-tabbing — does not justify that risk in the MVP.

**Consequences.** `res://storycreep/` is unambiguously generated output; local edits are reported as modifications to be overwritten, never merged. Authors must make text changes in the web app. The restriction is enforceable because tokens are scoped by read/write.

### ADR-026 — No telemetry, ever, by default or otherwise

**Context.** Adoption data is useful; indie developers running self-hosted tools are rightly hostile to phone-home behaviour.

**Options.** (a) Opt-out anonymous telemetry. (b) Opt-in telemetry. (c) No telemetry at all.

**Decision.** (c). A self-hosted instance makes no outbound requests except those the admin explicitly configures (SMTP, S3, OIDC later, error reporting if enabled). There is no usage reporting and no update check by default; an update check may exist later only as an explicitly enabled, documented setting.

**Consequences.** Adoption and usage are measured only through public signals (§14): container pulls, release downloads, Asset Library installs, stars, forum and issue activity, and voluntary survey responses. Product decisions rely on qualitative feedback rather than usage analytics — accepted, and consistent with the project's positioning. A CI test asserts that the self-hosted binary performs no unexpected outbound connections during the end-to-end suite.

---

## 12. Release plan

Phases are scope-defined, not date-defined. A phase ends when its exit criteria hold.

### 12.1 Phase 0 — MVP (self-hosted, single-user-first, team-capable)

**Goal.** A solo author or a small team can design a complete branching narrative, see and manage cross-conversation dependencies, publish a release, pull it into Godot with a reviewed diff, roll back, and work offline on a tablet — on a self-hosted instance running `docker compose up`.

**In scope.**

| Area | Requirements |
| --- | --- |
| Public presentation | FR-PUB-01, 02, 04, 05, 06 |
| Identity | FR-AUTH-01…05 |
| Tenancy | FR-TEN-01…05, FR-TEN-07 |
| Projects | FR-PROJ-01…06 |
| Canvas editing | FR-EDIT-01…11 |
| Text | FR-TEXT-01…06 |
| Components | FR-COMP-01…04 |
| Variables | FR-VAR-01…04 |
| Expressions | FR-EXPR-01…04 |
| Dependencies | FR-DEP-01…04 |
| Play mode | FR-PLAY-01…06 |
| Comments | FR-COMMENT-01, 02 |
| Snapshots | FR-SNAP-01…04 |
| Sync | FR-SYNC-01…08 |
| Godot | FR-GODOT-01…10 |
| API | FR-API-01…04 |
| Real-time | FR-RT-01, 02 |
| Offline/PWA | FR-OFF-01…06 |
| Assets | FR-ASSET-01, 02 |
| Jobs | FR-JOBS-01, 02 |
| Data | FR-DATA-01…05 |
| Admin | FR-ADMIN-01…07 |
| Entitlements | FR-ENT-01…03 |
| i18n | FR-I18N-01, 02 |
| Compliance | FR-GDPR-01…03 |

**Explicitly not in the MVP.** Real-time co-editing, presence, cursors (FR-RT-03, 04). Hosted signup, billing, pricing (FR-PUB-07, FR-ENT-04). SSO (FR-AUTH-07). 2FA (FR-AUTH-06). Czech UI (FR-I18N-03). Push from Godot (FR-SYNC-09). Narrative localisation (FR-TEXT-07). Auto-layout, group frames, playtest links, audit UI, activity feed, "why is this gated?", static reachability.

**Exit criteria.**
1. Journeys J1 (self-hosted variant), J2, J3, J4, J5, J6, J7 pass end-to-end on desktop and on the reference tablet.
2. All MVP requirements' acceptance criteria have passing automated tests; the traceability report shows no gaps (NFR-Q-02).
3. Performance targets NFR-PERF-01…15 met on the reference devices with the `medium` fixture.
4. The conformance suite passes in Go, TypeScript, and GDScript for every Godot minor in the supported range (FR-GODOT-10).
5. A clean-host `docker compose up` to first published snapshot takes under 15 minutes following the documentation only.
6. Backup → restore drill passes in CI (NFR-BAK-01).
7. Security checklist (§9.5) reviewed, with cross-tenant isolation tests passing.

`docs/exit-review.md` is the review of these criteria, with the evidence of each. The release workflow refuses a release while one is open there (plan note N127).

### 12.2 Phase 1 — v1 (polish, writer experience, adoption)

**Goal.** The product is comfortable for teams and attractive to newcomers; the public presentation does acquisition work.

**In scope.** FR-PUB-03, 08, 09 · FR-AUTH-06 · FR-TEN-06, FR-TEN-08 · FR-EDIT-12, 13 · FR-VAR-05 · FR-EXPR-05 · FR-DEP-05 · FR-PLAY-07 · FR-SNAP-05 · FR-GODOT-11 · FR-API-05 · FR-I18N-03 · email notifications for mentions · keyboard remapping · docs expansion and tutorials.

**Exit criteria.**
1. Czech UI at ≥98% coverage (FR-I18N-03 AC1).
2. The `/demo` sandbox is live and a visitor can create a gated choice and play it without an account (FR-PUB-03).
3. A published tutorial takes a new user from zero to a running Godot scene.
4. All v1 requirements' acceptance criteria have passing automated tests; the traceability report shows no gaps (NFR-Q-02).

The demo is live, and the tutorial published, where the release's image serves them, on an instance with its public site on (FR-PUB-04): the project runs no public instance of its own before the hosted service (§12.4). `docs/exit-review-v1.md` is the review of these criteria, with the evidence of each. The release workflow refuses 1.0.0, the release of v1, and every later one while one is open there, as it does while one of §12.1 is open (plan note N156).

### 12.3 Phase 2 — Collaboration

**Goal.** Several people work on the same project at the same time without coordinating.

**In scope.** FR-RT-03 (presence, cursors, selections) · FR-RT-04 (CRDT text fields) · FR-TEN-09 (activity feed) · conflict-rate reduction work driven by MVP telemetry-free feedback · per-board "who is here" and follow-mode · comment notifications in real time · collaborative play-mode sessions (optional, if demand appears).

**Dependencies.** Requires the MVP command pipeline, WebSocket channel, and revision model unchanged; the only storage change is the rich-text field representation, delivered as a migration (FR-RT-04 AC3).

**Exit criteria.** Two users typing in the same paragraph converge with no dialog; presence disappears within 10 s of disconnect; the offline conflict review queue sees a measurable drop in text-only conflicts in internal testing; no regression in MVP performance targets.

### 12.4 Phase 3 — Hosted SaaS

**Goal.** A paid, EU-hosted multi-tenant service operated by us, on the same codebase.

**In scope.** FR-PUB-07 (pricing) · open signup and onboarding · FR-ENT-04 (billing) · FR-SNAP-06 (retention) · FR-AUTH-07 (SSO) · FR-GDPR-04, 05 (legal artefacts, EU residency) · FR-TEN-08 audit export for customers · operational readiness: multi-replica deployment, PITR backups with quarterly restore drills, status page, incident process, support workflow.

**Phase-entry decisions.** Two things are deliberately decided at the start of this phase rather than now, because their inputs (market feedback, provider pricing and feature sets) are not knowable earlier. Both are constrained so the decision is a selection, not a design exercise:

1. **Plan values.** The pricing *shape* is fixed (ADR-010: per-seat with a free tier, `members` billable, `projects`/`storage_bytes`/`snapshot_retention` as limits, `collaboration`/`sso`/`audit_export` as feature flags). Only the numbers and the currency/VAT handling are set here, in the plan file. No code changes.
2. **Infrastructure provider.** Selected against this binding checklist: EU region for application, database, object storage, logs, and backups; managed PostgreSQL 15+ with point-in-time recovery meeting NFR-BAK-02/03; S3-compatible object storage with versioning; a DPA and a published sub-processor list; provider established in the EU or covered by an adequacy decision/SCCs; predictable egress pricing; the ability to run several stateless replicas plus a dedicated worker replica set. Candidates evaluated at the time (Scaleway, OVHcloud, Hetzner plus a specialist managed PostgreSQL, and equivalents). Nothing in the architecture depends on the outcome — the same image runs anywhere — so this is procurement, not design.

**Exit criteria.** Journey J1 (hosted variant) works end to end including payment; a documented DPA and sub-processor list exist; the infrastructure checklist above is satisfied and recorded; backup/restore drill passed; RPO/RTO targets (NFR-BAK-03) demonstrated; a self-hosted instance of the same release still passes the full MVP exit criteria.

### 12.5 Backlog (no committed phase)

FR-DEP-06 (static reachability), FR-TEXT-07 (narrative localisation), FR-SYNC-09 (push from Godot), AI-assisted authoring aids, timeline/act-level planning views, voice-over asset management.

**Additional engine runtimes are explicitly not on this roadmap.** Godot is the only first-party runtime. The published JSON Schema, the AST specification, and the conformance suite (§8.6) are the integration contract, so a Unity, Unreal, web, or Ren'Py runtime can be built and *verified* by anyone; the docs link third-party runtimes that pass the conformance suite, and the suite is versioned for that purpose. The TypeScript play-mode evaluator is a conformant implementation and could be extracted as a package if web-game demand appears, but no such commitment is made here — a second first-party runtime means a second editor integration, a second diff/apply UI, and a support burden comparable to the Godot addon.

### 12.6 Implementation packages

Dependency-ordered work packages for agent-driven implementation. Packages within the same level can proceed in parallel.

| # | Package | Contents | Depends on |
| --- | --- | --- | --- |
| P1 | Foundation | Repo layout, CI matrix, config/capabilities, PostgreSQL schema, migrations, RLS policies and isolation tests, logging, metrics, health endpoints, container image, docker-compose | — |
| P2 | Identity & tenancy | Users, sessions, CSRF, password hashing, first-run setup, workspaces, memberships, invites, roles, project grants, API tokens, rate limits, audit log | P1 |
| P3 | Content core | Entity tables, command registry and pipeline, revisions, operation log, idempotency, REST + OpenAPI, projects, boards, folders, trash | P2 |
| P4 | Narrative model | Variables, component types, components, attributes, nodes, connections, branch outputs, jumpers, clipboard, undo/redo | P3 |
| P5 | Expression engine | Lexer, parser, type checker, AST encoding, sandbox limits, evaluator (Go), shared corpus, TypeScript evaluator | P4 |
| P6 | Analysis services | Dependency index, usage queries, validation rules, project search, dependency graph API | P5 |
| P7 | Web shell | App bundle, routing, auth screens, project/board navigation, panels, i18n layer, design tokens, command client, TanStack Query integration | P3 |
| P8 | Canvas | PixiJS renderer, culling and LOD, selection, drag, ports and connection drawing, touch interaction model, minimap, performance harness | P7 |
| P9 | Editing surfaces | Rich text (TipTap), node inspector, expression editor with autocomplete and guided picker, variable and component panels, script/outline view, text export | P8, P5 |
| P10 | Play mode | Client evaluator integration, inspector, hidden-choice reasons, history and step-back, saved states, conformance runner | P9, P5 |
| P11 | Snapshots & export | Deterministic serializer, JSON Schemas and generation, snapshot build job, immutability enforcement, diff service, export endpoints, authoring export/import | P6, P5 |
| P12 | Realtime | WebSocket hub, LISTEN/NOTIFY fanout, sequence resume, client application of remote operations | P3 |
| P13 | Offline/PWA | Service worker, IndexedDB entity store, pinning, command queue, replay, conflict review queue, sync status UI | P12, P9 |
| P14 | Godot addon | HTTP layer, dock UI, diff viewer, atomic apply, cache and rollback, validate/repair, runtime loader, flow API, save/load, GUT tests, example project, CI matrix | P11 |
| P15 | Collaboration-adjacent | Comments, mentions, notification centre | P9, P12 |
| P16 | Platform services | Blob abstraction and drivers, upload pipeline, job queue integration, entitlements and metering, GDPR export/deletion flows, backup/restore CLI, admin screens | P2 |
| P17 | Presentation | Astro site, docs pipeline, generated schema/expression/API references, SEO artefacts, self-hosted toggle, sample project | P1, P11 |

### 12.7 Phase 1.1 — v1.1 (quests)

This phase comes between Phase 1 (§12.2) and Phase 2 (§12.3). It is numbered last so that no other section's number changes.

**Goal.** A writer keeps a quest as a quest, with its tasks and what makes it available, and the game lists the quests without knowing one of them by name.

**In scope.** FR-QUEST-01…09.

**Explicitly not in v1.1.** A task that counts, as 3 of 5 herbs, which a number variable counts, with a script that sets the task done. Rewards. Tasks that must be done in order: a quest of several stages is several quests, each available once the one before it is completed. A quest that starts over by itself. A signal that a quest became available (FR-QUEST-09). A text that shows a quest's state. The conversion of quests that a project keeps as variables or components, which go on working as they are.

**Dependencies.** v1's language, published format, save state, and addon, each of which it extends without a new version of the format. Nothing of it is in a release before v1.1.

**Exit criteria.**
1. Journey J9 passes end to end on desktop and on the reference tablet, into a running Godot scene.
2. The conformance suite's scenarios of quests pass in Go, TypeScript, and GDScript for every Godot minor in the supported range.
3. A project without quests publishes the files that it published before, byte for byte, and the addon of v1 loads a release whose expressions name no quest.
4. The Czech UI stays at ≥98% coverage (FR-I18N-03 AC1).
5. All v1.1 requirements' acceptance criteria have passing automated tests; the traceability report shows no gaps (NFR-Q-02).

---

## 13. Risks, open questions, and assumptions

### 13.1 Risks

| ID | Risk | Impact | Likelihood | Mitigation |
| --- | --- | --- | --- | --- |
| R1 | Canvas performance on mid-range tablets falls short despite WebGL | High — a core promise fails | Medium | Benchmark harness and the `medium`/`large` fixtures exist from P8; LOD and culling are requirements, not optimisations; a Canvas 2D fallback path is specified; if targets are missed, reduce default visual complexity before reducing scale targets |
| R2 | Offline editing with conflict review is the largest MVP risk and could destabilise the whole editor | High | Medium | Same command types online and offline (ADR-007); the queue is append-only with explicit resolution; property tests on replay; feature can ship behind a flag and be enabled per instance if it needs more soak time |
| R3 | Three evaluator implementations drift | High — the game would diverge from the design | Medium | One parser (ADR-014); shared corpus and conformance suite gate CI (FR-PLAY-06, §8.6) |
| R4 | Deterministic serialisation regresses silently (map ordering, float formatting, locale) | Medium — git diffs and hashes become noisy | Medium | Byte-equality tests across runs and platforms; CI runs the serializer on Linux, Windows ARM64, and macOS |
| R5 | AGPL + CLA deters contributors | Medium — slower community growth | Medium | Clear licensing FAQ, explicit statement that games using the output are unaffected, MIT-licensed addon, low-friction CLA bot |
| R6 | Scope: the MVP is large, and a single maintainer must review agent output | High — stalled delivery | High | Dependency-ordered packages (§12.6); every requirement has testable criteria; phases are scope-gated, and v1 items can absorb slippage |
| R7 | PostgreSQL `LISTEN/NOTIFY` becomes a bottleneck or behaves badly behind a connection pooler | Medium | Low | Dedicated listener connection, documented pooler configuration (session mode for the listener), hub interface allows swapping to Redis/NATS without touching features |
| R8 | Godot 4.x editor plugin APIs change between minor releases in the supported range | Medium | Medium | CI matrix across all supported versions; editor code isolated from runtime code so a break never affects shipped games |
| R9 | Rich-text CRDT migration in the Collaboration phase proves harder than assumed | Medium | Medium | ProseMirror chosen partly for `y-prosemirror` (ADR-020); the migration is scoped to one field type and is a schema migration with no semantic change |
| R10 | Tenant isolation bug leaks data across workspaces | Critical for hosted | Low | Defence in depth: RLS plus repository scoping plus deliberate-bug isolation tests (NFR-SEC-01) |
| R11 | Writers reject the canvas-first UX | Medium — persona P2 unserved | Medium | Script/outline view is an MVP requirement, not an afterthought; guided condition picker; plain-language condition rendering |
| R12 | No telemetry leaves the roadmap under-informed | Low–Medium | High | Deliberate (ADR-026); compensated by public signals, issue tracking, and direct user interviews (§14) |
| R13 | Self-hosters run without backups and lose data | Medium — reputational | Medium | `storycreep backup`/`restore`, documented drill, admin screen warning when no backup has been taken |

### 13.2 Open questions

**None.** Every question that was open at document version 1.0 has been decided and folded into the relevant requirement, ADR, or phase. Nothing in this PRD is blocked on an unmade decision, and implementation can proceed through §12.6 without further input.

Two items remain *scheduled* rather than open. They are not design questions and no code depends on their outcome; both are selections made against criteria that are already fixed here:

| ID | Scheduled decision | Decide at | Constrained by |
| --- | --- | --- | --- |
| D1 | Hosted plan values (prices, free-tier numbers, currency and VAT handling) | Phase 3 entry | Shape fixed by ADR-010; values live only in the plan file, no code change |
| D2 | EU infrastructure provider and managed PostgreSQL vendor | Phase 3 entry | Binding checklist in §12.4 ("Phase-entry decisions") |

#### 13.2.1 Decision log (questions closed in version 1.1)

| ID | Question | Decision | Now specified in |
| --- | --- | --- | --- |
| Q1 | Who may publish a release by default? | `editor` and above, governed by the project setting `publish_min_role` (default `editor`, raisable to `admin` by an admin, change audited). Publishing cannot alter a game build, so the cost of a careless publish is a cluttered release list, not a broken build. | FR-SNAP-01 AC3/AC6, §5.6 |
| Q2 | Hosted pricing shape | Per-seat with a free tier: `free`/`team`/`studio`; `members` is the billable metric; `projects`, `storage_bytes`, `snapshot_retention` are limits; `collaboration`, `sso`, `audit_export` are feature flags. Values deferred to D1. | ADR-010, FR-ENT-01 AC4 |
| Q3 | EU hosting provider | Closed as a criteria-bound selection (D2): EU region throughout, managed PostgreSQL 15+ with PITR, S3-compatible versioned storage, DPA and sub-processor list, EU establishment or adequacy/SCCs, predictable egress, multi-replica capable. | §12.4 |
| Q4 | What is `/demo`? | An editable, local-only sandbox: the real editor against the sample project in the browser's local store with sync disabled. Reuses the offline store, so it is the same editor rather than a mock; nothing is persisted and the namespace is separate from real projects. | FR-PUB-03 |
| Q5 | Scope of visit tracking | Nodes only. Board- and choice-level checks are expressible via the board entry node and the choice's target node; one counter map keeps save state and the built-in list small. Additive to extend later. | §5.8.4 |
| Q6 | Board-scoped variable lifetime | Board scope controls *visibility, not lifetime*: persisted like globals by default, with an opt-in `reset_on_enter` flag (default `false`). Resetting by default would silently discard state on re-entry. | FR-VAR-02 |
| Q7 | A second first-party runtime? | No. Godot is the only first-party runtime; the schema, AST spec, and conformance suite are the integration contract, and conformant third-party runtimes are linked from the docs. | §12.5 |
| Q8 | Documented supported scale | "Tested up to 10,000 nodes and 100 boards per project, 2,000 nodes per board" — exactly the `large` and `dense` CI fixtures. Phrased as tested-to, never as a maximum; raising it requires raising the fixtures first. | §9.1, FR-PROJ-02 AC3 |
| Q9 | Comments in the authoring export | Included by default (an export is a backup and must round-trip), with a content-only profile available; full exports are flagged as containing personal data. | FR-DATA-01 AC5/AC6 |

### 13.3 Assumptions

| ID | Assumption | If wrong |
| --- | --- | --- |
| A1 | A single maintainer plus AI coding agents can carry MVP-sized scope with a strict requirement/test contract | Phase boundaries move; v1 items absorb the slip; the MVP scope table is the first place to cut (comments, script view, offline editing in that order) |
| A2 | Target users are comfortable running docker-compose, or will use the hosted service later | A one-command installer or a managed free tier becomes necessary earlier |
| A3 | Godot 4.x remains the primary engine of the target audience through the plan's horizon | The JSON schema and conformance suite make a second runtime a contained project |
| A4 | Projects stay under ~10,000 nodes; boards stay under ~2,000 nodes each | Pagination of board content and server-side graph queries become necessary; the entity model already supports it |
| A5 | Writers will accept a small expression language if conditions are also presentable in plain language and buildable with a picker | Invest further in the guided picker and natural-language rendering; the AST-first design means the surface syntax can change without breaking stored data |
| A6 | Rich text needs no tables, images-in-text, or arbitrary HTML in the MVP | The ProseMirror schema is extended; published `segments` gain node kinds, which is an additive schema change |
| A7 | `LISTEN/NOTIFY` suffices for real-time fanout at hosted scale | Swap the hub's transport; interfaces are in place |
| A8 | Self-hosters accept PostgreSQL as a dependency | No fallback is planned (ADR-001) |
| A9 | The AGPL + CLA combination is acceptable to the contributors we want | Re-evaluate the CLA in favour of DCO before the first large external contribution |
| A10 | Narrative content localisation can wait past v1 | FR-TEXT-07 moves earlier; the design (per-field locale variants) is already sketched so the migration is additive |

---

## 14. Success metrics

No metric below depends on telemetry from running instances (ADR-026); every one is measurable from public signals, the hosted service's own operational data, or deliberate research.

### 14.1 Open-source adoption

| ID | Metric | Source | 6 months after MVP | 12 months |
| --- | --- | --- | --- | --- |
| M-OSS-01 | GitHub stars | GitHub | 500 | 1,500 |
| M-OSS-02 | Container image pulls (unique tags, cumulative) | registry statistics | 1,000 | 5,000 |
| M-OSS-03 | Godot Asset Library installs of the addon | Asset Library | 300 | 1,200 |
| M-OSS-04 | Released games or public projects crediting Storycreep | manual tracking, a "built with" page | 3 | 15 |
| M-OSS-05 | External contributors with a merged PR | GitHub | 5 | 20 |
| M-OSS-06 | Issues opened by people who are not the maintainer | GitHub | 40 | 150 |
| M-OSS-07 | Median time from issue to first maintainer response | GitHub | <3 days | <2 days |
| M-OSS-08 | Documentation completeness: public pages per feature area | docs build | 100% of MVP areas | maintained |

### 14.2 Product quality

| ID | Metric | Source | Target |
| --- | --- | --- | --- |
| M-Q-01 | Requirement coverage: acceptance criteria with a linked passing test | CI traceability report | 100% for the current phase |
| M-Q-02 | Conformance suite divergences reaching `main` | CI | 0 |
| M-Q-03 | Reported data-loss incidents (any cause, any mode) | issue tracker | 0 |
| M-Q-04 | Reported "the game changed without a pull" incidents | issue tracker | 0 |
| M-Q-05 | Performance targets met on the reference tablet at release | release checklist | 100% |
| M-Q-06 | Security issues at high severity open longer than 7 days | security process | 0 |
| M-Q-07 | Successful restore drills | ops log | 100% of scheduled drills |

### 14.3 Activation and usage research (qualitative, deliberate)

| ID | Metric | Source | Target |
| --- | --- | --- | --- |
| M-ACT-01 | Time from `docker compose up` to a published snapshot, measured in moderated sessions | 5 user tests per phase | <15 minutes, median |
| M-ACT-02 | Writers (persona P2) able to create a cross-conversation gated option unaided | moderated sessions | 4 of 5 |
| M-ACT-03 | Developers able to pull, review, and roll back without reading beyond the quickstart | moderated sessions | 4 of 5 |
| M-ACT-04 | Participants who say the dependency view changed how they plan narrative | interviews | majority |

### 14.4 Hosted service (Phase 3 onwards)

| ID | Metric | Source | First 6 months of GA |
| --- | --- | --- | --- |
| M-SAAS-01 | Signup → first published snapshot conversion | product data | ≥25% |
| M-SAAS-02 | Paying workspaces | billing | 40 |
| M-SAAS-03 | Monthly recurring revenue | billing | covers hosting + a meaningful share of maintenance |
| M-SAAS-04 | Logo churn, monthly | billing | <4% |
| M-SAAS-05 | Workspaces with ≥2 active members | product data | ≥40% of paying workspaces |
| M-SAAS-06 | Availability (rolling 30 days) | monitoring | ≥99.5% |
| M-SAAS-07 | Support first response | support system | <1 business day |
| M-SAAS-08 | Self-hosted → hosted migrations via project import | product data | ≥10 |

---

## Appendix A — Glossary

| Term | Meaning |
| --- | --- |
| **Workspace** | The tenant boundary. Owns projects, members, tokens, and assets. |
| **Project** | One game's narrative: boards, variables, components, quests, snapshots. |
| **Board** | A canvas holding one conversation, quest, or scene. |
| **Element / node** | A narrative beat: title, rich text, optional speaker, scripts. |
| **Connection** | A directed link between nodes; its label is a player choice; it may carry a condition. |
| **Branch node** | A flow-control node with ordered if/elseif/else outputs. |
| **Jumper** | A node that continues the flow at a node on another board. |
| **Component** | A character, item, location, or other entity, with typed attributes. |
| **Runtime attribute** | A component attribute that is part of game state and usable in expressions. |
| **Variable** | A named, typed piece of narrative state, global or board-scoped. |
| **Quest** | A goal of the player's, with tasks, a status, and a condition that makes it available (v1.1). |
| **Task** | A step of a quest, done or not done, in the order that the quest lists it (v1.1). |
| **Expression** | A condition or script, stored as source plus a compiled AST. |
| **Draft** | The live, mutable project content. |
| **Snapshot / release** | An immutable, versioned publication of the draft. |
| **Pin** | The snapshot a game project currently has applied. |
| **Command** | A typed, validated, authorised mutation — the only write path. |
| **Operation** | A committed command recorded in the per-project append-only log. |
| **Revision (`rev`)** | A per-entity counter used for optimistic concurrency. |
| **Manifest** | `storycreep.json` — schema version, snapshot identity, file hashes. |
| **Conformance suite** | Shared scenarios that all evaluator implementations must satisfy. |

## Appendix B — Requirement index by phase

**MVP.** FR-PUB-01, 02, 04, 05, 06 · FR-AUTH-01…05 · FR-TEN-01…05, 07 · FR-PROJ-01…06 · FR-EDIT-01…11 · FR-TEXT-01…06 · FR-COMP-01…04 · FR-VAR-01…04 · FR-EXPR-01…04 · FR-DEP-01…04 · FR-PLAY-01…06 · FR-COMMENT-01, 02 · FR-SNAP-01…04 · FR-SYNC-01…08 · FR-GODOT-01…10 · FR-API-01…04 · FR-RT-01, 02 · FR-OFF-01…06 · FR-ASSET-01, 02 · FR-JOBS-01, 02 · FR-DATA-01…05 · FR-ADMIN-01…07 · FR-ENT-01…03 · FR-I18N-01, 02 · FR-GDPR-01…03

**v1.** FR-PUB-03, 08, 09 · FR-AUTH-06 · FR-TEN-06, 08 · FR-EDIT-12, 13 · FR-VAR-05 · FR-EXPR-05 · FR-DEP-05 · FR-PLAY-07 · FR-SNAP-05 · FR-GODOT-11 · FR-API-05 · FR-I18N-03

**v1.1.** FR-QUEST-01…09

**Collaboration.** FR-RT-03, 04 · FR-TEN-09

**Hosted SaaS.** FR-PUB-07 · FR-AUTH-07 · FR-SNAP-06 · FR-ENT-04 · FR-GDPR-04, 05

**Later.** FR-DEP-06 · FR-TEXT-07 · FR-SYNC-09

## Appendix C — Document history

| Version | Date | Change |
| --- | --- | --- |
| 1.0 | 2026-10-13 | Initial PRD. All decisions in §11 settled with the maintainer before writing. |
| 1.1 | 2026-10-13 | Closed all nine open questions (Q1–Q9, decision log in §13.2.1). Notable scope changes: `/demo` becomes an editable local-only sandbox (FR-PUB-03); publishing is governed by `publish_min_role`, default `editor` (FR-SNAP-01); board-scoped variables persist by default with an opt-in `reset_on_enter` (FR-VAR-02); authoring exports include comments by default with a content-only profile (FR-DATA-01); documented scale and the `large`/`dense` fixtures aligned at 10,000 nodes / 100 boards / 2,000 per board (§9.1); hosted pricing shape fixed as per-seat with a free tier (ADR-010); no second first-party runtime (§12.5). Two scheduled Phase-3 selections remain (D1 plan values, D2 infrastructure provider), both constrained by criteria recorded in §12.4. |
| 1.2 | 2026-10-13 | Removed the third-party importer feature and every reference to a specific commercial tool. The product is now specified entirely from its own problem statement; migration from other tools is served by the documented import format (FR-DATA-01) that any third party can target. Backup and restore renumbered FR-DATA-06 → FR-DATA-05; the related risk row was dropped and risks R8–R13 renumbered; v1 scope and exit criteria updated. |
| 1.3 | 2026-10-13 | Fixed 15 contradictions and unbuildable requirements found in review. **Evaluation:** on-exit runs when the flow ends at a node (§5.8.5); a new §5.8.9 defines numeric and string behaviour (safe-integer `int`, rounding half away from zero, code-point strings, pinned Unicode tables, numbers typed by declaration). **Publishing:** the snapshot build re-validates and serialises from one `REPEATABLE READ` view and records `source_seq` (§7.3, FR-DEP-04). **Godot pull:** it downloads to the cache, diffs locally in GDScript against a shared diff corpus (so rollback works offline and after draft pulls), applies through a crash-recoverable journal with strict path allowlisting and limited deletion, and uses file-name-safe slugs (§7.5, FR-GODOT-03, FR-PROJ-02 AC4). The manifest gains a `boards` index (§6.5). Tokens are keyed by instance and project in `EditorSettings` (FR-GODOT-01). **Offline and API:** offline replay sends each local batch as its own atomic unit via a multi-batch command request; keep-mine issues a new `command_id`; applied commands stay idempotent forever through the operation log; idempotency is checked before entitlements (FR-API-03, FR-OFF-04, §10.2). **Privacy:** the personal-data export excludes credentials (§9.6, FR-GDPR-01); published files carry no personal data, and `audit_entry` outlives workspace deletion (§6.2, FR-GDPR-02, FR-TEN-05). Import preserves IDs and release history when moving between instances (§5.2, FR-DATA-01). **Platform and data model:** plain-HTTP self-hosting is supported with a non-`Secure` cookie and online-only mode (FR-AUTH-02, FR-OFF-01); usage tracking uses append-only deltas (§5.7, FR-ENT-02); `expression_ref` identifies attributes by the (component, attribute definition) pair. Five dependency cycles were removed, and the graph is now required to stay acyclic (§4.0). |
| 1.4 | 2026-10-14 | Fixed 15 defects found in a second review. **Godot apply:** the apply writes an immutable plan with before/after hashes and a commit marker inside the checkout's own `.apply/` (not `user://`, which clones share). Recovery reconciles against the filesystem instead of trusting per-step marks, and the spec now states that GDScript cannot fsync, so the guarantee covers process failures and `Validate` plus *Repair* handle power loss (§7.5, §6.3, FR-GODOT-03). **Security and tenancy:** session validity is never cached (FR-AUTH-02); token scopes have a defined table, with `snapshot:read` as the releases-only scope (FR-AUTH-04, FR-SYNC-01); workspace-scoped operations resolve through a new `workspace_role`, and project grants cannot be `owner` (§5.5, §5.6, FR-TEN-04); a `storycreep_maintenance` role with `BYPASSRLS` serves a closed list of cross-workspace jobs (§5.4, ADR-002). **Import:** the ID-collision check covers every archive ID, imported releases are re-verified, archives upload in chunks up to `STORYCREEP_IMPORT_MAX_BYTES`, and the one-bit disclosure is recorded (§5.2, FR-DATA-01, NFR-SEC-07). **Data and runtime:** failed snapshots release their version (FR-SNAP-01, §7.3); `null` is removed from the examples and the draft manifest (§6.2, §7.8); runtime variable lookups and `variable_changed` are scope-aware and ID-first (§8.4, FR-GODOT-06); `to_float` and `to_int` have exact string grammars (§5.8.9). **Other:** Godot support is a rolling range from 4.3 to the newest stable minor, and newer editors keep working (FR-GODOT-10); the personal-data export omits other actors' IP and user agent (§9.6, FR-GDPR-01); the CSV text export guards against formula injection (FR-TEXT-05). |
| 1.5 | 2026-10-14 | Decisions taken while writing the implementation plan (`IMPLEMENTATION_PLAN.md`, notes N1–N15), and fixes from a review of those decisions. **Tenancy:** only an `owner` may grant the workspace `owner` role or demote or remove an owner, tested by a new FR-TEN-03 AC4 (§5.6). Before v1 adds ownership transfer, a sole owner hands over by promoting another member, and a new FR-GDPR-02 AC4 covers the refusal. **Data:** criteria that need two schema versions, now listed in full, are verified against a test-only synthetic version numbered one above the newest real version, with fixtures outside the published `/schema` tree (FR-DATA-03, §6.4). The authoring export reserves an `annotations` section from its first version. A server that cannot import a section's content refuses the archive instead of dropping it (FR-DATA-01 AC12), and FR-EDIT-12 AC3 adds annotation export and import. **Presentation:** `/changelog` is generated from repository release notes from the MVP onward, with a new FR-PUB-01 AC5, and FR-PUB-09 now adds only the feed. Security releases are announced in the changelog, and in the feed from v1 (NFR-SEC-17). **Operations:** before the first release, the upgrade test seeds from the main branch's migrations (FR-ADMIN-04 AC2). A limit whose enforcing requirement is in a later phase is inert until then (FR-ENT-01 AC1). **Stack:** pnpm for JS workspaces (§10.9, §9.9), and `pnpm audit` replaces `npm audit` (NFR-SEC-16). **Errata:** J4 cites FR-SNAP-01 for the publish dialog and FR-SNAP-02 instead of FR-SNAP-05 for the list, and its version step now follows the patch-bump proposal of §7.3; §1.4 lists FR-API-01…05 and FR-GODOT-01…11. **Second review of the plan:** an owner whose account deletion is pending no longer counts as an owner, so two owners cannot both delete their accounts and orphan a workspace (FR-GDPR-02 AC4), and FR-TEN-02 AC2 covers demotion as well as removal. Registration is refused until first-run setup completes (FR-ADMIN-02 AC4, FR-AUTH-01). The permission-matrix test covers the operations of the current phase (FR-TEN-03 AC1), and the audit-log case of FR-TEN-04 AC4 starts in v1. The OpenAPI compatibility check compares against the main branch until the first release (FR-API-01 AC3), and merged migrations are immutable (FR-ADMIN-04 AC2). Plan limits are aligned with ADR-010: boards, nodes, and API requests are metered but not limited, and an inert limit is one that no enforcement site checks (FR-ENT-01, FR-ENT-02). The first authoring-format version defines the annotation item shape, and the FR-DATA-01 AC12 fixture switches to a test-only section once annotations import (FR-DATA-01). The synthetic schema version is also kept out of the packaged addon (FR-DATA-03). |
| 1.6 | 2026-10-15 | **Database logins** (plan note N16): the server takes two database URLs, the application's non-superuser login and the superuser that applies migrations. Migrating creates or updates the application login from its URL and grants it the application role, and the server refuses an application login that row-level security would not hold (§5.4, §10.8). **CI:** the database tests run on the Linux runner only, because the Windows and macOS runners cannot run Linux containers (§9.9). |
| 1.7 | 2026-10-15 | **Maintenance login** (plan note N20): the maintenance path's pool logs in as a login of its own, from a third database URL, `STORYCREEP_DATABASE_MAINTENANCE_URL`, which migrating provisions like the application's login and grants `storycreep_maintenance`, and each of its transactions acts as that role through `SET LOCAL ROLE`, because PostgreSQL does not pass `BYPASSRLS` on to a role's members (§5.4, §10.8). |
| 1.8 | 2026-10-16 | **Audit log** (plan note N21): an event that belongs to no workspace, such as a login, is recorded with a null `workspace_id`, which row-level security lets the application add only from a transaction without a workspace (FR-TEN-01 AC1, FR-TEN-07, §5.3). The keyed hash of an unknown login address is HMAC-SHA256 with a random key that migrating generates and keeps in a new cross-workspace table, `instance_key`, so that nothing needs configuring for it (§5.3, §5.4, §9.6). |
| 1.9 | 2026-10-16 | **Instance admin access** (plan note N24): §5.5 let an instance admin act as `owner` of every workspace and project when "mode = self-hosted and instance_admin_access enabled", but defined no such switch. It is the capability `InstanceAdminAccess` (§10.3), off unless `STORYCREEP_INSTANCE_ADMIN_ACCESS=on`, which hosted mode refuses, so that an operator opts in to it and the resolution functions read no mode. |
| 1.10 | 2026-10-16 | **First-run setup** (plan note N25): FR-ADMIN-02 had setup choose the signup policy, which §10.3 resolved once at startup from configuration. The chosen policy is now stored with the instance in a new cross-workspace table, `instance` (§5.3), and `STORYCREEP_SIGNUP` overrides it for as long as it is set, so `Signup` in self-hosted mode is the stored choice unless configured (§10.3, FR-AUTH-01). Completing setup through its route needs a one-time setup code that the server logs while setup is pending, so that whoever first reaches a new instance cannot make themselves its administrator; unattended setup needs none. The setup owner is an instance admin, and the first workspace is the owner's personal workspace. A database that has accounts when it is upgraded counts as set up (FR-ADMIN-02). |
| 1.11 | 2026-10-16 | **Email links** (plan note N26): FR-AUTH-03 said links without SMTP go to instance admins without saying how they are read, and FR-ADMIN-02's SMTP step had no settings to record. A link's token is stored only as a hash, in a new cross-workspace table, `email_token`, so an instance admin takes a new link when one is needed, and a request for an emailed link on an instance without SMTP is refused for every address (FR-AUTH-03). In hosted mode, which always has SMTP, no instance admin takes a link as text, and only the operator's `storycreep reset-password` prints one, as it does in either mode (FR-AUTH-03, FR-ADMIN-06). An account is emailed one link of a kind in 10 minutes at most, while the earlier one still works, and `email_token` records when each link was emailed (§5.3). The SMTP server that setup chooses is stored in the `instance` row, and the configuration's overrides it (§5.3). The data inventory lists email links, which are kept until they expire (§9.6). |
| 1.12 | 2026-10-17 | **Invitations** (plan note N27): FR-TEN-02 left open whether the `closed` signup policy lets an invitation create an account, how someone without an account accepts one, what resending does, what an emailed invitation says, and who sees the member list. Under `closed`, an invitation creates no account, and under `invite` and `open`, registering with an invitation's link accepts it in the same step, answering the same whether or not the address has an account (FR-AUTH-01, FR-TEN-02). A link invitation's link always goes to its admin, and a resent invitation's link to the admin who resends it (FR-AUTH-03). An address has one open invitation of a workspace, resending gives a new link and 14 days more, a workspace emails an address one invitation in 10 minutes at most, and the instance 10 an hour from all workspaces together, skipping the email of an invitation over that limit, in a new rate-limit bucket per mailbox, whose addresses that differ only in a +tag, in how their domain is written, or, at Gmail, in dots, count as one (NFR-SEC-06), an emailed invitation names neither the workspace nor who invites, and removing a member revokes the open invitations that the member made, those whose link the member was last given as text, and those to the member's address (FR-TEN-02). `invite` gains sent_at, email_request, accepted_by, and link_holder, and an emailed invitation's hash is added by the job of the latest request to email it (§5.3). §5.6 gains a row that lets every member with a role in the workspace list the members, and the row of inviting and removing members covers the invitations and the members' email addresses. |
| 1.13 | 2026-10-17 | **Workspace roles** (plan note N28): FR-TEN-02 said what removing a member revokes, but not what changing a member's role does to the invitations that the member made or holds the link of, with which an admin who is demoted, or an owner who is made admin, could still let in someone with the role that they may no longer give. A role change now revokes the open invitations that the member made or was last given the link of as text whose role the new role may not give: every one, for a role that does not manage members, and those as `owner`, for `admin` (FR-TEN-02, §5.3). |
| 1.14 | 2026-10-17 | **Command pipeline** (plan note N30): §5.3 made `applied_command.command_id` a primary key of its own, so that a command ID that a client reused in another project, or that a client of another workspace sent, would collide with a command that its sender cannot see, and the collision would reveal that the ID exists. A command ID is now unique within its project (FR-API-03, §5.3). FR-API-03 did not say what a batch's `expected_rev` is checked against: every one is checked against the entities as they are before the batch, which the client authored it against, so an entity that the batch creates has none to expect. A `revision_conflict` names every stale entity of the batch, and one that no longer exists as such, without a state (§5.7). A project's batches are applied one at a time, under a lock of the project's row, so that its seqs commit in order without a gap, where §5.7 said that the commands of one workspace contend on no lock; the batches of other projects still do not wait for them (§5.7). |
| 1.15 | 2026-10-17 | **Usage metering** (plan note N31): FR-TEN-02 and FR-AUTH-01 said that registering with an invitation's link accepts the invitation in the same step, but not what happens when the invitation's workspace has as many members as its plan, or the instance's cap, allows (FR-ENT-01). Refusing the registration then would tell that the address has no account, because an address that has one is answered as a success, and its account accepts the invitation once it signs in. Registering with an invitation to an address now adds the account without the membership, and answers the same, and the invitation stays open for the account to accept once a member has left; accepting it meanwhile is refused with `limit_exceeded`, as accepting any invitation to a full workspace is. A link invitation registers any address, so one that stayed open so would register account after account, where the `invite` policy lets an invitation register one; registering with its link is refused with `limit_exceeded` while the workspace is full, whatever the address, which tells nothing of whether the address has an account (FR-TEN-02, FR-AUTH-01). |
| 1.16 | 2026-10-18 | **Project lifecycle** (plan note N32): §5.6 did not say which of its rows covers renaming, describing, archiving, and unarchiving a project, restoring one from the workspace's trash, listing the trash, or listing a workspace's projects, which a guest needs to do for the projects granted to them (FR-TEN-04 AC2). Renaming, describing, archiving, and unarchiving now change the project's settings, which owners and admins of the project do (P); restoring and the trash belong to creating and deleting projects, which owners and admins of the workspace do (W); and the list shows each member the projects on which their effective role is not `none` (§5.6). |
| 1.17 | 2026-10-18 | **Project grants** (plan note N33): FR-TEN-04 AC4 said that a `guest` with an `admin` grant receives 403 on every workspace-scoped operation, while §5.5 answers every user whose resolved role is `none`, which a guest's workspace role is, with 404, so that the answer does not tell that the workspace exists. AC4 now says that the guest is refused every such operation, with 404 on the workspace's routes, as §5.5 says, and with 403 on the routes of the granted project itself, which the grant shows to them, and that a `viewer` with such a grant receives 403. Nor did FR-TEN-04 or §5.6 say who may change an owner's grant, which replaces the owner's role on the project as a demotion would: only an `owner` sets or removes one, as only an owner demotes an owner (FR-TEN-03 AC4), and §5.6 says which rows cover the grants (FR-TEN-04, §5.6). |
| 1.18 | 2026-10-18 | **API tokens** (plan note N34): FR-AUTH-04 named API token creation and revocation among the session-only endpoints, but not the listing of tokens, so FR-API-01 AC1 would have had a token list tokens, with a scope that none of the five fits. Listing tokens is session-only too, so that a token neither makes, lists, nor revokes another. |
| 1.19 | 2026-10-18 | **API surface** (plan note N35): FR-API-01 AC1 has every endpoint that is not session-only take an API token with a scope, but none of the five scopes fits creating a workspace, a workspace's settings and usage, the list of its members, creating, deleting, and restoring projects, the trash, the session's own details, signing out, email verification, or the instance-admin area, and the scope table gave no scope the list of workspaces and projects that a client pulling releases browses (FR-GODOT-02). FR-AUTH-04's session-only endpoints now name these, as account, credential, and administration endpoints, and `snapshot:read` lists the token's workspace and its projects and reads a project's name, description, and settings, which are not the draft's content. |
| 1.20 | 2026-10-18 | **Command endpoint** (plan note N36): FR-API-03 did not say what a request of the command endpoint and its answer look like, which rejections an idempotency record remembers, what a batch whose commands were all applied but grouped otherwise is answered with, or where in §10.2 the check runs relative to the project's lock and its archived and trashed states. A command is now `{command_id, type, payload, expected_rev}`, with `expected_rev` keyed by public IDs, and the OpenAPI document describes each type's payload; a single batch is `{"commands": [...]}`, answered with its result or its error, and a list `{"batches": [...]}`, answered with 200 and a result per batch, each batch validated on its own, at most 100 batches and 1,000 commands each. A record is kept of a batch that a client sent, and of no other, applied, or rejected with `revision_conflict`, `limit_exceeded`, or `project_archived`, the refusals that the batch and the project's state decide, and nothing else; the same batch is answered from its record, and any other batch of applied commands with `already_applied`. A batch that an API token sends with a command that FR-AUTH-04 makes session-only, deleting or restoring the project, is rejected with 403 `session_required`, and audited, as the routes that do so are. A command may expect a revision of the batch's own project only. A `revision_conflict` holds each stale entity's state once, in `details.states`, however many commands expect it, rather than with each command's conflict. The check runs under the project's lock, after the trash and before the archived state (FR-API-03, §10.2). `idempotency_record` holds a batch's response once, on its first command's row (§5.3). |
| 1.21 | 2026-10-18 | **Assets** (plan note N37): FR-ASSET-02 AC3 asked the S3 driver's assets for headers that S3 cannot send, while ADR-009 serves them through signed URLs; the headers now apply to what the server serves, and the S3 driver's assets are served from the bucket's origin, which is never the application's (NFR-SEC-10), with the type and the disposition fixed in the signature. FR-ENT-03 had every limit answer 409 `limit_exceeded`, and FR-ASSET-02 AC4 the storage quota 413; the storage limit now answers 413 `storage_limit_exceeded`, with the same details, and FR-ENT-03 AC1 covers both codes. §5.6 had no row for uploading an image, which now needs owner, admin, or editor on the project (P). First-run setup's storage step chooses an S3-compatible bucket, or none, for local disk, and is stored with the instance, which `STORYCREEP_ASSET_STORAGE` overrides, so the self-hosted `BlobDriver` is the one that setup chose (FR-ADMIN-02, §5.3, §10.3). `asset` gains `thumbnail_key`, and has one row per content per project (§5.3). The orphan collection deletes blobs only in a store that the instance's database has claimed with the object `storycreep-owner`, and that neither another database nor a copy of this one's files claims too, whose claim `instance` records (ADR-009, §5.3), and only a day after they were stored, and FR-DATA-05's restore claims the store for the restored database. |
| 1.22 | 2026-10-22 | **Boards and folders** (plan note N38): FR-PROJ-02 left open whether a slug that a board in the trash holds is free, what a board's colour may be, how a folder's children are ordered, and what deleting a folder that holds boards does. A board's slug is now unique among the project's boards, its trash included, so that restoring one never changes it; its colour is none or a name of a fixed palette; a board has an `order`, a key by which it is ordered among the folders and boards of its folder (§5.3); and a folder is deleted only once it holds nothing that is not deleted. §5.6 had no row for folders, which now need owner, admin, or editor on the project (P), whatever they hold, and did not say which row covers the board's other changes, which "Create/rename/archive boards" does. A project's slug is derived from its name when the project is created, and changes only when it is changed itself (§5.3). AC4's reserved device names gain `com0` and `lpt0`, which Microsoft's file-naming rules list too. |
| 1.23 | 2026-10-22 | **Trash** (plan note N39): §5.6 did not say which row covers listing a project's trash, which is now reading project content, while restoring what it holds belongs to the row of its kind. FR-PROJ-06 did not say what becomes of a deleted folder, which goes to the trash too, unlisted, so that the boards there still name it, as N38 decided, and is now purged once its 30 days have passed and it holds nothing. |
| 1.24 | 2026-10-22 | **Rich text** (plan note N40): FR-TEXT-01 and ADR-020 did not name the schema's nodes and marks or its limits, FR-TEXT-02 what a value reference may read or what its format specifier may be, §6 how a document's lists and line breaks ship in its segments, and FR-TEXT-05 what a word is or what the hash is computed over. The nodes and marks are TipTap's, a document holds at most 100,000 characters of text, nests lists at most 5 deep, links only to `http` and `https` URLs and to `mailto` URLs that name one address, and is stored in a canonical form (FR-TEXT-01); a value reference reads a variable or a component's runtime attribute, and its format specifier is a number of digits after the point, from 0 to 6 (FR-TEXT-02), so §5.8.5's text value reference is one such read; segments mark where paragraphs, list items, and line breaks begin (§6.5); and a word is a run of characters between white space with a letter or a number among them, and the hash the SHA-256 of the plain text (FR-TEXT-05). `/schema/rich-text/` publishes the schema, these rules, and their test vectors. |
| 1.25 | 2026-10-23 | **Variables** (plan note N41): FR-VAR-01 said that a key is unique per scope, but not whether a variable in the trash keeps its key, what a default may be, or which of a variable's fields change once it exists; §5.3 gave a variable no place among its folder's children; FR-PROJ-06 did not say what becomes of a board's variables when the board goes to the trash; and §5.6 did not say which row covers a variable's commands. A key is unique among the variables of its scope that are not in the trash, so that a deleted variable's key is free, and restoring the variable is refused while another of its scope has it; a default is a value of the type, an `int` within ±(2^53 − 1), a finite `float`, or a `string` of at most 4,096 characters, and the type's zero value when none is given; a variable's key, type, default, scope, and `reset_on_enter` can each be changed (FR-VAR-01). A variable has an `order` among its folder's children, as a board has (§5.3). A board's variables are in the trash with their board, come back with it, and are purged with it (FR-PROJ-06). A variable's commands belong to "Manage variables, components, component types", and reading variables is reading project content (§5.6). |
| 1.26 | 2026-10-23 | **Components** (plan note N42): FR-COMP-01 did not say what a `text` is, what a value of an attribute may be, whether components hold their values or read their definitions' defaults, what becomes of the values when a definition's default or an `enum`'s options change, what the conversion choice of AC2 is or how values that cannot be converted are reported, or whether a type and a definition can be deleted; FR-COMP-02 did not say among which components a key is unique, how one is derived, whether a component's type can change, or how components are listed and searched; FR-PROJ-06 did not say what becomes of a deleted type or definition; §5.3 gave a component and a definition no place among their siblings, and did not say whether a value has a revision; and §5.6 did not say which row covers them. A project is created with the default types, without definitions; a `text` is a plain string of up to 100,000 characters, never `runtime`, and an `enum` one of 1 to 100 options; each component holds a value of each definition, which adding a definition gives its default, and a change of the default leaves as it is; the conversion is `convert` or `reset`, and a read lists the values that would not convert (FR-COMP-01). A component's key is unique among those not in the trash and derived from its name as stated; its type is fixed (FR-COMP-02). A deleted type or definition goes to the trash unlisted, a type only once its components are there, and restoring a component restores its type (FR-PROJ-06). A component and a definition have an `order`, and a value no `rev` of its own (§5.3). Their commands belong to "Manage variables, components, component types", and reading them is reading project content (§5.6). |
| 1.27 | 2026-10-23 | **Nodes** (plan note N43): FR-EDIT-02 did not say whether a node's type changes, what a title, a position, or a size may be, or which commands change a node; FR-EDIT-05 did not say what a jumper's target may be, or what becomes of it when its node is deleted; FR-EDIT-06 did not say which fields only an element has, what a speaker may be, which palette a node's colour is of, or whether tags that differ in case are one; FR-PROJ-02 did not say how a board's deletion is confirmed; FR-PROJ-06 did not say what becomes of a board's nodes when the board goes to the trash; §5.3 did not say what a node's size is, nor what a board's entry node may be; and §5.6 did not say which row covers a node's commands. A node's type is fixed, its title has at most 200 characters, its position is read as a decimal and kept to 2 decimal places, rounded half away from zero, within ±1,000,000,000, and its size is a width and a height from 1 to 100,000, or none (FR-EDIT-02). A jumper's target is a node of the project, in the trash or not, or the one that it keeps, and stays as it was, dangling, once deleted (FR-EDIT-05). Only an element has a kind, a text, a speaker, a cover, and `is_ending`; a speaker is a component of any type, until the purge deletes it; the palette is the boards'; and tags are compared without regard to case, at most 32 of 1 to 50 characters (FR-EDIT-06). A board's deletion that would leave jumpers on other boards dangling is refused with their list unless confirmed, and its entry node is a node of the board (FR-PROJ-02). A board's nodes are in the trash with it, as its variables are (FR-PROJ-06). The node row of §5.3 says the above, and a node's commands belong to "Edit nodes, connections, text, expressions", a board's entry node to "Create/rename/archive boards" (§5.6). |
| 1.28 | 2026-10-24 | **Connections** (plan note N44): FR-EDIT-03 did not say which nodes a connection may leave or enter, what its order is, what a connection without a label has, or which commands change it; FR-EDIT-02 and FR-PROJ-06 did not say how a node's deletion takes its connections, whether one comes back once the node at its other end is restored later, what becomes of a connection deleted on its own, or where the restoration's report of what it could not reconnect goes; FR-API-03 did not say that a batch's result holds that report; §5.3 did not say what a connection's ends, order, and label may be; and §5.6 did not say which row covers a connection's commands. A connection is of the board of both of its nodes, leaves an element by its port `out`, never a jumper, nor a branch, whose connections leave its outputs, and enters a node of the board of any type; the connections that leave a port are ordered by a key, as a folder's children are; a label is a rich-text document, an empty paragraph for none; and creating, relabelling, reconnecting, reordering, deleting, and restoring one are each one command (FR-EDIT-03). A node's connections are in the trash with it, and come back once neither of their nodes is, and a connection deleted on its own goes to the trash unlisted (FR-EDIT-02, FR-PROJ-06). A batch's result lists, as `not_reconnected`, what refers to what it restored that it could not reconnect, each with what it waits for (FR-API-03, FR-PROJ-06 AC1). The connection row of §5.3 says the above, and a connection's commands belong to "Edit nodes, connections, text, expressions" (§5.6). |
| 1.29 | 2026-10-24 | **Undo and redo** (plan note N45): FR-EDIT-08 did not say how a client gets the inverse of a batch that it sent, which revisions an undo expects, how a user's consecutive undos of one entity pass the check of the revisions that the first of them moves, what a refused undo answers, or what "the project state equals the original" makes of an entity that a command created, whose undo sends it to the trash; FR-API-03 did not say that a batch's result holds its undo; and §5.3 did not say what an operation's inverse holds. A batch's result holds its undo, `undo`, the inverse as the operation log keeps it, each command with the revisions that the batch left of what its command changed of the kinds that it touches, though another command changed it too, or another command of the same command's undo expects it too, and nothing of a command that changed nothing, which the client sends back with `command_id`s of its own, refused whole with `revision_conflict` if any of them has changed since, or, if its own undo would not fit in a request, which `validation_failed` tells with `details.reason` `undo_too_large`, in smaller batches, split anywhere, each of which expects what it writes back, with what it expects of an entity that those before it brought back moved from the revision that the batch left to the one that the last of them that changed it left; the undo's own answer holds the redo; and the client moves what its stacks expect of an entity that its own undo brought back, from the revision that its store held of it once it had every operation before the undone batch, to the entity's new revision (FR-EDIT-08). `undo` is `null` for a batch that cannot be undone, for one `already_applied`, and for one answered again once compaction dropped its operation, a batch whose undo would not fit in a request is rejected, and a batch that unarchives the project, or restores it, applies whatever its other commands, as the undo of one that archived or deleted it with others does, but for a project both archived and in the trash, which needs both (FR-API-03). An undo may still change what the batch did not, as the undo of a board's creation takes to the trash with it the nodes that another user added since, the undo of a deletion brings back the folders, deleted since, that what it restores is in, and the undo of a change of an enum's options gives the default to a value that a component was given since of an option that the undo takes away (FR-EDIT-08). FR-EDIT-08 AC2's equality ignores timestamps and authors too, and lets an entity that the commands created stay in the trash, where its undo sends it. The operation row of §5.3 says what the inverse holds. |
| 1.30 | 2026-10-24 | **Numeric and string semantics** (plan note N46): §5.8.9 did not say which version of Unicode its tables are of, what in the Unicode Character Database they are generated from, or where its files are kept; how a `float` is written with an exponent; what a format specifier rounds, the double or the decimal that `to_string` writes, or how it writes a large value, a value that rounds to zero, or an `int`; or whether an implementation may fuse two `float` operations; and §5.8.3 did not say whether a `float` divided by zero is `division_by_zero` or `float_not_finite`, nor whether a result that underflows is an error. The tables are of Unicode 18.0.0, generated from the simple mappings of `UnicodeData.txt` and the `White_Space` of `PropList.txt`, which `/schema/unicode/ucd/` holds with Unicode's licence, into `/schema/unicode/tables.json`; a `float` with an exponent is written as JavaScript's `String` writes it; a format specifier rounds the decimal that `to_string` writes, half away from zero, and writes it in positional notation, without a sign when it rounds to zero, an `int` as its widened `float`; each `float` operation rounds once, and none is fused; a division by `0.0` is `division_by_zero`; and an underflow is `0.0` or a subnormal, without an error (§5.8.3, §5.8.9). The maintainer chose Unicode 18.0.0, the database's files kept in the repository, and the rounding of the decimal that `to_string` writes. The expression corpus's format is in `/schema/expr-corpus/README.md`. |
| 1.31 | 2026-10-25 | **Expression parser** (plan note N47): §5.8.1 did not say what a number of neither literal's form is, whether a float literal beyond a double's range is an error, which characters are white space and which line breaks end a statement, what a `\uXXXX` may name, or how an error's range is counted; §5.8.2 did not say how terminators repeat, what a node reference literal or a call statement is in the grammar, or which forms a qualified name has; §5.8.6 did not say how deeply parentheses nest, nor when an AST's node count is checked; §5.8.8 did not name each node kind's fields and operators, nor say what the AST keeps of how its source is written; §6.2 did not say how a float nearer 0 than 1e-6 is written, nor which characters of a string are escaped; and §6.5's example wrote a connection's on-traverse script as its statements alone, without the `script` node that §5.8.8 makes a script's AST, nor the source that a runtime error reports (§5.8.7). A number of neither form is `invalid_number`, and a float literal beyond a double's range `float_out_of_range`; white space is a space, a tab, a CR, or an LF, and in a script a line break outside parentheses after an identifier, a literal, or `)` ends a statement; a `\uXXXX` names a character other than NUL, and the escapes of a surrogate pair one character beyond U+FFFF; a compile error's range is counted in code points, and the parser reports the first error that it meets from left to right (§5.8.1). Terminators repeat, `node("nd_…")` is a literal of its own, and a qualified name has one or two parts, three after `cmp`, or one after `global` or `board` (§5.8.2). Parentheses, a group's, a call's, or a node reference's, nest at most 64 deep, the AST depth, and the parser counts an AST's nodes as it reads the tokens that make them, so that the token that makes the 513th is `ast_too_large` (§5.8.6). Each node kind has its fields and its operators their names, after the example of §6.5, and the AST keeps nothing of its source's spelling, in a canonical form of its own (§5.8.8). A float is written as JavaScript's `JSON.stringify` writes it, and a string as Go's `encoding/json` writes it (§6.2). The example writes a script as it writes a condition, its `ast`, a `script`, beside its `source` (§6.5). The parser's codes, the range of each, and the format of its cases are in `/schema/expr-corpus/README.md`. |
| 1.32 | 2026-10-25 | **Name resolution and type checking** (plan note N48): §5.8.3 did not say what `global.x` and `board.x` name when nothing of their scope has `x`, what a bare identifier that names a component is, whether a variable shadows a component in `<component_key>.<attribute_key>`, what a board-scoped variable of another board, an attribute that its component does not have, or a node reference to a node that the project does not have is, how a runtime `enum` attribute is read and written, which near matches an unknown name suggests, which operand a type error names, or how an assignment's operator is typed; §5.8.4 did not give each built-in's types, nor say what a call of an unknown function or of the wrong number of arguments is, where `signal` may be called, what its name may be, or whether a pure call may be a statement; and §5.8.6 did not say how the AST's depth is counted, nor which node each limit that the checker checks is reported at. A name resolves at its expression's board: `global.x` and `board.x` name their scope's variable alone, a bare identifier of a component is `component_not_value`, a variable of the component's key shadows the component, `variable_not_component`, which `cmp.` avoids, another board's variable is `board_variable_out_of_scope`, and an unknown attribute `unknown_attribute`; a node reference is to a node of the project, or `unknown_node`; a runtime `enum` attribute is read as a `string` and assigned only with `=` and a string literal of one of its options, `invalid_enum_value`; and an unknown name or function suggests at most three near matches (§5.8.3). A type error is `type_mismatch` over the operand that does not fit, the right one of a binary operator whose operands do not go together, with its type and the types that its place takes, and `op=` is typed as `op` is (§5.8.3). The built-ins' types are given, a call of an unknown function is `unknown_function` and one of the wrong number of arguments `wrong_argument_count`, `signal` is a script's statement, `condition_must_be_pure` in a condition and `signal_not_statement` elsewhere, its name a string literal of a character or more, `invalid_signal_name`, and a pure call as a statement `invalid_statement` (§5.8.4). The checker checks the AST's depth, its root 1 deep, and the counts of statements, arguments, and signals before it resolves a name, each at the first node beyond it (§5.8.6). Each construct of the MVP is of `ast_version` 1 (FR-EXPR-04), and FR-COMP-03 says how an `enum` attribute is read and written. The maintainer chose that a variable shadows a component of its key, that an `enum` attribute is written only a literal of one of its options, that a pure call is no statement, and that a signal's name is any string literal but the empty one. The rule of near matches, the compile errors' codes and ranges, which comes first, and the format of the corpus's cases of the checker are in `/schema/expr-corpus/README.md`. |
| 1.33 | 2026-10-25 | **Published format types and JSON Schemas** (plan note N49): §6.3 and §6.5 did not give the fields of `project/settings.json`, `project/component_types.json`, and `project/components.json`, nor say whether a component's attributes that are not runtime, and its description, are published, whether an element's empty text, a connection's empty label, an empty title, or no tags are written, whether a node's or a snapshot's variant takes another's keys, or where the schemas are; §6.5's manifest wrote its hashes, and §8.5's save state its IDs, cut short, which no schema takes; and §8.5 did not say what a cursor's phase may be, whether a state saved before the flow starts has a cursor, or how a state's integers are read once a game read them back as floats. §6.5 gives the three project files' examples: the settings hold the entry and the signals that scripts emit, a component holds a value of every attribute of its type, runtime or not, while its description is in the authoring export alone, and an image is an asset's ID, whose file is under `assets/`. An empty text, label, or title and no tags are left out, every object may hold a key that its schema does not define, of any value but `null`, and a node's or a snapshot's variant takes no key that another defines, so that a field that one has is added to another only with a new `schemaVersion` (§6.5). The examples' hashes and IDs are written in full, and every JSON example of §6.5 and §8.5 is one of the schemas' examples. A cursor's phase is `awaiting_choice` or `ended`, a state saved before `start()` has none, and a state's integers are read as integers when they are integral (§8.5). The maintainer chose that a component's static attributes are published and its description is not. The schemas are in `/schema/published/v1/` and `/schema/save-state/v1/`, whose READMEs give each file's fields and what a consumer checks beyond them. |
| 1.34 | 2026-10-25 | **Reference evaluator, flow semantics, and conformance suite** (plan note N50): §5.8.5 did not say how an element's choices are built or when, what `can_advance()` is, how the flow goes on from a branch, whether the game waits at one, or what a branch whose picked output no connection leaves, or whose connections' conditions are all false, is; what a jumper without a target, which a draft may have, does to the flow; what `start()` of a board alone or of nothing starts at, whether `goto()` runs the on-exit of a node that the flow ended at, what `reset()` resets, or whether `load_state()` builds a cursor's choices again; what a call of a node that the snapshot does not have, a choice that is not among the current ones, or an advance where none is possible is; what strict mode's halt does to the state, or what ends it; how a node's text shows its values; or which events the conformance suite observes. §5.8.3 put no bound on a string that `+` builds, so that a script of 64 statements could build one of 2^64 times its length; §5.8.4 did not say what `clamp` is when `lo > hi`; §5.8.6 did not say what a step is, nor what an evaluation beyond the budget yields; and §8.6 did not say what a scenario is made of. Choices are the connections that leave an element's `out` whose conditions hold, built at arrival and by `load_state()`, and an ending has none; `can_advance()` is one connection without a condition. A branch never awaits a choice: it goes on by the first connection of its picked output whose condition holds, evaluating no condition after it, and ends as a `dead_end` or with `no_choices` otherwise, and a call passes through at most 100 branches before `flow_loop` ends it. A destination is resolved first, a `reset()`'s entry before it sets any value, and a jumper without a target is `jumper_broken`, ending the flow at the node that it leaves, and moving it nowhere when `start()` or `goto()` names it, or `reset()` would start at it, which then sets no value. `start()`, `goto()`, `reset()`, and `load_state()` are specified, with `unknown_node`, of a `reset()` of a project without an entry too, `invalid_choice`, and `cannot_advance`, each of which does nothing. The maintainer chose that a strict halt comes once the call that reported the error has run as in non-strict mode, so that the state is the same in both, and lasts until `start()`, `reset()`, or `load_state()`, `flow_halted` refusing the rest, and that a branch passes through rather than awaits a choice. A string result beyond 4,096 characters is `string_too_long` and yields `""` (§5.8.3, §5.8.9); `clamp` is `min(max(x, lo), hi)`; a step is each node that the evaluator reaches, and beyond 10,000 `step_budget_exceeded` ends the evaluation, a condition `false`; §5.8.7 lists the runtime errors; `node_ready` comes when the flow comes to rest at a node (§8.4.3); and §8.6 describes a suite as a snapshot and its scenarios, whose format `/schema/conformance/README.md` gives. |
| 1.35 | 2026-10-28 | **Expressions on content** (plan note N51): FR-EXPR-03 did not say which fields hold an expression, how long a source may be, when a source is compiled, against what, or what becomes of an expression when what it names changes, nor whether its compilation changes its owner; FR-EDIT-04 did not say how an output's kind relates to its place, when a branch may have an `else`, what a new branch has, which commands change an output, or how its removal is confirmed; FR-EDIT-03 did not say which port a connection leaves a branch by, which command changes its condition and on-traverse script, or what becomes of the connections of an output in the trash; FR-EDIT-02 did not say which nodes have scripts, or whether a duplicate copies them and a branch's outputs; and §5.3 named expressions by their IDs on their owners, which a purge of the owner would leave behind. An expression is a field's condition or script, its source of at most 16,384 characters, compiled once every command of its batch has applied, kept marked invalid when it does not compile, and compiled again whenever what its source names changes, so that it is always what its source compiles to, and a change of it changes its owner's revision; until FR-VAR-03's rewrite lands, a renamed key no longer compiles (FR-EXPR-03). A branch's conditional outputs are ordered by a key and take the kind of their place, the first the `if`, the `else` comes after them, only while one exists, a new branch has none, and an output's deletion takes its connections to the trash with it and needs confirmation while any leaves it, `branch_output_connected` (FR-EDIT-04). A connection leaves a branch by an output, and its condition and on-traverse script change with its label (FR-EDIT-03). An element and a branch have scripts, a jumper none, and a duplicate copies them but no outputs (FR-EDIT-02). An expression names its owner, whose foreign key deletes it, and a connection the output that it leaves (§5.3), and a branch's outputs belong to "Edit nodes, connections, text, expressions" (§5.6). The maintainer chose that an output's kind follows its place, that a new branch has no outputs, that a source has at most 16,384 characters, and that a duplicate copies no outputs. |
| 1.36 | 2026-10-29 | **Expressions of a board in the trash** (plan note N51): FR-EXPR-03 compiled an expression of a board in the trash against what the project's expressions can name, which holds none of the board's variables and nodes, so that a board's deletion compiled again every expression of the board that named them, marked it invalid, and changed its owner, and the board's restoration did all of it again: some 2,000 revisions and 370 ms for a board of 2,000 nodes. An expression of a board in the trash is compiled as it would be once the board is restored, against the board's own variables and nodes that are in the trash with it too, which no other board's expression names, so that a board's deletion and its restoration change none of the expressions that it holds (FR-EXPR-03). |
| 1.37 | 2026-10-29 | **Expression names** (plan note N51): a batch found the expressions that name what it changed by comparing each expression's refs with each UUID that it changed, once it changed more than a few, which took a board's deletion of 2,000 nodes in a project of 16,000 expressions 90 ms. §5.3 adds `expression_name`, a row of each UUID and each key that an expression names, by whose indexes a batch finds those expressions in under 1 ms, however many things it changed. No requirement changes. |
| 1.38 | 2026-10-30 | **Fixtures and server benchmarks** (plan note N52): NFR-Q-06 named the `small`, `medium`, and `large` fixtures, but not `dense`, with which §9.1 tests the documented scale, nor what "deterministically" covers; §9.1 counted no variables of `small` and `dense`, and ran the server's benchmarks "on fixed hardware", which GitHub's hosted runners, whose machines vary from job to job, are not. NFR-Q-06 generates all four, through the command pipeline, with the same batches for a seed on every platform; §9.1 gives `small` 30 variables and `dense` the 300 of `medium`, and has CI measure a change and its base on one runner, in turn, so that both are measured on the same hardware, failing the build on a regression of more than 20% of a time metric that a significance test finds beyond the runner's noise, and each benchmark checks its target in the same run. |
| 1.39 | 2026-10-30 | **Usage index** (plan note N53): FR-DEP-01 counted a text reference among the sites of the index, but not which texts hold one, how an assignment that updates its target counts, what an expression that does not compile names, or how a usage list is paged; §5.3's `expression_ref` had an expression as its only site, and no target for a mention, which FR-TEXT-03 counts as a usage; and FR-COMP-04 did not say how a component's speakers, mentions, reads, and writes are listed. §5.3 gives `expression_ref` the text of a node, a connection, or a component as a site, and `component` as a target; FR-DEP-01 names the texts, the node of a connection's and an output's site, counts an update as a read and a write and an expression that does not compile as naming nothing, and lists one access a request, cursor-paged, without the sites in the trash; FR-COMP-04 lists speakers, mentions, reads, and writes apart, likewise. |
| 1.40 | 2026-10-30 | **Safe rename and guarded deletion** (plan note N54): FR-VAR-03 asked for a preview that lists a rename's qualified rewrites separately, but not its shape, which expressions a rename rewrites, what the undo of a rename gives back of a name that the rename shortened, or what becomes of a source that the rename would make too long; FR-VAR-04 and FR-COMP-04 blocked the deletion of what has usages, but not as of when a batch counts them, what the refusal holds, when "delete anyway" needs a role that can publish, or what the undo of a creation that made something use the entity does. FR-VAR-03 rewrites every expression, those in the trash among them, names the previews of a variable's rename and of a component's change of key, one list a request, cursor-paged, which mark a site that the rename would make too long, keeps the comments between a name's parts, has the undo write back the exact sources where they are as the rename left them, those that the rename made name what they did not without rewriting them among them, and rewrite the others, and refuses a rename that would make a source too long; FR-VAR-04 counts the usages as the batch stands when the deletion applies, answers 409 `variable_in_use` with the counts and the first 100 usages, holds `force` to a role that may publish where it overrides usages, and says that a forced deletion leaves the bare key of a board's variable that shadowed a global naming the global, as the undo of the variable's creation needs (AC2); FR-COMP-04 answers 409 `component_in_use` alike, but for the component's own description; FR-EXPR-03 no longer says that a source that names a renamed key stops compiling, which held only until FR-VAR-03's rewrite; §5.6 adds a forced deletion to "Publish a snapshot". |
| 1.41 | 2026-10-30 | **Validation engine** (plan note N55): FR-DEP-03 listed the rules, but not which references `ref_dangling` covers, where the flow starts for `node_unreachable`, and by which connections it goes on, what makes a text empty, two labels identical, or two conditions overlapping, which reads and writes the variables' rules count, what `port_unconnected` makes of a choice, which always leads somewhere, how a finding addresses its entity, how a client gets the report, or what a mute is, who may mute, and how it is undone; FR-EDIT-03 had validation flag self-connections and parallel connections, which FR-DEP-03 had no code for. FR-DEP-03 says each of them, a text's reference to what its board's expressions do not read among those of `ref_dangling`, adds `connection_self` and `connection_parallel`, names the report's route, which is one document rather than a paged list, so that every finding is of one state of the draft, and has a mute silence one warning's or info's code on one entity, as a part of the entity, by two commands that undo each other; §5.3 adds `validation_mute`, and §5.6 puts muting under "Edit nodes, connections, text, expressions". |
| 1.42 | 2026-10-31 | **Dependency graph** (plan note N56): FR-DEP-02 named the edges' kinds, what inspecting an edge shows, the filters, and a board's badge, but not which content an edge is of, whether a dependency within one board is an edge, what a variable written and read at several sites contributes, what a badge counts, how a client reads the graph and an edge's contributions, or how the filters combine. FR-DEP-02 reads the edges of the content outside the trash, joins no board to itself, has an edge of a variable or an attribute contribute each triple of it, a site that writes it, and a site that reads it, and a badge count the other boards, each once, whatever the kinds of the edges; it names the graph's route, which answers with one document rather than a paged list, so that its edges and counts are of one state of the draft, and the route of an edge's contributions, cursor-paged, and has the filters, a component and an attribute's definition among them, each keep the contributions that it names. |
| 1.43 | 2026-10-31 | **Project search** (plan note N57): FR-PROJ-03 listed what the search reads, but not what a component's attributes contribute, whether a text's value references and mentions are its words, how a query's words match a document's, in which order the results come, how the type filter and the pages work, what a result holds, how the index is kept, or what a user who may not read the project receives. FR-PROJ-03 reads a document of each node, connection, variable, and component, a component's values of text among them, as far as the body's first 100,000 characters, searches a text as its author wrote it, without what its value references show or its mentions name, compares words without regard to case or diacritics, each word of a query starting a word of a document, orders the results by how well they match, a title's match first, filters them by one kind, pages them, names the route, has each result name its board and node and mark the query's matches in its title and in a snippet of its body's first 10,000 characters, writes the documents in the command's transaction, with a maintenance job for those that are missing, and answers a user who may not read the project as for a project that does not exist; §5.3 adds `search_entry` and `search_state`. |
| 1.44 | 2026-11-01 | **Clipboard** (plan note N58): FR-EDIT-07 asked for a documented, versioned clipboard, a paste that gives new IDs, keeps the references that resolve, and reports the others with an offer to create them, but not what a clipboard holds, how a client gets one, what a reference resolves to, what becomes of one that resolves to nothing, how a client creates what is missing, or how a paste is undone. FR-EDIT-07 says what a clipboard holds, a declaration of what its content names among it, that it names its format and its version, with a JSON Schema of each version, names the routes of a copy, which refuses a clipboard that a paste could not take, with its new IDs, and of the report, which lists what a client creates once for each, an attribute definition with the type that lacks it, a command that pastes, whose new IDs the client makes, and whose undo deletes what it created as one command, how a variable, a component, and an attribute definition, of each component apart, resolve, by the same entity where the board reaches it and else by its key and scope, what type the report gives a component that resolves to nothing, what a text, an expression, a speaker, a jumper's target, and a cover become, and that a client creates what the report lists in the batch of the paste, before it; FR-EDIT-02 adds the deletion and the restoration of a selection of nodes as one command each, and §5.6 puts a copy and the report under reading project content, and a paste under "Edit nodes, connections, text, expressions". |
| 1.45 | 2026-11-01 | **Real-time channel** (plan note N59): FR-RT-01 asked for a WebSocket at `/api/v1/ws`, authenticated by the session cookie or a token, with subscriptions to the projects that the actor can read, resumed with `since` or answered with `resync_required`, and heartbeats, and FR-RT-02 for a fanout of `(project, seq)` with `LISTEN/NOTIFY`, but neither said what the socket's messages are, when `resync_required` is sent, what a refusal looks like, whether a subscriber's credential and access are checked again, what bounds a socket, how an operation whose notification was lost reaches its subscribers, or how a page of another site is kept from a browser's session. FR-RT-01 says the messages, with their JSON Schema, how a subscription is answered, when it is told to reload the project, that a refusal is `not_found` for a project that does not exist and one that cannot be read alike, that the credential and the access are checked before each page of operations, with `unsubscribed` and the close code 4001, the bounds of a socket, of its subscriptions, and of a user's sockets, the heartbeat, and the refusals of an upgrade from another origin with the cookie, with `csrf_failed`, and of a request that does not upgrade, with the new code `upgrade_required`; FR-RT-02 says the notification's payload, and that each process's hub reads the log as each subscriber, and the subscribed projects' seqs once it listens again and every 30 seconds; §10.2 names the channel that the pipeline notifies on, and the payload. |
| 1.46 | 2026-11-01 | **Web app foundation** (plan note N60): §10.6 named the web app's stack and its tests, FR-API-02 AC2 asked that the app compile against generated types with no hand-written request or response, FR-EDIT-09 AC2 for a static check that no CSS `:hover` rule is the sole trigger for an affordance, NFR-SEC-09 for nonces where inline is unavoidable, NFR-OBS-06 for a local error console with copyable details, and NFR-A11Y-08 for axe on every page and dialog, but none said where the app's build goes or how the binary serves it, which paths the app's router answers, how a nonce reaches the app, what the hover check reads and refuses, what keeps the app's requests to the generated client, what the console records, keeps, and copies, or which browsers and profiles the tests run in. §10.6 says where the tokens and the build are, that a binary embeds the build with the `webdist` tag, as the image does, which paths get the entry page, and which files are cached, and which browsers the tests run in, and on which tablet; FR-EDIT-09 that the check reads the built CSS and refuses a hover rule that sets anything but colours, decoration, shadows, and the cursor; FR-API-02 that a lint rule refuses the browser's requests around the client; NFR-SEC-09 that the entry page has a nonce in each response, in `script-src` and `style-src`; NFR-OBS-06 what the console records and copies; NFR-A11Y-08 which rules axe runs, and where; and §10.9 names Vite 8, which the app is built with. |
| 1.47 | 2026-11-02 | **Auth and account screens** (plan note N61): FR-I18N-02 asked that the user's locale preference come first and apply without a reload, but no route read or saved it; FR-ADMIN-02 asked for a setup flow, FR-AUTH-01 for a signup policy, and NFR-SEC-15 for a loud warning over plain HTTP on non-loopback addresses, but nothing told a page before anyone signed in whether setup was pending or who could register, nor how the warning tells such an address. FR-I18N-02 says that the account keeps the preference, a locale with a catalog, which `/api/v1/auth/account` reads and sets, and that saving it shows the page in it without a reload; FR-ADMIN-02 and FR-AUTH-01 that `GET /api/v1/instance` says whether setup is pending and which policy applies, so that every page leads to setup while it is pending, and a page offers registration only where anyone may register; FR-AUTH-04 that the account's API tokens screen makes them, of a workspace or of one of its projects, and shows the secret once; and NFR-SEC-15 that every page of the web app shows the warning when it is served over plain HTTP from a host that is not a loopback address. |
| 1.48 | 2026-11-14 | **Writing statistics** (plan note N76): FR-TEXT-06 asked for word and character counts per node, board, and project, and counts of nodes, choices, and conditions, updated within 1 s of an edit without a full project rescan, but not which texts they count, what a character is, which connections are choices, what a node's counts hold, or where they are counted, though FR-TEXT-05 AC3 asks that the text export's word totals match them and `/schema/rich-text/` that two counts that must agree come from one implementation. FR-TEXT-06 says that they count each element's text and each connection's label, words as the export counts them and characters as the code points of what the author wrote, a node's of its text and its connections' labels, a choice a connection that leaves an element that is not an ending, and a condition a connection's or an output's that is written, of what is not in the trash, and that the server counts each text once as its batch applies, into `text_statistic` (§5.3), which a job fills for older content (FR-JOBS-01), and adds them up on a read, of `GET /api/v1/projects/{id}/statistics` and of a node's. |
| 1.49 | 2026-11-14 | **Validation panel and dependency view** (plan note N77): FR-DEP-03 AC3 asked that each finding open the right editor on click, and gave each the board and the node that a client opens it by, but nothing that names them, so that a client could say "This element has no text" without saying which element, short of reading every board's nodes. FR-DEP-03 says that each finding names its board and its node, by the board's name and the node's title. |
| 1.50 | 2026-11-15 | **Play mode's inspector** (plan note N79): journey J3 has the option that a toggle in play mode's inspector makes true appear at once, but §5.8.5 said that a value that the inspector changes while the flow awaits a choice changes no choice, as `set_variable()` changes none, until the next node's choices read it. §5.8.5 says that `set_variable()` changes no choice, and that play mode's inspector, once it sets a value while strict mode has not halted the flow, builds the current choices again as `load_state()` builds them, so that a choice whose condition the value makes true is offered at once, as J3 has it. |
| 1.51 | 2026-11-15 | **Saved play states** (plan note N80): FR-PLAY-05 asked for named states saved per project, stored on the server, scoped to the project, visible to the workspace, which load with a report of dropped values, but said neither what a state holds, who may save and delete one, whether its changes are undone, where a deleted one goes, nor what loading a state saved before the draft changed does with what changed. FR-PLAY-05 says that a play state holds a save state (§8.5) and the names of its values, that every member lists and loads them and an owner, an admin, or an editor changes them by commands of the undo, that loading one reads it onto the draft as it is by §8.5's rules, which play mode says, and that Reset and Restart load it again; §5.3's `play_state` row its columns; §5.6 the row that its commands belong to; and FR-PROJ-06 that a deleted one is in the trash, unlisted. |
| 1.52 | 2026-11-16 | **Threaded comments** (plan note N81): FR-COMMENT-01 asked for comments on nodes, connections, boards, and variables, with replies, edit, delete of one's own, and resolve and unresolve, indicators on the canvas, and a project-level list filtered by status, author, and board, which a commenter creates and resolves, which go to the trash and come back with their node, and which published snapshots and game exports leave out, and FR-PROJ-03 that the search finds them, but neither said how deep a thread is, who may edit or delete another member's comment, what deleting a thread's first comment that has replies leaves, where a deleted comment goes, what a comment's body may hold, whether its changes are steps of the page's undo, what reads them, nor what the search shows of one. FR-COMMENT-01 says that a thread is a first comment on its target and its replies, one level deep, resolved as its first comment holds it, that anyone who comments starts, answers, and resolves any thread but only a comment's author edits, deletes, and restores it (403 `author_required`), that a deleted first comment of a thread with replies is shown as deleted, that a deleted comment is in the trash, unlisted, and a thread there with its target, that a body is rich text of formatting and links alone, of at most 10,000 characters, whose commands each have an undo though the page's history holds none of them, which routes read them, and where the web app shows them; FR-PROJ-03 that a comment is a kind of document of the search, of its text, whose result names its thread's target; §5.3 the `comment` row's columns and `search_entry`'s kinds; §5.6 that a comment's own author alone edits and deletes it; FR-PROJ-06 that a deleted comment is in the trash, unlisted; and FR-EDIT-08 that a comment's commands are no steps of the client's undo. |
| 1.53 | 2026-11-19 | **Mentions and notification centre** (plan note N82): FR-COMMENT-02 asked that `@member` mentions produce in-app notifications delivered over the real-time channel and a notification centre with read state, that a mention of a user without the project's access be refused with an explanation (AC1), and that notifications appear in the mentioned user's other open sessions within 2 s (AC2), and FR-COMMENT-01 left `@` in a comment to the mentions of members, but neither said what a mention is in a comment's body, which other texts may hold one, who may be mentioned, how many, what of a mention notifies whom, whether the centre is a workspace's or the account's, what becomes of a notification as its comment is edited, deleted, or in the trash with its target, or as its recipient loses the project's access, which routes read and mark the notifications, who may call them, nor what the real-time channel sends a session. FR-COMMENT-02 says that a mention is the rich-text node `memberMention`, of a user's ID alone, which no derivation of the text reads and only a comment's body holds, that a comment mentions at most 50 members, each a user who reads the project, of any role, a guest with a grant too, whose account is active, and refuses anyone else with 422 `mention_no_access`, which names nobody, an edit only those whom it mentions anew, which routes list the members whom a comment may mention and each comment's mentions, that a comment notifies each member whom it first mentions but its author, once, that a notification is hidden while its comment is not shown, its project is in the trash, or its recipient cannot read the project, and back as it was, read or not, and kept once the mention is edited out, that the centre is the account's, across its workspaces, of session-only routes that list, count, and mark its notifications read, that each change of them sends `{"type": "notifications"}` to the account's sessions' sockets, and where the web app offers members and shows the centre; FR-COMMENT-01 that a comment's body holds mentions of members, and may be one alone; FR-TEXT-01 that only a comment's body holds a `memberMention`, which no segment, plain text, preview, or count reads; FR-TEXT-03 that `@` in a comment mentions a member; FR-AUTH-04 that the account's notifications are session-only; FR-RT-01 that a socket of a session is sent `notifications`, and a token's none; FR-GDPR-02 what becomes of a deleted account's notifications and of the mentions of it; §5.2 the prefix `ntf_`; §5.3 the `notification` row and the `comment` row's body; §5.4 that the centre lists the account's memberships through the context bootstrap; and §5.6 that listing the members whom a project's comments may mention is reading project content, and that an account's notifications are its own. |
| 1.54 | 2026-11-19 | **Deterministic serializer** (plan note N83): §6.2 and FR-SNAP-03 asked that a snapshot's files be the same bytes for the same content, §7.3 that a build compute an overall content hash, FR-SNAP-01 AC2 that publishing unchanged content twice give the same one, and FR-EXPR-03 AC1 that published JSON hold no expression that failed to compile, while §7.8 accepted that a draft pull brings in half-finished work, but none said what the content hash is a hash of, nor what a draft's files hold of what no release may, as an expression that does not compile or a reference to what is in the trash. §7.3 says that the content hash is the SHA-256 of a line of each content file's path and hash, in the order of their paths, and so of nothing of the manifest's `generator` and `snapshot` blocks; §7.8 that a draft's files stand in for what no release may hold as play mode does, a condition that does not compile as `false` beside its source, a script that does not compile left out, and a dangling reference, speaker, target, entry, or connection left out; and FR-EXPR-03 that a release holds no expression that failed to compile, which its build refuses, and that a draft's export stands in for one. |
| 1.55 | 2026-11-19 | **Schema versioning and migrations** (plan note N84): FR-DATA-03 asked for forward migrations of stored content, down-rendering to the previous version, a migration log stored with the project, and a fixture project for each version; FR-SYNC-01 and FR-SYNC-07 asked that the server declare its supported range and that a runtime refuse data outside its own range. None said where the server declares the range, what a migration reports or where its log is kept, or when a runtime refuses another version. §6.4 now says that the server declares the versions it reads at `/version`, as `published_schema`, and that a release declares real versions alone, every one until its support window ends. A runtime refuses a manifest outside its range as `schema_unsupported` before anything else of it, a newer `astVersion` included, but the rules of JSON that every version's files keep. A migration runs one version at a time, and each step reports every value that the next version cannot hold, which the project's migration log stores once per snapshot and step, in the transaction that stores what the migration wrote. A renderer names each construct that the older version cannot express. Whatever a migration or a renderer takes and returns validates against its version, and a version's fixture never changes once another version supersedes it. |
| 1.56 | 2026-11-20 | **Snapshot publish and build** (plan note N85): FR-SNAP-01, FR-DEP-04, and §7.3 asked for a publish request with a pre-check, acknowledged warnings, and `acknowledged_seq`, a build job of one `REPEATABLE READ` view that re-validates, serialises, and validates against the schema, immutability through a trigger and revoked grants, a version index that excludes `failed` rows, and a proposed patch bump, but FR-DEP-04 AC1 asked for 409 `validation_failed`, which is the 422 of a request body that is not valid, and none said how a warning is acknowledged, whether a muted warning needs it, what a version may be, how long a note is, what becomes of a build that fails itself, or what is proposed for a first release. FR-DEP-04 AC1 now answers 409 `publish_blocked`; §7.3 says that a warning that is neither muted nor acknowledged is answered with 409 `warnings_unacknowledged`, that an acknowledgement names a warning as the report does, that a muted warning needs none, since its mute is the recorded decision to publish with it, that a version that is not newer is answered with 409 `version_not_newer`, that a build that fails itself fails the snapshot with `build_failed`, and that a first release is proposed `0.1.0`; FR-SNAP-01 says that each number of a version is from 0 to 999,999,999 without a leading zero, and that a note has 1 to 2,000 characters, not all of them blank; §7.3 says that the snapshot keeps the acknowledgements of the warnings of the draft that the pre-check validated; and §5.3's `snapshot` row gains acknowledged_warnings and built_at, and `snapshot_file` keeps its bytes in the database. |
| 1.57 | 2026-11-20 | **Snapshot list and exports** (plan note N86): FR-SNAP-02 asked for a list of a project's snapshots with metadata and status, and a zip download of the published layout; FR-SYNC-01 for an export at a requested schema version, as a zip or individually addressable files, with 409 and the supported range for a version that the server does not read, and a draft export always marked as draft; and §7.5 checked for a newer release with `?limit=1`, which a building or failed snapshot that is the newest would answer. None said in which order the list is, whether it filters by status, who the publisher is shown as, what the zip holds and in which order, what answers an export of a snapshot that is not ready, or one at an older version that cannot express the content, as the maintainer chose: FR-SNAP-02 now lists the snapshots newest first, by their IDs, with a `status` filter and the publisher's display name as it is now, and §7.5's check reads `?status=ready&limit=1`; FR-SYNC-01 serves a zip alone, of the files at their paths, in the order of their paths, without directories, with one fixed modification time, the stored bytes at the snapshot's own version, and a rendering that validates at another, which records nothing in the migration log; a snapshot that is building or failed is answered with 409 `snapshot_not_ready`, an older version that cannot express the content with 409 `schema_unrepresentable`, which §6.4 names too, and an unsupported one with 409 `schema_unsupported` and `min` and `max`; and the draft's export takes `schema` and stands in for what no release may hold. |
| 1.58 | 2026-11-20 | **Entity diff and diff endpoint** (plan note N87): FR-SNAP-04 and §7.4 asked for a diff of two snapshots, or of a snapshot and the draft, of added, removed, modified, moved, and cosmetic entities, with before and after values, word-level text diffs, an expression flag, board grouping, and summary counts, in one documented structure that the web UI and the Godot addon share, specified by a corpus; FR-SYNC-02 for `POST /projects/{id}/diff` with truncation that keeps the counts. None said which fields each kind of entity is compared by, how values are compared, what an added or removed entity carries, what the word-level diff's words are, which entities may be moved, how the changes are ordered and grouped, what the summary counts, what the endpoint truncates, or what it answers a snapshot that is not ready. The maintainer chose that an added or removed entity is named by what identifies it alone, and that the endpoint lists at most `limit` changes, 1,000 by default and up to 5,000, and 8 MiB. §7.4 now says what is compared and classified, with a variable's board change a modification, a branch output never moved, and an example of the structure as the schema has it; FR-SNAP-04 points to `/schema/diff-corpus/README.md`, which specifies the diff whole, its word-level diff among it; and FR-SYNC-02 says which snapshots may be compared, at which version, with which scopes, refusals, truncation, and rate limit. |
| 1.59 | 2026-11-21 | **Releases UI** (plan note N88): FR-SNAP-02 asked for a snapshot's content to be viewed read-only in the editor, FR-DEP-04 for an acknowledgement checkbox, and §7.3 for a suggestion of a major version from the diff against the previous release. None said what the read-only view shows, what becomes of an acknowledgement once the warnings change, or which diff the suggestion reads. The maintainer chose a read-only page rather than the canvas: FR-SNAP-02 now says that it reads the release's files alone, lists each board's nodes in the script view's order, and has no control that changes anything, the draft's undo and redo among them; FR-DEP-04 that one checkbox acknowledges the exact set of warnings that it was ticked for, and shows as ticked only while the dialog lists that set; and §7.3 that the suggestion reads the diff of the newest `ready` release into the draft, and is made where it removes an entity or changes a variable's `type`, and not while a newer snapshot is building. |
| 1.60 | 2026-11-22 | **Text export** (plan note N89): FR-TEXT-05 named the export's columns, but not which texts have a row, what a choice's speaker and a body's condition are, what "human-readable" means of a condition, the order of the rows, or the routes. It now says that a row is an element's text or a connection's label, the texts that FR-TEXT-06 counts; that the speaker is a line of dialogue's, so that neither a narration nor a speaker in the trash names one; that the condition is its connection's source as its author wrote it, which reads the same whoever exports it, so that AC2 holds across locales; that the guard of AC4, as the maintainer decided, also covers a line feed at a cell's start, and each `;` and line break within a cell, where a spreadsheet whose list separator is a semicolon starts a new cell; that the rows follow the script view's order, with the nodes that the entry does not reach by ID; that the draft's rows are read from the draft, so that AC3 holds of a reference of what is in the trash; and the two routes, which need `project:read`. |
| 1.61 | 2026-11-22 | **Authoring export** (plan note N90): FR-DATA-01 did not say where a finished archive is kept or for how long, who may download it, whether a second export may run at once, what an archive of a release holds of comments and play states when a release has no draft-only data, or whether assets are included by default. The maintainer chose that an archive of a release holds its files and today's comments and play states about what it still has, the rest being counted in its manifest and README, and that assets are included by default. An archive is kept for 7 days, and only the user who asked for it reads it. A content-only archive names nobody. |
| 1.62 | 2026-11-23 | **Project import** (plan note N91): FR-DATA-01 said that a user who does not exist on the target becomes an imported user, which would show the name of any account of the instance whose ID an archive holds, to anyone who can import. It now keeps only the members of the target workspace, and every other person takes an imported identity. It also says how an import runs: the chunk size, one import on its way per user and workspace, a job that checks the archive whole and writes it in one transaction, its draft through the commands, what an archive of a release and one without assets import as, and that an import and its report are kept for 7 days. |
| 1.63 | 2026-11-24 | **Sample project and project duplication** (plan note N92): FR-PROJ-01 did not say what "all content" of a copy is, how a copy is made, or what becomes of `duplicated_from` once its project is purged, and FR-PROJ-05 did not say where the sample is kept, how one click imports it, or what its deliberate warning is. The maintainer chose that a copy holds the draft and the assets, as a content-only export with assets does, and not the comments, play states, or releases; that it is made in the request, as an import with `remap`, whole or not at all; that the archive is the sample's one source; and that the workspace's page and its empty list offer the sample. FR-PROJ-01 also says that a copy's `duplicated_from` is shown to whoever may read the copy, even to one who may not read its project, and §5.6 that duplicating needs reading the project and creating a project in its workspace. |
| 1.64 | 2026-11-24 | **Workspace export** (plan note N93): FR-DATA-02 did not say how the projects are held in the one archive, whether the trash is exported, whether the audit log needs the plan's `audit_export` feature, how much of the members and the audit log it holds, who reads the archive, or whether a token may ask for one. The maintainer chose that each project is a full authoring export of its draft, nested in the archive, which the project import takes as it is; that the projects in the trash are left out and named in the manifest; that the audit log is always included, as `audit_export` is FR-TEN-08's; and that the members' email addresses and the audit log's IP addresses and user agents are held as recorded, with the notice of personal data. Only the owner who asked for an export reads it, while an owner, for 7 days, and its routes are session-only. §5.6 gains the row of exporting the workspace, an owner's alone, and FR-AUTH-04's list of session-only endpoints the export. |
| 1.65 | 2026-11-25 | **Personal data export** (plan note N94): FR-GDPR-01 did not say how the export is asked for and kept, whether it reaches a workspace that the user has left, which its AC4 needs, or how the inventory of §9.6 is held to what the instance stores, and §9.6 predated the notifications (FR-COMMENT-02) and the imported identities (FR-DATA-01), and did not say what the export leaves out. The maintainer chose that the export reaches everything tied to the user's ID in every workspace, those that they have left and the projects in the trash too, through the maintenance path, which §5.4 now lists, and that §9.6 gains the notifications, without who mentioned the user, and the imported identities that stand for the user, by their workspace's ID; it leaves out the operation log, other people's rows that name the user only as who did something for them, and the requests for exports and imports, and says so. The account's row also records when its password was last set, which the export holds as the credentials' metadata, and §9.6's account row names whether it is an instance admin. FR-GDPR-01 says that the invitations to the user's address are held once it is verified, how an entry about the user names its actor, that only the user reads an export, for 7 days, that its routes are session-only, and that asking for one is audited. |
| 1.66 | 2026-11-26 | **Installable PWA shell** (plan note N95): FR-OFF-01 did not say how the service worker answers a navigation, how a shell that it keeps gets a nonce of its own (NFR-SEC-09), how an open page goes on once the server has a new build, when the page asks for one, where the tool offers to install, or where the link to the TLS documentation leads before the documentation exists, and its AC3 named Lighthouse's PWA checks, which Lighthouse 12 removed. The maintainer chose that the worker answers navigations with the shell that it keeps, before the network, that the header offers to install, that the link leads to the deployment's README until the documentation has the page, and that AC3 is Chromium's own installability check, which Lighthouse's audit ran. FR-OFF-01 says how the worker answers, what it keeps, how a new build waits for the user's reload, and where the tool offers to install. |
| 1.67 | 2026-11-26 | **Pinning projects for offline use** (plan note N97): FR-OFF-02 did not say whose a pin is, what becomes of the automatic pin of the last opened project once another is opened, what "kept current" holds a copy to, how a page that the server does not answer starts, what of a project works offline and what does not, where the storage panel is and what it shows, how the user is told of a copy that the quota refused, or what becomes of the copies once the account signs out. The maintainer chose that a page loaded with no answer from the server starts from the session, the account, and the instance that the device keeps, with the projects that it keeps; that signing out takes the account's copies off the device; that the copy is the project's document, so that the boards, the variables, the components, and play mode work offline while the other pages, node cover images, and saved play states say that they need a connection; and that the automatic pin follows the project opened last, the copy of the one before going once the copy of the one opened last is written, unless the user made it available offline. FR-OFF-02 says how the copies are written, as of one seq in one transaction, how a page starts from them, the storage panel, the header's notice, and the switch over plain HTTP. |
| 1.68 | 2026-11-27 | **Offline editing and sync status** (plan note N98): FR-OFF-03 did not say which batches the device's queue keeps, when a batch that no answer came to is kept, when the queue is sent and by which tab, what becomes of a queued batch that the server refuses before the review queue of FR-OFF-04 exists, what a form that made a kept batch is told, how undo and redo work over the queue offline, which actions are disabled and where their reasons are listed, or what signing out does to the queue, and FR-OFF-06 did not say where the indicator is, what the panel lists, or what its export holds. The maintainer chose that signing out with unsent changes asks first, offers them as JSON, and then takes them off the device, while a session that ended and another account's signing in leave them; that undo offline takes the latest queued change that never reached the server out of the queue, and redo puts it back, while a change that the server already has waits for the connection; that a queued change refused for what it does is kept as needing review, holding every change after it, until the review queue decides; and that a change that no answer came to is queued like one made offline. FR-OFF-03 and FR-OFF-06 say so, and FR-OFF-02 that the queue is no copy's. |
| 1.69 | 2026-11-28 | **Reconnect replay and conflict review** (plan note N99): FR-OFF-04 did not say how a unit's entity set is read, how many units a request carries, what becomes of a unit that a request of several refuses, where the review queue is and what it shows of an entity, what a refusal other than a conflict offers, where keep-theirs records the discarded command in the local history, what becomes of the units held behind an item once it is resolved, or what the server does with `supersedes`, which FR-API-03's form of a command did not take. The maintainer chose that the server accepts `supersedes` on any command and records it with the command in the operation log and the real-time channel's operation, with no other effect; that a discarded change is kept on the device, the latest 100 of a project, listed in the sync panel with a JSON export and a clear, until signing out; that the units held behind an item are replayed once it is resolved, each needing its own decision where the server refuses it; and that a refusal other than a conflict offers send again and discard. FR-OFF-04, FR-OFF-03, and FR-API-03 say so. |
| 1.70 | 2026-11-29 | **Offline play mode, validation, and dependency view** (plan note N100): FR-OFF-05 asked that play mode, validation, and the dependency views run client-side, so that they work offline, but not whether they run so online too, what of the server's report a client can know offline, since a mute is in no entity's body and the report lists only the mutes of the findings that occur now, or what a page that has not read the whole project shows. The maintainer chose that the validation and the dependency view show the server's answers while it answers, and analyse the document themselves only while the browser has no connection or the server does not answer; that the server lists every mute of a project, which the document and the device's copy hold, so that the findings muted offline are the server's exactly; and that the usage lists of variables and components need a connection offline, for now. FR-OFF-05, FR-DEP-03, and FR-OFF-02 say so. |
| 1.71 | 2026-11-30 | **Godot addon scaffold** (plan note N101): FR-GODOT-10 asked that an editor older than the minimum show a warning and disable network actions rather than fail obscurely, but a plugin whose code needs a newer editor than the one that opens it fails to parse there; and §8.7 said that the editor plugin's code is excluded from exported builds without saying how, while Godot's exporter compiles a game's scripts in an export plugin of its own, which runs before an addon's export plugin could leave them out. Every script of the addon now uses nothing newer than the newest minor below the minimum, since an editor's first scan of a project loads them all, and CI opens the addon in that minor; and a game's export preset leaves the editor plugin out with the exclude filter that the addon's documentation gives, which CI checks with an export of the addon's own project. FR-GODOT-10 and §8.7 say so. |
| 1.72 | 2026-11-30 | **Godot connection and tokens** (plan note N102): FR-GODOT-01 asked that the dock show the authenticated user and workspace, but every route that names an account was session-only, so no token could learn whose it is; NFR-SEC-18 asked for an explicit opt-in to plain HTTP to a non-private address without saying whose it is or where it lives, nor which addresses are private; and FR-API-02 named contract fixtures that did not exist. The maintainer chose a route that a token of `snapshot:read` reads, `GET /api/v1/auth/whoami`, of the token's owner and the token itself, and sessions too; an opt-in of each developer for each instance, in their editor settings, so that cloning a game's repository opts no one in; and a CI job that runs the addon's suite on each platform of FR-GODOT-01 AC4. Private addresses are loopback, private, and link-local; the addon resolves a host itself, connects only to the addresses that it checked, and follows no redirect; the API's contract fixtures are exchanges in `schema/api/v1/fixtures`, which a server test holds to the OpenAPI document. FR-AUTH-04, FR-GODOT-01, FR-API-02, §8.3, and NFR-SEC-18 say so. |
| 1.73 | 2026-12-02 | **Releases browser and update checks** (plan note N103): FR-SYNC-03 let the developer have the addon check for updates automatically, and §7.5 named a check on editor focus, but FR-GODOT-01 allowed no request but on the developer's action, and neither said when the check runs, how often, what it shows, or what a failed one does; FR-GODOT-02 asked for the workspaces and projects that the token can access without saying which token lists them, nor how a project listed there becomes the connection's. The maintainer chose a check when the editor opens the project and whenever it regains focus, at most once every 15 minutes, off until the developer turns it on in their editor settings, whose failure stops the automatic checks until the developer checks by hand or the connection changes; a notice in the Releases tab, and one line in the Output panel for each release found; and *Use this project*, which writes the project and its workspace to `connection.json`. The lists are read with the connection's token and a project's releases with that project's own. FR-GODOT-01, FR-GODOT-02, FR-SYNC-03, §7.5, §8.2, and §8.3 say so. |
| 1.74 | 2026-12-03 | **Snapshot cache and local modifications** (plan note N104): FR-SYNC-08 asked for a retention that prunes oldest-first without saying oldest by what, nor of what, nor where *Clear cache* is before the Status tab is built; FR-SYNC-04 asked that an apply over modified files be impossible without a confirmation, and that a backup's path be shown, while the apply is a later plan item's, and did not say which files are listed, what a confirmation covers, or how a backup is named; and §7.5 asked that a downloaded archive be checked without saying what of it. The maintainer chose a retention of each project's releases, those fetched longest ago first, never the pinned one; a confirmation that the apply holds, bound to the files that the user was shown, and a backup that the apply makes before it writes, both built ahead of the apply; and a Status tab, which holds the cache now. A review keeps its release too, and files at the target's paths that the manifest does not record are listed with the modified ones. FR-SYNC-04, FR-SYNC-08, §6.3, §7.5, §7.7, §8.2, and §8.3 say so. |
| 1.75 | 2026-12-03 | **Local diff and the Changes tab** (plan note N105): §8.2 gave the Changes tab a filter of "only errors", which a diff, a list of changes, has none of; FR-GODOT-03 AC2 asked that Apply be disabled until the diff of its target has been displayed, while the apply is a later plan item's, without saying what displayed is; and neither said what the addon's diff compares a game that holds no files yet with, what it shows when the game's files cannot be read, or which `large` snapshots AC4 times, the fixture being built through the server. The maintainer chose only breaking changes, the entities removed and the variables retyped, as the web's publish dialog counts them; a gate that the apply's confirmation holds, built ahead of the apply; a diff that cannot be computed named with its file, with Apply disabled; and a project of the fixture's counts that the addon's tests build. FR-GODOT-03 and §8.2 say so. |
| 1.76 | 2026-12-03 | **Planned apply and its recovery** (plan note N106): §7.5 staged the new files before writing the plan, so a crash while staging, which takes longest, left no plan, and recovery then ran `Validate`, which fails on files changed by hand before the apply, and so blocked an apply that had moved nothing; it named no way to tell a locked file before the swaps start, which files are operations, what a crash after the commit point does when the files do not match the manifest, as after a power loss, what ends the blocking state other than *Repair*, nor when the local version index is written; and §8.2 listed *Apply* among the Releases tab's actions while the Changes tab holds the diff that it needs to have displayed. The maintainer chose *Apply* in the Changes tab, the version index written with the apply, *Retry recovery* alone until plan item 100 adds *Repair*, and the apply on the editor's main thread. §7.5 step 6 now writes the plan before anything is moved or staged, checks for locks by moving each file that the apply moves aside to `.apply/old/` and back, under the plan, stages after, and names the operations and a preflight that refuses an earlier apply's `.apply/`, a link, and a folder in the way, and a read-only file, which Windows renames but does not delete; recovery checks a committed apply's files against the manifest, removes a copy in `.apply/old/` whose original is in place again, as after putting back the files of before the apply, which then ends the blocking state, and an apply removes `.apply/` itself after a step that fails before its plan is verified, and after one that fails later reconciles only the operations that it started; step 7 records the release once the commit point is passed, or where the files are the release's already, in §6.3's index, now `index.jsonl`, one line per release applied, which a record appends and never writes over; and §8.2 moves *Apply* to the Changes tab. |
| 1.77 | 2026-12-04 | **Validate and repair** (plan note N107): FR-GODOT-04 named the checks of *Validate* but not which errors fail it and which only warn, what of the cross-file references it checks, which `schema/published/README.md` gave it whole, an AST's type checks among them, how it reads an export preset, where it runs, nor what *Repair* re-pulls, from where, at which version, with what confirmation, nor what it does with an apply's `.apply/` that waits for its recovery, which may hold the only copy of a file changed by hand or during the apply. The maintainer chose that *Repair* in the blocking state copies `.apply/` to a backup before it removes it, that *Validate* checks the references and agreements across the files that the README now lists for it, leaving the checks within a file and an AST's types to the server and the runtime's loader, and that a pin that cannot be re-pulled, a manifest that cannot be read or the working draft, disables *Repair* with what to do instead. FR-GODOT-04 now says what *Validate* fails and warns of, and what *Repair* does, and §7.5 how it sets `.apply/` aside. |
| 1.78 | 2026-12-04 | **Rollback, draft pulls, and schema negotiation** (plan note N108): §7.5 step 2 had the server answer the addon's range with the version that it renders and the target's `astVersion`, which no route did, while `/version` declared the server's range and every manifest its `astVersion`; FR-SYNC-06 AC2 disabled a `Pin` that no screen had; FR-SYNC-05 asked for the previously pulled versions without saying where they are listed, and neither said what a draft pull fetches, where it is kept, what its confirmation names, nor what *Repair* does with a draft, which plan note N107 left to item 101. The maintainer chose that the addon negotiates from `/version` and checks `astVersion` in the downloaded manifest before anything is kept; that `Pin` is the Status tab's action that writes the policy pin of `connection.json`, which `Validate` fails on, and which the Apply changes dialog warns of; that *Repair* stays disabled for a draft; and that *Roll back to…* is a menu of the Releases tab, of the local version index. FR-SYNC-05, FR-SYNC-06, FR-SYNC-07, and FR-GODOT-04 now say so, with §7.5 steps 2 and 4, §7.6, §7.8, and §8.2. |
| 1.79 | 2026-12-04 | **Runtime loader** (plan note N109): FR-GODOT-05 asked for a runtime that reads a board's file as it is first used, and §6.4 and §7.9 for the load's refusals, but none said which checks a runtime makes of the files that it reads, how `StorycreepProject.load` and `get_board` report a file that does not load, what becomes of a board's file that does not load, which error a file that is not there is, whether the runtime checks a file's hash, as Go's and play mode's loaders do, nor how AC2 is verified without export templates; and `schema/published/README.md` had a runtime's loader check all that a consumer checks beyond the schemas, which a loader that reads a board as it is entered cannot do across boards. The maintainer chose that the runtime checks what it runs on, each file as it reads it, and leaves the rest to `Validate`; that it does not check a file's hash, which `Validate` and a review report, so that a file changed by hand, as by Git's line endings, still loads where it passes the checks; and that AC2 is verified by a game run from a pack and by a runtime that uses nothing that differs between builds. FR-GODOT-05 now says what the loader checks, §5.8.7 names the load's errors, `file_unreadable` among them, §7.9 says when each is reported, and §8.4.1 how `load` and `get_board` report an error, what they return, and that it is read-only. |
| 1.80 | 2026-12-05 | **GDScript evaluator and runtime flow API** (plan note N110): §5.8.5 said what the flow does at a jumper without a target, but not what a runtime that reads a board's file as the flow first needs it does with one that does not load, with a jumper whose target its board does not have, or with a node that `start()` names without its board; §8.4.3 had `choices_changed` emitted whenever the choice set changes and `variable_changed` on any write, which a call changes many times within itself, and named no keys of `runtime_error`'s context; §8.4.4 gave a hidden choice's reason in debug builds only, though FR-GODOT-05 made the runtime alike in every build but strict mode's default; and §8.4.2 named no way to read whether strict mode halted the flow, which the conformance suite observes, nor how `get_attribute` and `set_attribute` address an attribute, or which value `set_variable` takes. The maintainer chose that a board whose file does not load is reported with its load error and treated as a jumper without a target; that `choices_changed` is emitted once at the end of a call whose choices changed, and `variable_changed` and `attribute_changed` of each write that changes a value, but not of `load_state`; that `get_choices_debug()` gives its reasons in every build; and that `load_state()` takes a state of the loaded snapshot until FR-GODOT-07 migrates one of another. FR-GODOT-06 now says how the flow and its expressions run, §5.8.5 what a board that does not load, a jumper that leads nowhere, and a node named without its board do, §8.4.2 `is_halted()` and the attributes' addressing, values, and errors, §8.4.3 when the signals are emitted and what `runtime_error`'s context holds, and §8.4.4 a branch's `kind`, the speaker's `image_path`, a choice's target, and that `hidden_reason` is given in every build; and FR-GODOT-05 that a file's numbers are read as the doubles nearest them, which Godot's JSON alone does not read them as. |
| 1.81 | 2026-12-06 | **Runtime diagnostics** (plan note N111): FR-GODOT-08 asked that runtime errors print once, not per frame, but not what makes two reports one error, with which call they print, or whether a game may turn the printing off; and it did not say which codes the Godot runtime reports, where each one's fallback is documented, or what strict mode halts when a load fails and leaves no flow. The maintainer chose that each error prints with `push_error` in either mode, once for each code at each place for the runtime's life, a place being the error's context but for the value that `type_mismatch` refuses, and that no setting turns the printing off. FR-GODOT-08 now says so, that a runtime prints 100 errors at most and then a notice, that `StorycreepRuntime.ERROR_CODES` lists the codes and the addon's README their fallbacks, and that a failed `load_project()`, or a call before any load, leaves no flow to halt. |
| 1.82 | 2026-12-06 | **Narrative save and load** (plan note N112): §8.5 said how a runtime loads a state whose entities have changed since it was saved, but not how its lists name what they list, whether an `int` read for a `float`, which a state cannot tell from a type changed, is reported, what a cursor of another board, at a jumper, or awaiting a choice where the flow cannot is, what positioning at an entry does, which `cursor_invalid` named no code or field of, where `allow_cross_project` is set, or how a runtime that reads a board's file as the flow first needs it finds the nodes of the visit counts; and FR-GODOT-06 and §8.6 left the Go reference runtime and play mode's engine taking a state of their own snapshot alone, and the conformance suite without the scenarios of another. FR-GODOT-07 now takes a state of any snapshot of the project in every runtime; §8.5 says that the lists name values by IDs, an attribute's as `cmp_…/atr_…`, sorted, that a value that its declaration reads is kept unreported, that a cursor where the flow cannot rest gives way to a start, a board entry, at its board's entry node, the project's, or none, which `cursor_fallback` says, and that one where it can rests there with no choices where none holds, that `allow_cross_project` loads a state by its entities' IDs, which a duplicated project does not keep, and how the Godot runtime finds the visit counts' nodes; §8.4.2 adds `allow_cross_project`; §8.4.3 says what `state_loaded` carries, and that the start of a fallback emits `variable_changed`; and §8.6 that a `load_state` step observes what it could not keep, with the suite `saves`. |
| 1.83 | 2026-12-06 | **Example project** (plan note N113): FR-GODOT-09 asked for a minimal Godot example project that wires the runtime to a dialogue UI with the sample project's exported data, and runs without configuration after cloning, but not whether it is a project of its own or a scene of the addon's, which data of the sample it runs and how that data stays what the server exports, how it saves, or what CI runs of it. FR-GODOT-09 now says that the example is the main scene of the addon's own Godot project, in `godot/example/`, which runs release 1.0.0 of the sample as the addon applies it, in `res://storycreep/`, held by a server test to the server's export of that release, saves with `store_var` in `user://`, and is played through by its GUT tests and run headless by CI, with the game that it exports. |
| 1.84 | 2026-12-07 | **Godot version policy and addon packaging** (plan note N114): FR-GODOT-10 AC4 asked for a release checklist item that fails the addon's release while a stable Godot minor older than 30 days is missing from the CI matrix, and §8.1 for a GitHub release zip and the Asset Library, but neither said how the addon is versioned and released, where the list of Godot's releases comes from, when a minor counts as released, how the zip is laid out, or what the Asset Library's entry downloads. The maintainer chose a version and releases of the addon's own, drafted by pushing the tag `godot-addon-v<version>`. FR-GODOT-10 now says how a release is made and what AC4's check reads; §8.1 how the zip is laid out, so that the Asset Library's installer, which leaves out its top-level directory, installs it at `res://addons/storycreep/`, and what the entry downloads; and §8.7 what a packaging check holds a zip to. |
| 1.85 | 2026-12-07 | **Public site** (plan note N115): FR-PUB-01 asked for legal pages and for outbound links configurable at build time without naming the pages, the build's settings, or where the release notes are; FR-PUB-02 asked for canonical URLs and a sitemap without saying which host they name, in one image that every instance serves; NFR-SEO-05 had the login page indexable in hosted mode, though FR-PUB-02 AC4 keeps it `noindex` under `/app/`; and §10.9 named Astro 5, which Astro 7 has replaced. The maintainer chose that the site offers the hosted service only once a build names its address, that the absolute URLs name the serving instance's own public URL, and that the legal pages are a licensing page and templates of a privacy policy and terms of service. FR-PUB-01 now names the pages, the release notes' directory, and the build's variables, and says that the site runs no script; FR-PUB-02 the host that the absolute URLs name, and that `robots.txt` keeps crawlers out of the API too; FR-PUB-04 that `/` is `noindex` with the site off; NFR-SEO-05 that the login page is a tool route; §10.7 that `/docs` holds the release notes; and §10.9 Astro 7. |
| 1.86 | 2026-12-08 | **Documentation** (plan note N116): FR-PUB-06 asked for docs versioned per release and searchable without a third-party service, with references generated from the code, but not what a version of the docs is before the first release, or in an image whose build has no Git history, where search runs on a site that runs no script, under a Content-Security-Policy that compiles no WebAssembly, whether the docs follow the presentation toggle, or what the backup page says before the commands of plan item 113. The maintainer chose that each minor release's documentation is archived in the repository and served at `/docs/<major>.<minor>/` by every later build, that search runs on a page of its own, the one page of the site with a script, whose policy alone compiles WebAssembly, that the docs follow `STORYCREEP_PUBLIC_SITE`, and that the backup page documents the manual backup and a restore into a new instance, tested end to end. FR-PUB-01 now says that the site runs no script but the search page's; FR-PUB-02 that the search page is `noindex` and not in the sitemap; FR-PUB-04 that the docs return 404 with the site off; FR-PUB-06 how docs are versioned and searched; NFR-SEC-09 the search page's policy; and §10.6 that the search page is the site's one page with a script. |
| 1.87 | 2026-12-08 | **Workspace deletion** (plan note N117): FR-TEN-05 asked for a soft deletion that blocks all access at once, which owners may cancel during a configurable grace period of 30 days, and a hard deletion with the workspace's assets after it, but not how an owner confirms it, where an owner whom every route of the workspace refuses cancels it, which setting configures the grace period and within what range, or what becomes of the accounts of the workspace's imported identities. The maintainer chose that the owner types the workspace's slug, which the request carries as `confirm`; that its owners find it, and cancel it, on a list of the deletions that they may cancel, beside their workspaces; and that the grace period is the instance's `STORYCREEP_WORKSPACE_DELETION_GRACE`, from 1 hour to a year. FR-TEN-05 now says so, and that the hard deletion deletes the workspace's files first, then its rows through the maintenance path, and the accounts of its imported identities that no other workspace's identity is, and records each step in the audit log. |
| 1.88 | 2026-12-09 | **Account deletion** (plan note N118): FR-GDPR-02 asked for a deletion that is soft for 30 days, then hard, cancellable through a signed link that needs no sign-in, refused for the sole owner of a workspace with other members, and leaving the user's content to a tombstone identity, but not how the user confirms it, how the link reaches a user who can no longer sign in, what it is signed with, which members and which workspaces the sole-owner check counts, what becomes of a workspace whose only member deletes their account, or what the hard deletion deletes and records. The maintainer chose that the user gives the account's password, that the link is shown on the page of the deletion and emailed too where the instance sends email, and that a workspace whose only member the user is is deleted with the account, and restored with it. FR-GDPR-02 now says so, and how the hard deletion reaches every workspace's rows, and what the audit log records; §5.3 adds the account's deletion times and the workspace's account that it is deleted with. |
| 1.89 | 2026-12-09 | **Retention** (plan note N119): FR-GDPR-03 asked for configurable retention of the operation log, compacted with entity history summaries, the audit log, the trash, and the idempotency records, with logged jobs, but not who configures each, within what bounds, what a summary holds, whether a change applies to what is kept already, or how compaction keeps undo and replays working. The maintainer chose that the audit log's retention is the instance's, `STORYCREEP_AUDIT_RETENTION_DAYS`, so that the admins whom it records cannot shorten it, and the other three each workspace's, which its owners and admins change; that compaction folds each dropped operation into one summary per entity, `entity_history` (§5.3), which nothing reads yet; and that the trash setting covers the projects' trash and the workspace's, and applies to what is there already. FR-GDPR-03 now says how the settings are read and changed and recorded in the audit log (`workspace.retention_change`), their bounds, what the jobs delete and log, how the audit log's retention records its deletions (`audit.retention`), and, in AC2, how undo and replays behave once compaction has dropped an operation; FR-PROJ-01 AC3 and FR-PROJ-06 say that the trash's 30 days are the default; §9.6 says which retention is whose. |
| 1.90 | 2026-12-10 | **Backups, restores, and diagnostics** (plan note N120): FR-DATA-05 asked for `storycreep backup` and `storycreep restore` with a consistent archive of the database and the assets' store taken while the instance runs, and a refusal of a non-empty instance without a flag, and FR-ADMIN-06 and NFR-OBS-05 for `doctor` and a support bundle, but not what the archive holds where the server's image has no `pg_dump`, how it stays consistent while files are deleted, how an operator moves it out of and into a container without a shell, what counts as a non-empty instance, or what the bundle holds. The maintainer chose an archive of the server's own, which `storycreep restore` alone reads; the archive through standard output, and a restore from a read-only mount of it; one flag, `--replace`; and a `support-bundle` subcommand. FR-DATA-05 now says what the archive holds, that no file is deleted from before a backup's snapshot until the backup has copied the files, how a restore builds and checks the database, what it refuses without `--replace`, and that a backup records its time; FR-ADMIN-06 lists `support-bundle`; NFR-OBS-05 says what the bundle holds and leaves out; §5.3 adds `instance.last_backup_at`. |
| 1.91 | 2026-12-10 | **Instance admin screens and job visibility** (plan note N121): FR-ADMIN-03 asked for an instance-admin area with an overview, user and workspace lists with suspend and delete, an email test, and the redacted configuration, and FR-JOBS-02 for a jobs screen with retry and cancel, but not what suspension means for an account or a workspace, how an admin's deletion relates to FR-TEN-05 and FR-GDPR-02, whom the email test sends to, what a retry or a cancellation does to a job whose record its user sees, or which accesses hosted mode records. The maintainer chose that workspaces are suspended as well as accounts, that an admin's deletion of an account is FR-GDPR-02's with its grace period and no cancel link, that the email test sends to the admin's own address, and that a cancellation fails the job's record while the expiries and purges are never cancelled. FR-ADMIN-03 now says what each part of the area holds and does, and what the audit log records; FR-JOBS-02 what the jobs screen lists, and what a retry and a cancellation do; §5.3 adds `user.suspended_at` and `deleted_by_instance_admin`, and the workspace's `suspended` status, `suspended_at`, and `deleted_by_instance_admin`; §5.4 says that the aggregates write no entry of their own. |
| 1.92 | 2026-12-10 | **Observability completion** (plan note N122): NFR-OBS-02 listed the metrics, NFR-OBS-03 asked for OpenTelemetry tracing enabled by an OTLP endpoint, and NFR-OBS-04 for opt-in error reporting, but not how the server tells a batch of offline replay from any other, what the broadcast lag is measured from, which pools the saturation is of, which keys turn tracing and error reporting on, what they trace and report, or which service error reporting speaks to. The maintainer chose Sentry's protocol, through a DSN, for error reporting, and that the web app marks each batch that its device kept offline. NFR-OBS-02 now says what the broadcast lag, the pools' saturation, the offline-replay counts, and the snapshot build's outcomes are; NFR-OBS-03 that `STORYCREEP_OTLP_TRACES_URL` turns tracing on, what it traces, and whose `traceparent` it follows; NFR-OBS-04 that `STORYCREEP_ERROR_REPORTING_DSN` turns error reporting on, and that the errors that the server logs are its events; FR-API-03 that a batch may carry `offline_replay`; and FR-OFF-04 which batches the web app marks so. |
| 1.93 | 2026-12-11 | **MVP documentation** (plan note N123): FR-OFF-01 had the plain-HTTP warning link to the deployment's README until the documentation had the page, but not where the link leads once it has, while a self-hosted instance serves its own documentation only with its public site on, which is off by default. The maintainer chose the README's section on serving over HTTPS, which the documentation's self-hosting page shows, on GitHub. FR-OFF-01 now says so. |
| 1.94 | 2026-12-12 | **New nodes beside a conflict** (plan note N126): FR-OFF-04 took every ID that a unit's payloads name for the entity itself, so that a node that a writer added to a board while offline was held behind a conflicting change of another node of the board, against its AC3 and step 3 of J7 (§3). A payload's board, speaker, connection target, jumper target, mentions, and clipboard are now references, as they were in what the page holds of the entities that a unit changes, which two units may both make without waiting for each other. FR-OFF-04 and its AC3 now say so. |
| 1.95 | 2026-12-14 | **Releases** (plan note N127): FR-API-01 AC3 and FR-ADMIN-04 AC2 compared with, and upgraded from, the previous release, without saying which release that is for a change on a branch; FR-ADMIN-07 published a compose file without saying which image it runs once releases exist; §9.1 asked for a tablet checklist of every release, a patch of one fault among them, and named no device for the Godot targets; and §12.1 did not say where its review is. The maintainer chose that each release's compose file runs that release's image. FR-API-01 AC3 and FR-ADMIN-04 AC2 now say that the previous release is the newest one that the change descends from; FR-ADMIN-07 which image a release's compose file runs; §9.1 and NFR-A11Y-08 that the checks by hand are made for each minor release, and §9.1 that the phone is of the reference tablet's class; and §12.1 that `docs/exit-review.md` is the review, which a release is held to. |
| 1.96 | 2026-12-14 | **End of instance-admin access** (plan note N128): with `InstanceAdminAccess` on, an instance admin acts as the owner of every workspace, so it can make invitations as `owner` where it is not a member, and the end of that access left them usable, so that a former instance admin could accept its own link and become an owner. The end of an account's access, by `grant-role --revoke` or by a server's start with the capability off after one last started with it on, which the instance now records, revokes in every workspace the open invitations that it made or was last given the link of as text whose role its own role there may not give, and a new FR-TEN-02 AC4 tests that, as for removal and role change (§5.5, FR-TEN-02, §5.3). This was decided as PRD 1.14 in pull request #24, which never reached the main branch. |
| 1.97 | 2026-12-14 | **Safe attribute-key rename** (plan note N129): FR-COMP-02 AC2 made a change of a component's key a refactor with FR-VAR-03 semantics, but FR-COMP-01 said nothing of a change of an attribute definition's key, which left every expression that named the attribute naming nothing. FR-COMP-01 makes it a refactor too (AC4); FR-VAR-03 names its preview, which qualifies nothing, and says that it rewrites the names of the attributes of a component of the type in the trash whose key no other component has, so that restoring the component brings back what names them. This was decided in pull request #57, which was merged into a branch that had been merged already, and so never reached the main branch; it lands now, adapted to what the main branch has gained since. |
| 1.98 | 2026-12-14 | **Identifiers across entity types** (plan note N130): §5.2 did not say whether two entities of different types may share a UUID, which a client that chooses their IDs can make them do, and which the server has allowed and told apart by type. The maintainer decided that they may, rather than have the server keep every content entity's UUID to refuse it. §5.2 now says so. |
| 1.99 | 2026-12-14 | **Offline usage lists** (plan note N131): PRD 1.70 left the lists of where a variable or a component is used, and the expression editor's of where a variable is changed, needing a connection offline. The maintainer chose to take them offline too, through the client-side engine's usages, as the validation and the dependency view are. FR-OFF-05 says so. This was decided in pull request #111, which was merged into a branch that had been merged already, and so never reached the main branch; it lands now. |
| 2.00 | 2026-12-14 | **Restoring a workspace without an owner** (plan change log 2.22): FR-TEN-05 let an instance admin acting as a workspace's owner cancel the deletion of a workspace none of whose owners kept their account, as when its sole owner deleted it and then their account, whose hard deletion then left the workspace without an owner, or without a member, while FR-ADMIN-03's own restoration refused it. FR-TEN-05 now refuses that cancellation with 409 `last_owner` too, which only an instance admin acting as an owner meets. This was decided in pull request #135, which was merged into a branch that had been merged already, and so never reached the main branch; it lands now. |
| 2.01 | 2026-12-17 | **Two-factor authentication** (plan note N136, item 123): FR-AUTH-06 said what 2FA is for, but not how an account sets it up, how a sign-in takes its code, what holds a member back once a workspace requires it, who turns it off for a user who lost both factors, or what the audit log records. FR-AUTH-06 now says so: a setup that proves a code of a new secret with the account's password, recovery codes of 80 random bits held as their hashes, a sign-in's second step of 5 minutes that a code completes once, counted with the address's failures, and a member without 2FA refused on every route of a workspace that requires it, and with their tokens, but reading the workspace, with 403 `two_factor_required`. The maintainer chose the gate's scope, every route of the workspace rather than its projects alone; who sets the requirement, owners and admins, as §5.6 says, over FR-AUTH-06's "owners"; and the way back for a user who lost both factors, an instance admin's action in the area (FR-ADMIN-03) and the operator's new `storycreep reset-2fa` (FR-ADMIN-06). FR-AUTH-04 lists the routes of 2FA among the session-only ones, and §5.3 the tables of 2FA, in place of `user`'s totp_secret. |
| 2.02 | 2026-12-17 | **Ownership transfer** (plan note N137, item 124): FR-TEN-06 said that an owner transfers ownership to another member, with their own confirmation, and that a workspace keeps an owner throughout, but not what confirms it, what becomes of the owner who hands it over, who may take it over, how the billing responsibility moves before FR-ENT-04 exists, or what the audit log records. FR-TEN-06 now says so: the workspace's slug confirms it, as it confirms a deletion, and in one transaction the member becomes an owner and the owner an admin; only an owner by their own membership may, so an instance admin acting as owner without one is answered with `owner_required`; a member whose account is suspended or pending deletion is refused with the new `member_inactive`; the billing responsibility moves through a hook of the entitlement layer that does nothing until FR-ENT-04; and the audit log records `workspace.ownership_transfer`. The maintainer chose the owner's role after the transfer, admin, and the confirmation, the slug rather than the account's password, since an owner may already make any member an owner without one. |
| 2.03 | 2026-12-17 | **Audit log UI and export** (plan note N138, item 125): FR-TEN-08 asked for admins to browse, filter by actor, action, date range, and project, and export the audit log as CSV or JSON Lines, but not in which order and spellings, how an entry names its project, what the screen shows of personal data, whether the export needs the plan's `audit_export`, how it streams, or how a client tells an export cut short. FR-TEN-08 now says so: the list is newest first, a page at a time; `from` and `to` are instants, `from` inclusive and `to` exclusive; an entry is of the project whose subject it is or that its metadata's `project_id` names, which §5.3's `audit_entry` now keeps as its own `project_id`, since row-level security keeps an index of the metadata from serving the filter; the export reads and writes a page at a time, checks the role before each, and aborts an answer that it cannot finish. The maintainer chose that the export needs `audit_export`, refused with the new `feature_unavailable`, while the list needs no feature; that owners and admins alike see each entry's IP address and user agent; and that the routes are session-only, which FR-AUTH-04's list now names. |
| 2.04 | 2026-12-18 | **Variable organisation** (plan note N139, item 126): FR-VAR-05 asked for folders or namespaces of variables, the bulk edit of their descriptions, and sorting by how much each is used, but not whether a namespace is part of a key, what a variable's usage count counts or where a client reads it, how a bulk edit of descriptions is saved, nor how variables are put in folders in bulk. FR-VAR-05 now says so: a folder is the namespace of the variables' list alone, which no key and no expression holds; a variable's count is its reads and its writes, as its usage lists hold them and the refusal of its deletion counts them, which `GET /api/v1/projects/{id}/variables/usage-counts` lists, and by which the list sorts the variables, the most used or the least first; and an editor edits the descriptions of the variables that the list shows, and moves those that they tick to a folder, all saved as one batch, which one undo takes back. §5.6 counts the usages' read as reading project content. The maintainer chose the four: the namespaces, the counts, the edit of the descriptions, and the move in bulk rather than by drag. |
| 2.05 | 2026-12-19 | **Group frames and sticky notes** (plan note N140, item 127): FR-EDIT-12 asked for labelled frames that move their contents, and for free-floating notes, out of published snapshots and in the authoring export, but not what either's text may hold, what a frame holds and who tells, how a frame is told from the board inside it, whether annotations are selected, copied, searched, or counted as nodes are, or what becomes of a deleted one. FR-EDIT-12 now says so: a note's text is of formatting and links alone, and a frame's label plain; a frame holds what lies whole inside it as the canvas shows the board, which its move names, as one command, since the server knows no size of a node that has none of its own; a frame is taken by its label and its edges; one annotation is selected at a time; and the clipboard, the search, the validation, and the writing statistics hold none. §5.2 gives annotations the prefix `ann_`, §5.3's `annotation` its fields, and FR-PROJ-06 its trash, unlisted. FR-PROJ-01 says that a copy of a project holds none, as a content-only export does not, and FR-DATA-01 that an archive of a release holds those of the release's boards, and counts the others. FR-DATA-01 AC12's fixture is now the test-only section, as it says. |
| 2.06 | 2026-12-19 | **Unsaved changes in the inspector** (plan note N141): nothing said what becomes of what the user typed in a form of the canvas's inspector and had not saved, once the form went, as when they selected another node: it was lost, without a word. The maintainer chose that it is kept and shown again, rather than saved as the user leaves, or asked about before they do. FR-EDIT-02 now says so, for every form of the inspector, and what the canvas says of it. |
| 2.07 | 2026-12-20 | **Auto-layout** (plan note N144, item 128): FR-EDIT-13 asked for a layered layout of a selection or of a board, which preserves the author's intent where possible, as one command that can be undone, but not which way the layers go, where a loop starts, what of the author's intent is preserved, what becomes of group frames, notes, and nodes without a connection, whether the nodes not selected make room, or who computes it. FR-EDIT-13 now says so: columns from the left to the right; a loop from the board's entry; the corner, the order within a column unless another crosses fewer connections, and the order of the parts; a frame moves as one with what it holds, and a note with what it is beside; a selection moves alone; and the canvas computes it and sends one move. |
| 2.08 | 2026-12-21 | **Keyboard shortcut remapping** (plan note N145, item 129): FR-EDIT-10 said that shortcuts are remappable in v1, but not whose the keys are, where they are kept, which commands may have them, which keys a user may choose, or what becomes of a key that another command has. FR-EDIT-10 now says so: the catalog's keys are the defaults, which an account's own replace, for any command, kept in its settings, which `GET` and `PATCH /api/v1/auth/account` read and change; a key of the page's needs Ctrl or Cmd; a character other than a letter or a digit is a key of the canvas's alone; none is a combination of AC2's lists, nor, of a key of the page's in a field that the user types in, one that the editor of a text takes first, but a command's own defaults, nor the key of two commands; and the web app ignores what the server keeps of them where it would refuse it, and all of it where two commands would share a key. §5.3's `user` has `shortcuts`. The maintainer chose that the account keeps them, rather than the device; that a key that another command has is refused, naming it, rather than moved; and that every command may have keys. |
| 2.09 | 2026-12-21 | **Email notifications for mentions** (plan note N146, item 130): FR-COMMENT-02 said that email notification is added in v1 and requires SMTP, but not when a mention is emailed, to whom, what the email holds, how a user turns it off, or what keeps a member from flooding another's inbox. FR-COMMENT-02 now says so, with AC3: each new notification is emailed 5 minutes after it is made, unless it is read or not shown by then, its recipient's account is not active, its address is not verified, or its user turned mention emails off, which `GET` and `PATCH /api/v1/auth/account` read and change as `mention_emails`, on by default; the email names who mentioned the recipient and the project, holds the comment's preview, and links to the notification centre and the account's settings; and an account is emailed at most 30 of the mentions of an hour, which NFR-SEC-06 lists, each email counting once, in the hour that the instance first tries to send it. §5.3's `user` has `mention_emails`, and its `notification` `email_counted`, and §9.6's account row the setting. The maintainer chose that the email names who and where and holds the preview, rather than a link alone; that the emails are on until a user turns them off; that each waits 5 minutes and is not sent once read; and that only a verified address is emailed. |
| 2.10 | 2026-12-22 | **API deprecation policy** (plan note N147, item 131): FR-API-05 said that what is deprecated is marked, sends two headers, and is supported for two minor releases, but not what may be deprecated, which answers send the headers for a field, how long a minor release's support is in time, or whether a part may then be removed from `v1`, which FR-API-01 AC3 forbade. FR-API-05 now says so, with AC3: an operation, a query or header parameter, or a field may be deprecated, marked with its release, its day, and its sunset; every answer of each operation that it concerns has the headers; it works for at least 6 months, and in the two minor releases after the one that deprecates it; and a later release that is no patch release may lack it, still under `/api/v1`. FR-API-01 AC3, §10.5, and ADR-017 name that exception. The maintainer chose that a deprecated part may be removed from `v1` once its support is over, rather than kept until `/api/v2`; that the support lasts 6 months at least; and that a deprecated field's headers are on every answer of each operation that has it, rather than on none. |
| 2.11 | 2026-12-22 | **Restoring the draft from a snapshot** (plan note N148, item 132): FR-SNAP-05 asked for a reviewable, single, undoable operation that keeps IDs, comments, and annotations, but not what of the draft a snapshot replaces, what becomes of what it lacks, what holds the operation to the diff that the user confirmed, or how an undo as large as the project is kept. FR-SNAP-05 now says so: the restoration replaces what the published format holds, but the project's name and slug, and keeps the rest; what the snapshot lacks goes to the trash; the command names the content hash of the draft that the user was shown, and is refused with 409 `draft_changed` for another; and what it replaced is kept in `draft_restoration` (§5.3) for as long as the operation log keeps the operation (FR-GDPR-03). FR-SYNC-02's diff takes the draft as `from` too, which is the restoration's preview. |
| 2.12 | 2026-12-23 | **"Why is this gated?"** (plan note N149, item 133): FR-DEP-05 asked for the conditions along a path from the board entry, the write sites of what they read, and the condition that cannot be satisfied, but not which path of several, which conditions a branch's output adds, where a path starts on a board without an entry or for a node that only another board leads to, or when a condition counts as impossible, short of the abstract interpretation that FR-DEP-06 leaves for later. FR-DEP-05 now says so, and FR-COMMENT-01 that the inspector of a board that the user may not change shows it above the comments. The acceptance criteria are unchanged. |
| 2.13 | 2026-12-23 | **Host functions declared by the game** (plan note N150, item 134): FR-EXPR-05 asked that a project declare the signatures of the game's functions, that the editor check them, that play mode answer them with stubs, and that the Godot runtime dispatch them, but not what a declaration holds, who changes it, what a change does to the expressions that call the function, what an older runtime makes of a release that calls one, what a call without a stub gives, or what a registered function that gives no value of its type does. FR-EXPR-05 now says so, and §5.8.4 how a call is checked and evaluated: a function that is not pure is called in scripts alone; a change of a function rewrites no expression; the call of one is of `ast_version` 2, which FR-EXPR-04 names; and `function_unregistered` and `function_result_invalid` are §5.8.7's. FR-DEP-05 says that an explanation of what gates a node takes a function to give any value. §5.3's `project` holds the declarations in its settings, and its `play_state` has `stubs`, which FR-PLAY-05 loads; §5.6 has editors manage them; §6.5's `project/settings.json` has `functions`; §8.4.1 has `list_functions()`, and §8.4.2 says what `register_function()` does. The maintainer chose that editors declare functions, as they do variables; that a function without a stub gives its type's zero value in play mode, without an error; and that every function returns a `bool`, an `int`, a `float`, or a `string`, whose value a statement drops. |
| 2.14 | 2026-12-24 | **Shareable playtest links** (plan note N151, item 135): FR-PLAY-07 asked for a read-only, expiring link with an optional password and a feedback box, but not who makes, sees, and revokes one, how long it may last, what it opens, when it stops working, or what its feedback is. FR-PLAY-07 now says so: an owner, an admin, or an editor makes a link of 1 to 90 days to a `ready` snapshot, and lists, with whether each works, and revokes everyone's; its token is in the URL's fragment, shown once, and taken by two requests alone, one for the snapshot's files, which are its whole content, as a game's are, and one for feedback; it works only while its creator could make it, and removing them revokes it; each request reads it from the database, feedback once more under the project's lock; the page answers each call of a host function (FR-EXPR-05) with its type's zero value; and feedback is a comment without an author, on the node where the tester was, or the nearest board, with the version, the link's name, and the name that the tester gave. AC1 names the feedback, and AC2 the next request. §5.2 has the prefix `ptl_`, §5.3 the `playtest_link` entity and the `comment` columns, §5.6 the row "Create/revoke playtest links", FR-TEN-07 its events, NFR-SEC-06 its buckets, §9.6 the name that a tester gives, and FR-COMMENT-01, FR-DATA-01, and FR-TEN-02 what each does with it. |
| 2.15 | 2026-12-24 | **Headless pull** (plan note N153, item 136): FR-GODOT-11 asked for a headless entry point for CI builds, with non-zero exit codes and no prompts, but not which codes, what holds the version to the policy pin, what a pull does with a file that was changed by hand, where nobody is there to confirm it, whether it uses the snapshot cache, or what becomes of a token that an argument holds. FR-GODOT-11 now says so: 0 for files that are the release's and pass `Validate`, 1 for a pull that failed or was refused, and 2 for a wrong command; a version that the pin does not name is refused before the instance is asked anything; a file that the pull would lose is named, and nothing is written; the download is the run's own, outside the cache; and a command that holds what is shaped as a token is refused. §8.7's export filter leaves the pull out of a game too, and §6.3 lists the folder of its downloads. |
| 2.16 | 2026-12-24 | **The demo sandbox** (plan note N154, item 137): FR-PUB-03 asked for the real editor on the sample project in the browser's local store, with nothing persisted beyond the browser session, but not what a browser session is where a store outlives its tab, what a second tab has, which actions need a server, how a page without a server has addresses, or where an instance serves it. FR-PUB-03 now says so: the demo is the app as it is offline, a tab's own, kept until its visitor clears it or the tab closes, whose database the browser's next page of Storycreep a day or more later deletes; what needs a connection offline needs a server there, a rename of a key rewrites no expression, and the demo itself refuses and completes the changes that would leave a project that play mode cannot run; its pages are in the address's fragment; and it is served with the public site alone, at `/demo`, for no search engine. FR-PUB-03 depends on FR-OFF-05 too, whose client-side validation and dependency view it shows; FR-PUB-04 names the demo among what the toggle turns off, and FR-OFF-01 among what the service worker does not keep. |
| 2.17 | 2026-12-24 | **v1's exit review** (plan note N156, item 139): §12.2 gave v1's exit criteria in one sentence, without numbers for a review to go by, asked for a demo that is live and a tutorial that is published without saying where, as nobody runs a public instance before the hosted service, and left out that v1's acceptance criteria have tests, which §12.1 asks of the MVP's. §12.2 now numbers them, says that the release's image serves both, as the maintainer chose, adds the traceability report's as the fourth, and names the review, `docs/exit-review-v1.md`, which holds 1.0.0 and every later release. |
| 2.18 | 2027-01-01 | **Quests** (plan note N157, item 140): §1.1 and G1 name quests among what an author designs, but the model had none: a quest was a variable, or a component with runtime attributes, whose meaning its author kept by hand, so that nothing tied a task to its quest, said what makes one available, completed one, or listed them to a game. §4.26 has them as an entity of their own, in FR-QUEST-01 to 09: quests and their tasks; *Available when*, the first expression that belongs to no board; quests in a release, as an optional field of `project/settings.json`, so that `schemaVersion` stays 1; `quest.<quest>.status`, `.available`, and `.<task>.done` in expressions, of `ast_version` 3; a quest that completes itself; the editor, play mode, the dependency view, the validation, and the addon. They are a phase of their own, v1.1 (§4.0, §12.7), between v1 and the collaboration phase, with exit criteria and journey J9 (§3), so that v1's review (§12.2) stays closed. §5, §6, and §8 are unchanged: the pull request that delivers each requirement amends them. The maintainer chose an entity of its own over a page on top of components, and approved the rest as the plan proposed it. |
| 2.19 | 2027-01-01 | **Quests and tasks on the server** (plan note N158, item 141), which amends the sections that described the product without quests, as 2.18 has it: the prefixes `qst_` and `tsk_` and the quests' and the tasks' keys (§5.2); `quest` and `quest_task`, a folder of quests, and a quest's description among the sites of `expression_ref` and the documents of `search_entry` (§5.3); the row of §5.6 for variables and components, which covers quests and whose name says so; the search (FR-PROJ-03), the trash (FR-PROJ-06), the copy of a project (FR-PROJ-01), and the archive's `quests` section, which an archive of a project without quests leaves out, so that an older server takes it (FR-DATA-01); the usages (FR-DEP-01); and the lists of what a folder holds (FR-PROJ-02), of the API's resources (FR-API-01), and of what a restoration of the draft keeps (FR-SNAP-05). FR-QUEST-01 said that a quest's description may not show a board's variable, but not what becomes of one that does: it is stored, as any text that shows what its board does not read, and FR-DEP-03 reports it as `ref_dangling`. |
