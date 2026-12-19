import type { Variable } from "@storycreep/shared/api";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { commentCountsQuery, openOf } from "../comments/queries";
import { ContentTree, FilterField, itemButton } from "../content/ContentTree";
import { typeName } from "../content/ValueField";
import {
  useDocumentState,
  useProjectDocument,
  useTree,
} from "../document/react";
import { editsProject, loadParts, projectQuery } from "../project/queries";
import { buildTree, itemsInOrder } from "../project/tree";
import { canonicalId } from "../shell/found";
import { Button } from "../ui/Button";
import type { Opener } from "../ui/Dialog";
import { SelectField } from "../ui/Field";
import { Page, Status } from "../ui/Page";
import { besidePanel, Panel, usePanelItem } from "../ui/Panel";
import { CreateVariableDialog } from "../variables/CreateVariableDialog";
import { scopeName } from "../variables/fields";
import {
  OrganiseVariables,
  type RowText,
} from "../variables/OrganiseVariables";
import {
  type Count,
  totalOf,
  useVariableUsageCounts,
} from "../variables/usageCounts";
import { VariablePanel } from "../variables/VariablePanel";

/** The search of the page: the variable whose panel is open, if any. */
interface VariablesSearch {
  variable?: string;
}

export const Route = createFileRoute("/projects/$projectId/variables")({
  validateSearch: (search: Record<string, unknown>): VariablesSearch =>
    typeof search.variable === "string" && search.variable !== ""
      ? { variable: canonicalId("variable", search.variable) }
      : {},
  // The variables, and the boards, which a board's variable is of.
  loader: ({ context, params }) =>
    loadParts(context, params.projectId, ["variables", "tree"]),
  // As for the tree of the project's boards (projects.$projectId.index.tsx).
  gcTime: 0,
  // The page of another project's variables, which the history may go to
  // from one's, is shown anew, rather than with what the page held of the
  // one before: its filter, its sort, and what the user changed in its
  // Organise, whose variables that project does not have.
  remountDeps: ({ params }) => params.projectId,
  component: VariablesPage,
});

/** The value of the choice of the scope filter that shows every variable. */
const anyScope = "";
/** The value of the choice of the scope filter that shows the global variables. */
const globalScope = "global";

/** How the list orders the variables: in the tree of their folders, or by how many sites use them, the most or the least first (PRD FR-VAR-05). */
type Sort = "tree" | "most" | "least";

/** Orders two strings by their code units, as the same on every device. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// A project's variables (PRD FR-VAR-01 to FR-VAR-05): the list of them in the
// tree of their folders, which a filter narrows to those whose key or
// description holds its text, and to a scope, and which may list them by how
// many sites use them instead, the most or the least first, flat, each with
// its folder and its counts; and the panel of the one that the page's
// address names, beside the list, or a sheet over it on a narrow window
// (NFR-TOUCH-06). An editor organises the variables that the list shows
// (OrganiseVariables): their descriptions, and the folders of those that
// they tick, saved in one batch. It shows them as the project's document has
// them, so that a change that another session makes shows as it commits.
function VariablesPage() {
  const { t } = useTranslation();
  const { projectId } = Route.useParams();
  const { variable: selectedId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const project = useSuspenseQuery(projectQuery(projectId)).data;
  const editable =
    editsProject(project.role) && project.archived_at === undefined;
  const doc = useProjectDocument(projectId);
  const variables = useDocumentState(doc, (state) => state.view.variables);
  const commentCounts = useQuery(commentCountsQuery(doc)).data;
  const folders = useDocumentState(doc, (state) => state.view.folders);
  const boardData = useTree(doc);
  // The project's boards, in the order of their tree.
  const boards = useMemo(
    () =>
      itemsInOrder(buildTree(boardData.folders, boardData.boards)).map(
        (node) => node.item,
      ),
    [boardData],
  );
  const tree = useMemo(
    () =>
      buildTree(
        [...folders.values()].filter((f) => f.kind === "variable"),
        [...variables.values()],
        (variable: Variable) => variable.key,
      ),
    [folders, variables],
  );
  const boardNames = useMemo(
    () => new Map(boards.map((board) => [board.id, board.name])),
    [boards],
  );
  // The filter's text, which the list follows in a transition, so that
  // typing in the filter of a thousand variables stays quick (FilterField),
  // and its scope, which the list follows once it can. A board that the
  // user chose, which the list of boards no longer has, as one that went to
  // the trash elsewhere, is none of the choices, so the filter is of every
  // scope then, as its choice shows.
  const [filter, setFilter] = useState("");
  const [chosenScope, setScope] = useState(anyScope);
  const scope =
    chosenScope === anyScope ||
    chosenScope === globalScope ||
    boardNames.has(chosenScope)
      ? chosenScope
      : anyScope;
  const shownScope = useDeferredValue(scope);
  // The variables in the order of the tree, which the filter does not walk
  // again at each key.
  const ordered = useMemo(() => itemsInOrder(tree), [tree]);
  const matches = useMemo(() => {
    const text = filter.trim().toLocaleLowerCase();
    if (text === "" && shownScope === anyScope) {
      return undefined;
    }
    return ordered.filter(({ item }) => {
      const inScope =
        shownScope === anyScope ||
        (shownScope === globalScope
          ? item.scope === "global"
          : item.board_id === shownScope);
      return (
        inScope &&
        (text === "" ||
          item.key.toLocaleLowerCase().includes(text) ||
          item.description.toLocaleLowerCase().includes(text))
      );
    });
  }, [ordered, filter, shownScope]);
  // Closing the panel once its variable has been deleted replaces the
  // address that named it, as a board's deletion does, so that Back does
  // not show it as not found. Opening or closing a panel leaves the page
  // scrolled as it was, rather than at its top, as the router leaves a page
  // that it shows anew, so that the list's item that opened the panel, which
  // gets the focus back once it closes, stays in view.
  const select = (id: string | undefined, replace = false) =>
    void navigate({
      search: id === undefined ? {} : { variable: id },
      replace,
      resetScroll: false,
    });
  const [creating, setCreating] = useState<{
    parentId: string | undefined;
    opener: Opener;
  }>();
  const [created, setCreated] = useState<string>();
  // While a variable's deletion is open, its panel shows it as it was.
  const { shown, onDeleting } = usePanelItem(variables, selectedId);
  const listId = useId();
  const scopeOf = (variable: Variable) =>
    scopeName(t, variable.scope, boardNames.get(variable.board_id ?? ""));
  // The order of the list, and the counts that it sorts by, read once it
  // sorts by them, and while it does: until they are at hand, it shows the
  // tree's order, and says why.
  const [sort, setSort] = useState<Sort>("tree");
  const counted = useVariableUsageCounts(doc, sort !== "tree");
  const counts =
    sort === "tree" || typeof counted === "string" ? undefined : counted.value;
  const listed = useMemo(() => {
    if (counts === undefined) {
      return matches;
    }
    const sign = sort === "most" ? -1 : 1;
    return [...(matches ?? ordered)].sort(
      (a, b) =>
        sign * (totalOf(counts.get(a.id)) - totalOf(counts.get(b.id))) ||
        compareText(a.name, b.name) ||
        compareText(a.id, b.id),
    );
  }, [counts, matches, ordered, sort]);
  const usageOf = (variable: Variable) => {
    const count: Count | undefined = counts?.get(variable.id);
    return counts === undefined
      ? undefined
      : t("variables.item_usages", {
          reads: count?.reads ?? 0,
          writes: count?.writes ?? 0,
        });
  };
  // What Organise's row of a variable shows, which changes only with what it
  // shows, so that Organise formats it again only then (OrganiseVariables'
  // textOf).
  const textOf = useCallback(
    (variable: Variable): RowText => {
      const count = counts?.get(variable.id);
      return {
        detail: t("variables.item_detail", {
          type: typeName(t, variable.type),
          scope: scopeName(
            t,
            variable.scope,
            boardNames.get(variable.board_id ?? ""),
          ),
        }),
        usage:
          counts === undefined
            ? undefined
            : t("variables.item_usages", {
                reads: count?.reads ?? 0,
                writes: count?.writes ?? 0,
              }),
      };
    },
    [t, boardNames, counts],
  );
  // Whether the editor organises the variables, while which the list is
  // the form that does it, and no panel is shown. The form's heading has the
  // focus as it opens, in place of the button that opened it, which it takes
  // away, and that button has the focus back once it closes (WCAG 2.4.3), or
  // the list's heading, where the user may no longer change the project, as
  // once another session archived it, which the button goes with. The form
  // stays meanwhile, with what the user changed in it, and says that it
  // cannot be saved (OrganiseVariables' editable), rather than go with it
  // unseen.
  const [organising, setOrganising] = useState(false);
  const organise = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [moveFocus, setMoveFocus] = useState(false);
  useEffect(() => {
    if (moveFocus) {
      (organising
        ? heading.current
        : (organise.current ?? heading.current)
      )?.focus();
      setMoveFocus(false);
    }
  }, [moveFocus, organising]);
  // The folders that the user closed, which the page keeps, as Organise
  // takes the tree's place for a while.
  const closedFolders = useState<ReadonlySet<string>>(() => new Set());
  const header = (newFolder: ((opener: Opener) => void) | undefined) => (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2
          id={listId}
          ref={heading}
          tabIndex={organising || !editable ? -1 : undefined}
          className="flex-1 text-lg font-semibold"
        >
          {organising ? t("variables.organise_title") : t("variables.list")}
        </h2>
        {editable && newFolder !== undefined && (
          <>
            <Button
              variant="primary"
              aria-haspopup="dialog"
              onClick={(event) =>
                setCreating({
                  parentId: undefined,
                  opener: event.currentTarget,
                })
              }
            >
              {t("variables.new")}
            </Button>
            <Button
              aria-haspopup="dialog"
              onClick={(event) => newFolder(event.currentTarget)}
            >
              {t("boards.new_folder")}
            </Button>
            <Button
              ref={organise}
              onClick={() => {
                if (selectedId !== undefined) {
                  select(undefined);
                }
                setOrganising(true);
                setMoveFocus(true);
              }}
            >
              {t("variables.organise")}
            </Button>
          </>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {/* Organise shows the header anew, in place of the tree's: the
            field starts from the text that the list is filtered by. */}
        <FilterField
          label={t("variables.filter")}
          initial={filter}
          onFilter={setFilter}
        />
        <SelectField
          label={t("variables.filter_scope")}
          value={scope}
          onChange={(event) => setScope(event.currentTarget.value)}
        >
          <option value={anyScope}>{t("variables.any_scope")}</option>
          <option value={globalScope}>{t("variable.scope_global")}</option>
          {boards.map((board) => (
            <option key={board.id} value={board.id}>
              {t("variable.scope_of", { board: board.name })}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("variables.sort")}
          value={sort}
          onChange={(event) => setSort(event.currentTarget.value as Sort)}
        >
          <option value="tree">{t("variables.sort_tree")}</option>
          <option value="most">{t("variables.sort_most")}</option>
          <option value="least">{t("variables.sort_least")}</option>
        </SelectField>
      </div>
      <Status
        message={
          created === undefined
            ? undefined
            : t("variables.created", { key: created })
        }
      />
      <p role="status" className="text-fg-muted">
        {matches === undefined
          ? t("variables.count", { count: variables.size })
          : t("variables.matching", {
              count: matches.length,
              total: variables.size,
            })}
      </p>
      {sort !== "tree" && counted === "reading" && (
        <p className="text-fg-muted">{t("variables.counts_reading")}</p>
      )}
      {sort !== "tree" && counted === "unread" && (
        <p className="text-fg-muted">{t("offline.analysis.unread_short")}</p>
      )}
      {sort !== "tree" && counted === "refused" && (
        <p className="text-fg-muted">{t("variables.counts_refused")}</p>
      )}
      {!organising && selectedId !== undefined && shown === undefined && (
        <p className="text-fg-muted">{t("variables.not_found")}</p>
      )}
    </>
  );
  const panelShown = organising ? undefined : shown;
  return (
    <Page
      title={t("variables.title")}
      documentTitle={t("variables.page_title", { project: project.name })}
      width="wide"
    >
      <p className="text-fg-muted">{t("variables.intro")}</p>
      <div className={panelShown === undefined ? "" : besidePanel}>
        <section aria-labelledby={listId} className="min-w-0 space-y-4">
          {organising ? (
            <>
              {header(undefined)}
              <OrganiseVariables
                projectId={projectId}
                rows={listed ?? ordered}
                variables={variables}
                tree={tree}
                textOf={textOf}
                labelledBy={listId}
                editable={editable}
                onClose={() => {
                  setOrganising(false);
                  setMoveFocus(true);
                }}
              />
            </>
          ) : (
            <ContentTree
              projectId={projectId}
              tree={tree}
              folderKind="variable"
              editable={editable}
              labelledBy={listId}
              matches={listed}
              selected={selectedId}
              onSelect={select}
              newItemHere={t("variables.new_here")}
              onCreateIn={(parentId, opener) =>
                setCreating({ parentId, opener })
              }
              renderItem={(variable) => {
                // How many of its threads of comments are open (plan item
                // 74), which its panel shows, and, while the list is sorted
                // by them, how many sites read it and write it.
                const open = openOf(commentCounts, variable.id);
                const usage = usageOf(variable);
                return (
                  <>
                    <span className="font-mono break-all">{variable.key}</span>
                    <span className="text-sm break-words text-fg-muted">
                      {t("variables.item_detail", {
                        type: typeName(t, variable.type),
                        scope: scopeOf(variable),
                      })}
                    </span>
                    {usage !== undefined && (
                      <span className="text-sm text-fg-muted">{usage}</span>
                    )}
                    {open > 0 && (
                      <span className="text-sm text-fg-muted">
                        {t("variables.item_comments", { count: open })}
                      </span>
                    )}
                  </>
                );
              }}
              header={header}
              closedFolders={closedFolders}
            />
          )}
          {variables.size === 0 && tree.top.length === 0 && (
            <p className="text-fg-muted">{t("variables.empty")}</p>
          )}
        </section>
        {panelShown !== undefined && (
          <Panel
            key={panelShown.id}
            title={panelShown.key}
            subtitle={scopeOf(panelShown)}
            onClose={() => select(undefined)}
            returnFocus={() => itemButton(panelShown.id)}
          >
            <VariablePanel
              project={project}
              variable={panelShown}
              boards={boards}
              tree={tree}
              editable={editable}
              onDeleting={onDeleting}
              onDeleted={() => select(undefined, true)}
            />
          </Panel>
        )}
      </div>
      {creating !== undefined && (
        <CreateVariableDialog
          projectId={projectId}
          boards={boards}
          tree={tree}
          parentId={creating.parentId}
          opener={creating.opener}
          onClose={() => setCreating(undefined)}
          onCreated={(id, key) => {
            setCreated(key);
            select(id);
          }}
        />
      )}
    </Page>
  );
}
