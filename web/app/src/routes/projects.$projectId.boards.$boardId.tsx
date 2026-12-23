import { type Board, NetworkError } from "@storycreep/shared/api";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  notFound,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { sessionQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import { BoardCanvas, type CanvasOptions } from "../canvas/BoardCanvas";
import type { RendererKind } from "../canvas/engine";
import type { Rect } from "../canvas/viewport";
import { useCommandHandlers } from "../commands/registry";
import { commentCountsQuery, openOf } from "../comments/queries";
import { CommentDrafts, Comments, useCommentDrafts } from "../comments/Threads";
import {
  ConflictNotice,
  changedOf,
  keptOf,
  SaveStatus,
  useEntityForm,
} from "../content/form";
import { BoardBadge } from "../dependencies/BoardBadge";
import { boardPart } from "../document/doc";
import { useBoard, useProjectDocument, useTree } from "../document/react";
import type { ProjectDocument } from "../document/store";
import { NeedsConnection } from "../offline/OfflinePages";
import { online, useOnline } from "../offline/online";
import { followsFlow, playSessionOf } from "../play/session";
import { colorName, paletteColors } from "../project/colors";
import { DeleteBoardDialog, payloadField } from "../project/dialogs";
import { useLastOpened } from "../project/lastOpened";
import {
  type Command,
  editsProject,
  loadPart,
  managesProject,
  projectQuery,
  readBoard,
} from "../project/queries";
import { ScriptView } from "../script/ScriptView";
import { followInPage } from "../shell/focus";
import { canonicalId, found } from "../shell/found";
import { NotFound } from "../shell/NotFound";
import { Button, buttonClass, currentClass } from "../ui/Button";
import {
  SelectField,
  TextAreaField,
  TextField,
  useFocusRefusal,
} from "../ui/Field";
import { Alert } from "../ui/Page";
import { useDocumentTitle } from "../ui/title";

/**
 * The search of the board's page: the view that it shows of the board, its
 * script view in place of its canvas (plan item 68); the node that a link
 * opens the canvas on (plan item 61), as a usage list's, or whose entry the
 * script view shows, and the connection leaving it that the canvas then
 * selects, as a link to a finding of the connection (plan item 70); the
 * comments that a link to a thread opens (plan item 74), the node's or the
 * connection's in the canvas's inspector, or else the board's own; and
 * what the canvas's benchmark and the reference
 * tablet's checklist read (docs/canvas-checklist.md): the renderer to use,
 * whatever the browser's would be, and a scripted run of the canvas, of how
 * many seconds, across which rectangle of the board.
 */
export interface BoardSearch {
  view?: "script";
  node?: string;
  connection?: string;
  comments?: true;
  renderer?: RendererKind;
  bench?: "pan" | "panzoom" | "load" | "edit";
  seconds?: number;
  area?: string;
  warm?: number | "pass";
}

/** The ID of the heading of the board's own comments, which the header's link, and a link to them, bring into view. */
const boardCommentsId = "board-comments";

/** The longest run that the benchmark makes, in seconds: an hour. */
const maxBenchSeconds = 3600;

/**
 * Returns the number that a value of the search spells, as `2`, which the
 * router reads as the number, or `2.5` in a string, or NaN for any other,
 * as an empty value, or `null`, which Number would count as 0, rather than
 * as no value.
 */
function searchNumber(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }
  return typeof value === "string" && value.trim() !== ""
    ? Number(value)
    : Number.NaN;
}

export const Route = createFileRoute("/projects/$projectId/boards/$boardId")({
  // The board's ID as the server writes it, however the address spells it
  // (canonicalId), as the project's.
  params: {
    parse: ({ boardId }) => ({ boardId: canonicalId("board", boardId) }),
  },
  // The page takes the window's width, for its canvas.
  staticData: { wide: true },
  validateSearch: (search: Record<string, unknown>): BoardSearch => {
    const out: BoardSearch = {};
    if (search.view === "script") {
      out.view = "script";
    }
    // A node's ID as the server writes it, however the link spells it, as
    // the canvas finds the node by it; one that the board does not have
    // opens the canvas as without it.
    if (typeof search.node === "string" && search.node !== "") {
      out.node = canonicalId("node", search.node);
      if (typeof search.connection === "string" && search.connection !== "") {
        out.connection = canonicalId("connection", search.connection);
      }
    }
    if (search.comments === true || search.comments === "true") {
      out.comments = true;
    }
    if (
      search.renderer === "webgl" ||
      search.renderer === "webgpu" ||
      search.renderer === "canvas"
    ) {
      out.renderer = search.renderer;
    }
    if (
      search.bench === "pan" ||
      search.bench === "panzoom" ||
      search.bench === "load" ||
      search.bench === "edit"
    ) {
      out.bench = search.bench;
    }
    const seconds = searchNumber(search.seconds);
    if (Number.isFinite(seconds) && seconds > 0) {
      out.seconds = Math.min(maxBenchSeconds, seconds);
    }
    const warm = searchNumber(search.warm);
    if (search.warm === "pass") {
      out.warm = "pass";
    } else if (Number.isFinite(warm) && warm >= 0) {
      out.warm = Math.min(maxBenchSeconds, warm);
    }
    if (typeof search.area === "string" && areaOf(search.area) !== undefined) {
      out.area = search.area;
    }
    return out;
  },
  // The project, and the tree of its boards, which holds the board, but for
  // one in the trash, as readBoard reads them, which the app's start page
  // reads too before it opens the board: the page of no page where the
  // server has none of either for the user, or the tree no such board, and
  // otherwise what a read failed with, rather than say that there is no
  // board after a read that failed. Offline, a board that the device's copy
  // of the project does not have, as one made since it was written, is one
  // that the page needs a connection for (readBoard), which it says, and
  // reads once the browser is online again.
  loader: async ({ context, params }) => {
    let doc: ProjectDocument | undefined;
    try {
      doc = await readBoard(context, params.projectId, params.boardId, found);
    } catch (error) {
      if (error instanceof NetworkError && !online()) {
        // The demo has the whole of its project, and no server has more.
        if (context.demo !== undefined) {
          throw notFound();
        }
        return { doc: undefined, read: undefined };
      }
      throw error;
    }
    if (doc === undefined) {
      throw notFound();
    }
    // The board's nodes and connections, which the canvas shows, start to
    // load as the page does, and are read anew where the document had read
    // them already, as the parts that the project's other pages show are
    // (loadPart). The canvas says so while they load, and what this read
    // failed with, which the loader hands to it, rather than start a read
    // of its own as it mounts, which, after this one failed before it, as
    // while the page's chunk was fetched, would ask the server again, and
    // say what the second failed with a round trip later.
    const read = loadPart(doc, boardPart(params.boardId));
    read.catch(() => {});
    return { doc, read };
  },
  // The router keeps no match of the page once it is left, as for the tree
  // of the project's boards: the project's document may be made anew by the
  // time the user is back, without the board yet, which the page would say
  // there is none of until the loader had read the tree.
  gcTime: 0,
  // The page of another board is shown anew, rather than with what the
  // board's form held, or the deletion that it had open, of the one before.
  remountDeps: ({ params }) => params.boardId,
  component: BoardPage,
});

// A board's page (PRD FR-PROJ-02, FR-EDIT-01): the canvas of its nodes and
// connections, or its script view (FR-TEXT-04), which its links switch
// between, beside its name its badge of its dependencies (FR-DEP-02), and
// under it its name, its slug, its description, and its
// colour, which an editor changes, and its deletion to the project's trash.
// It shows the board as the project's document has it, so a change that
// another session makes shows as it commits (FR-RT-02), and the page of no
// page once the board has gone to the trash.
function BoardPage() {
  const { projectId, boardId } = Route.useParams();
  const doc = useProjectDocument(projectId);
  const board = useBoard(doc, boardId);
  // The loader's read of the board's content, of the document that the
  // page shows, as it is unless the page's documents made the project's
  // anew since, as once the session was of another account.
  const loaded = Route.useLoaderData();
  const read = loaded.doc === doc ? loaded.read : undefined;
  // A board that the loader did not find offline is read once the browser
  // is online again, which says whether there is one.
  const connected = useOnline();
  const readOffline = loaded.doc === undefined;
  const router = useRouter();
  useEffect(() => {
    if (connected && readOffline) {
      void router.invalidate();
    }
  }, [connected, readOffline, router]);
  // While the board's deletion is open, the board is shown as it was, as
  // the document takes it away at once, once its deletion is sent, so that
  // the dialog stays, and says what became of the deletion, after which the
  // page goes to the project's, or the deletion is cancelled.
  const [deleting, setDeleting] = useState(false);
  const last = useRef<Board>(undefined);
  if (board !== undefined) {
    last.current = board;
  }
  const shown = board ?? (deleting ? last.current : undefined);
  if (shown === undefined) {
    return readOffline ? <NeedsConnection /> : <NotFound />;
  }
  return (
    <BoardContent
      projectId={projectId}
      doc={doc}
      board={shown}
      read={read}
      onDeleting={setDeleting}
    />
  );
}

/** Returns the rectangle of a search's area, x,y,width,height of the board, or undefined for one that is none. */
function areaOf(area: string | undefined): Rect | undefined {
  if (area === undefined) {
    return undefined;
  }
  const parts = area.split(",").map(searchNumber);
  if (parts.length !== 4 || !parts.every(Number.isFinite)) {
    return undefined;
  }
  const [x, y, width, height] = parts;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

function BoardContent({
  projectId,
  doc,
  board,
  read,
  onDeleting,
}: {
  projectId: string;
  /** The project's document, which the page shows the board of. */
  doc: ProjectDocument;
  board: Board;
  /** The read of the board's nodes and connections that the loader started. */
  read: Promise<void> | undefined;
  /** Tells whether the board's deletion is open. */
  onDeleting: (deleting: boolean) => void;
}) {
  const { t } = useTranslation();
  const project = useSuspenseQuery(projectQuery(projectId)).data;
  const search = Route.useSearch();
  const editable =
    editsProject(project.role) && project.archived_at === undefined;
  // Whether the user changes the project's settings too, of which its entry
  // is one, which the canvas's menu of a node, and its inspector, make the
  // node, or clear (plan item 116a): an owner or an admin of the project,
  // by the role that the server authorises project.update_settings by
  // (§5.6), as the details' form of the project's settings reads it,
  // rather than the workspace's, whose owners and admins see those
  // settings for what the workspace's role alone does there, as a
  // duplicate or a deletion, though a grant on the project lowers their
  // role on it.
  const settingsEditable = editable && managesProject(project.role);
  // The device opens this board next, and its canvas where the user left
  // it, with its selection (PRD FR-PROJ-04), but for the benchmark's runs,
  // which start where they choose, and leave nothing for the next, and once
  // the page has deleted it.
  const userId = useSuspenseQuery(sessionQuery).data?.user_id;
  const last = useLastOpened(
    search.bench === undefined ? userId : undefined,
    projectId,
    board.id,
  );
  useDocumentTitle(
    t("board.page_title", { board: board.name, project: project.name }),
  );
  const options = useMemo<CanvasOptions>(
    () => ({
      renderer: search.renderer,
      bench:
        search.bench === undefined
          ? undefined
          : {
              scenario: search.bench,
              seconds: search.seconds ?? 30,
              area: areaOf(search.area),
              warm: search.warm,
            },
    }),
    [search.renderer, search.bench, search.seconds, search.area, search.warm],
  );
  const script = search.view === "script";
  // The board's own threads of comments under the canvas, and how many of
  // them are open, which its header's link to them says (plan item 74), but
  // in a run of the benchmark, which measures the canvas alone
  // (BoardCanvas), and so shows and reads no comments, as their reads again
  // as each of its edits applies (followed) would land in its frames; and
  // whether a link to them, without a node to open, asks for them, whose
  // heading takes the focus once they are read (Comments' asked), in the
  // frame after, once the canvas above them has taken the window's height
  // below where it starts, which it measures as it is laid out and takes in
  // a render after the page's first effects have run.
  const benching = search.bench !== undefined;
  const openThreads = openOf(
    useQuery({
      ...commentCountsQuery(doc, board.id),
      enabled: !benching,
    }).data,
    board.id,
  );
  const toBoardComments = search.comments === true && search.node === undefined;
  // The loader's read, which the view that mounts takes as its first, as
  // the canvas and the script view do, but once the document holds the
  // board's content of a read since, as Try again's in one view after the
  // loader's read failed, the view shown in place of it reads what the
  // document holds, rather than say again what the loader's read failed
  // with; while it holds that of the loader's own, a view's read is that.
  const firstRead = doc.holds(boardPart(board.id)) ? undefined : read;
  const navigate = useNavigate();
  // The views are commands of the palette too (FR-EDIT-10), each of which
  // can run while the page shows the other.
  const show = (view: "canvas" | "script") => ({
    enabled: script !== (view === "script"),
    run: () =>
      void navigate({
        to: "/projects/$projectId/boards/$boardId",
        params: { projectId, boardId: board.id },
        search: view === "script" ? { view: "script" } : {},
      }),
  });
  useCommandHandlers("page", {
    "board.show_canvas": show("canvas"),
    "board.show_script": show("script"),
  });
  // Play mode follows the flow to the board that a step moved it to, as a
  // jumper's to another board (FR-PLAY-01 AC3, plan note N78): the page of
  // that board's canvas, where the session goes on, its state kept. A step
  // that leaves the flow on the board shown, and the session's turn that
  // the page was shown at, which a page that the user opened while playing
  // shows, moves nothing; a page that the user opened while play read the
  // project is shown before the start's turn, which moves it, as it moves
  // the page that started play. The other board's page draws with the
  // renderer that this one was asked to, as by the reference tablet's
  // checklist, rather than with the browser's. A board that the page no
  // longer holds, as one that a collaborator deleted while playing, which
  // the snapshot still holds, is not opened, as its page is none: the page
  // shown stays, and its panel takes the turn (followsFlow). While the
  // canvas has open what the user types in, the inspector or the editor of
  // a text, which the page change would take away unsaved, or a form of the
  // board's comments, its own or the inspector's, holds what was typed in
  // it, unsent (CommentDrafts), the page waits for it to close, or to be
  // sent or emptied, and then follows the flow to where it is by then
  // (BoardCanvas's onHolding).
  const session = playSessionOf(doc);
  const playTurn = useStore(session.store, (s) =>
    s.status === "playing" ? s.turn : 0,
  );
  const playBoard = useStore(session.store, (s) =>
    s.status === "playing" ? s.flow.board : "",
  );
  const [holding, setHolding] = useState(false);
  // How many forms of the board's comments, its own under the canvas and
  // the canvas's inspector's, hold what the user typed, unsent
  // (CommentDrafts), which the page counts and waits for itself, as it
  // waits for the canvas's, since the script view has no canvas to tell it
  // of them, and tells the canvas of (drafting).
  const [drafts, holdDraft] = useCommentDrafts();
  const seenTurn = useRef(playTurn);
  useEffect(() => {
    if (playTurn === seenTurn.current || holding || drafts > 0) {
      return;
    }
    seenTurn.current = playTurn;
    if (followsFlow(doc, playBoard, board.id)) {
      void navigate({
        to: "/projects/$projectId/boards/$boardId",
        params: { projectId, boardId: playBoard },
        search: (prev) =>
          prev.renderer === undefined ? {} : { renderer: prev.renderer },
      });
    }
  }, [
    playTurn,
    playBoard,
    board.id,
    navigate,
    projectId,
    doc,
    holding,
    drafts,
  ]);
  return (
    <div className="space-y-6">
      {/* The views' switch is beside the board's name, rather than under
      it, as the canvas takes the window's height below where it starts. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* The board's badge of its dependencies is beside its name, in
        the room that the views' switch leaves on the row, where it is cut
        short rather than wrap: the canvas takes the window's height below
        where it starts, which a row more would shrink, as on a tablet held
        upright, whose minimap it took out of the window. The name and the
        badge take no room of the row by themselves (basis-0), so that the
        switch stays beside them as it did beside the name alone. The name
        does not shrink, since a fraction of a pixel less than its width
        breaks it within a word, but is at most as wide as leaves the badge
        a finger's width and the gap (3.75rem), where a long one wraps. */}
        <div className="flex min-w-0 flex-1 basis-0 items-baseline gap-x-4">
          <h1 className="max-w-[calc(100%-3.75rem)] shrink-0 text-2xl font-semibold break-words">
            {board.name}
          </h1>
          <BoardBadge projectId={projectId} boardId={board.id} />
        </div>
        <div className="flex flex-wrap gap-2">
          {/* The board's own comments, under the canvas, as its settings
          are, which the link brings into view with the focus on their
          heading, with how many of their threads are open (plan item 74),
          but in a run of the benchmark, which shows none. */}
          {!benching && (
            <a
              href={`#${boardCommentsId}`}
              onClick={(e) => followInPage(e, boardCommentsId)}
              className={buttonClass()}
            >
              {t("board.comments_link", { count: openThreads })}
            </a>
          )}
          <nav aria-label={t("board.views")} className="flex flex-wrap gap-2">
            {/* The router marks the link of the view shown current, as it
            matches the page's search: the canvas's names no view, which its
            link says it does not (explicitUndefined), as else every search
            would match it, the script view's too. */}
            <Link
              to="/projects/$projectId/boards/$boardId"
              params={{ projectId, boardId: board.id }}
              search={{ view: undefined }}
              activeOptions={{ explicitUndefined: true }}
              className={`${buttonClass()} ${currentClass}`}
            >
              {t("board.view_canvas")}
            </Link>
            <Link
              to="/projects/$projectId/boards/$boardId"
              params={{ projectId, boardId: board.id }}
              search={{ view: "script" }}
              className={`${buttonClass()} ${currentClass}`}
            >
              {t("board.view_script")}
            </Link>
          </nav>
        </div>
      </div>
      <CommentDrafts.Provider value={holdDraft}>
        {script ? (
          <ScriptView
            projectId={projectId}
            board={board}
            read={firstRead}
            editable={editable}
            focus={search.node}
          />
        ) : (
          <BoardCanvas
            projectId={projectId}
            boardId={board.id}
            boardName={board.name}
            settingsId="board-settings"
            read={firstRead}
            options={options}
            initial={last.initial}
            onView={last.onView}
            workspaceId={project.workspace_id}
            editable={editable}
            settingsEditable={settingsEditable}
            focus={search.node}
            focusConnection={search.connection}
            focusComments={search.comments === true}
            drafting={drafts > 0}
            onHolding={setHolding}
          />
        )}
        {!benching && (
          <div className="mx-auto max-w-3xl">
            <Comments
              projectId={projectId}
              target={{ type: "board", id: board.id }}
              headingId={boardCommentsId}
              level={2}
              asked={toBoardComments}
            />
          </div>
        )}
      </CommentDrafts.Provider>
      <section
        aria-labelledby="board-settings"
        className="mx-auto max-w-3xl space-y-6"
      >
        {/* The canvas's toolbar leads here, and gives the heading the focus. */}
        <h2 id="board-settings" tabIndex={-1} className="text-lg font-semibold">
          {t("board.settings_title")}
        </h2>
        {editable ? (
          <BoardForm projectId={projectId} board={board} />
        ) : (
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
            <dt className="text-fg-muted">{t("board.slug")}</dt>
            <dd className="break-words">{board.slug}</dd>
            <dt className="text-fg-muted">{t("board.description")}</dt>
            <dd className="break-words whitespace-pre-line">
              {board.description === ""
                ? t("board.no_description")
                : board.description}
            </dd>
            <dt className="text-fg-muted">{t("board.color")}</dt>
            <dd>{colorName(t, board.color)}</dd>
          </dl>
        )}
        {editable && (
          <DeleteBoard
            projectId={projectId}
            board={board}
            onDeleting={onDeleting}
            onDeleted={last.forget}
          />
        )}
      </section>
    </div>
  );
}

const boardField = payloadField("name", "slug", "description", "color");

/**
 * The form of a board's settings, which sends what of them changed in one
 * batch, each command expecting the revision that the form shows, so that a
 * board that changed elsewhere since is not changed over (PRD FR-API-03
 * AC3). It shows the board as the page has it until the user is in it, with
 * the focus, or has changed something in it, and then as it was, so that a
 * change made elsewhere, which the page's document shows as it commits, does
 * not take away the focus, a selection, or what the user typed (FR-RT-02
 * AC3), until the focus leaves it unchanged, or it is saved (useHeld). A
 * save refused for a change made elsewhere of another field is sent again by
 * the document (PRD §7.10); one of a field that the form changes too names
 * each such field with both values, and shows the board as it is now, but
 * for what the user changed, which it keeps, as a save does that the
 * document could not send again, for how often the board changed meanwhile,
 * so that saving again keeps it, over the board as it is now, and what the
 * user changes after is over what the form shows, rather than over another
 * session's change that it did not show; using theirs shows the board as it
 * is now (useEntityForm).
 */
function BoardForm({ projectId, board }: { projectId: string; board: Board }) {
  const { t } = useTranslation();
  const form = useEntityForm(
    projectId,
    board,
    ["name", "slug", "description", "color"],
    (view, id) => view.boards.get(id),
  );
  const { commands, held, shown, against } = form;
  const refusal = refusalOf(commands.error, t, boardField, {
    slug_taken: t("board.error.slug_taken"),
  });
  useFocusRefusal(held.form, commands.error);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const expected_rev = { [against.id]: against.rev };
    // A field is sent where it is not what the board has already: as the
    // form showed it, or as the server had it once it refused the form's
    // save, which the form shows but for what the user changed.
    const typed = changedOf(
      {
        name: keptOf(String(data.get("name")), against.name),
        slug: String(data.get("slug")),
        description: keptOf(
          String(data.get("description")),
          against.description,
          true,
        ),
        color: String(data.get("color")) as Board["color"],
      },
      against,
    );
    const changes: Command[] = [
      ...(typed.name === undefined
        ? []
        : [
            {
              type: "board.rename" as const,
              payload: { id: shown.id, name: typed.name },
              expected_rev,
            },
          ]),
      ...(typed.slug === undefined
        ? []
        : [
            {
              type: "board.set_slug" as const,
              payload: { id: shown.id, slug: typed.slug },
              expected_rev,
            },
          ]),
      ...(typed.description === undefined
        ? []
        : [
            {
              type: "board.describe" as const,
              payload: { id: shown.id, description: typed.description },
              expected_rev,
            },
          ]),
      ...(typed.color === undefined
        ? []
        : [
            {
              type: "board.set_color" as const,
              payload: { id: shown.id, color: typed.color },
              expected_rev,
            },
          ]),
    ];
    form.save(changes, typed);
  };
  const fieldName = (field: string) =>
    field === "name"
      ? t("board.name")
      : field === "slug"
        ? t("board.slug")
        : field === "description"
          ? t("board.description")
          : t("board.color");
  const shownValue = (field: string, value: unknown) =>
    field === "color"
      ? colorName(t, value as Board["color"])
      : String(value ?? "");
  return (
    <div className="max-w-md space-y-4">
      <Alert
        message={form.overlaps.length > 0 ? undefined : refusal?.message}
      />
      <ConflictNotice
        form={form}
        fieldName={fieldName}
        shownValue={shownValue}
      />
      <SaveStatus form={form} />
      {/* Shown anew once what it shows of the board has changed, as once
          this form saved it, rather than showing what it was. */}
      <form
        key={held.key}
        {...held.props}
        className="space-y-4"
        onSubmit={submit}
        noValidate
      >
        <TextField
          label={t("board.name")}
          name="name"
          autoComplete="off"
          required
          maxLength={100}
          defaultValue={shown.name}
          error={refusal?.fields.name}
        />
        <TextField
          label={t("board.slug")}
          hint={t("board.slug_hint")}
          name="slug"
          autoComplete="off"
          spellCheck={false}
          required
          maxLength={64}
          defaultValue={shown.slug}
          error={refusal?.fields.slug}
        />
        <TextAreaField
          label={t("board.description")}
          name="description"
          defaultValue={shown.description}
          error={refusal?.fields.description}
        />
        <SelectField
          label={t("board.color")}
          name="color"
          defaultValue={shown.color}
          error={refusal?.fields.color}
        >
          {paletteColors.map((color) => (
            <option key={color} value={color}>
              {colorName(t, color)}
            </option>
          ))}
        </SelectField>
        <Button type="submit" variant="primary" disabled={commands.isPending}>
          {t("board.save")}
        </Button>
      </form>
    </div>
  );
}

/** The button that deletes the board to the project's trash, after the project's page. */
function DeleteBoard({
  projectId,
  board,
  onDeleting,
  onDeleted,
}: {
  projectId: string;
  board: Board;
  onDeleting: (deleting: boolean) => void;
  /** Tells that the board is deleted, before the page goes. */
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const boards = useTree(useProjectDocument(projectId)).boards;
  const [opener, setOpener] = useState<HTMLElement | null>();
  // Once the board is deleted, the page goes, and shows the board until it
  // has, rather than the page of no page.
  const deleted = useRef(false);
  return (
    <section className="space-y-2" aria-labelledby="board-delete">
      <h3 id="board-delete" className="font-semibold">
        {t("board.delete_title")}
      </h3>
      <p>{t("board.delete_intro")}</p>
      <Button
        variant="danger"
        aria-haspopup="dialog"
        onClick={(event) => {
          onDeleting(true);
          setOpener(event.currentTarget);
        }}
      >
        {t("board.delete")}
      </Button>
      {opener !== undefined && (
        <DeleteBoardDialog
          projectId={projectId}
          board={board}
          boards={boards}
          opener={opener}
          onClose={() => {
            setOpener(undefined);
            if (!deleted.current) {
              onDeleting(false);
            }
          }}
          // The page goes to the project's; a page of the board, which is
          // in the trash now, that the user goes back to finds it gone from
          // the document's tree, and shows the page of no page. Neither the
          // start page nor the server opens it next (onDeleted).
          onDeleted={() => {
            deleted.current = true;
            onDeleted();
            void navigate({
              to: "/projects/$projectId",
              params: { projectId },
              replace: true,
            });
          }}
        />
      )}
    </section>
  );
}
