// The sample project as the demo opens it (PRD FR-PUB-03, FR-PROJ-05, plan
// note N149): its authoring export, server/internal/sample, which a server
// imports as a project of its own (package importer), read here as the
// project's document (document/doc.ts), every entity as the server's API
// answers it once it has imported the archive, but for the IDs, which are
// the archive's own, so that a link into the demo leads to the same page in
// every tab, and for the expressions, of which the document has the source
// alone, as of one saved offline, which the page compiles itself. The
// project's owner is the demo's visitor, of an account and a workspace that
// no server has. demo.spec.ts holds the document to what a server answers of
// the sample that it imports.

import type {
  AccountBody,
  Attribute,
  Board,
  BranchOutput,
  Component,
  ComponentType,
  Connection,
  Expression,
  Folder,
  InstanceBody,
  MuteItem,
  Node,
  ProjectBody,
  RichTextDoc,
  SignedInBody,
  Variable,
} from "@storycreep/shared/api";
import { boardPart, type Doc, muteKey, projectOf } from "../document/doc";
import { projectParts } from "../document/whole";
import { compareChildren } from "../project/orderkey";
import { readZip } from "../releases/zip";
import type { Workspace } from "../workspace/queries";

/** What the archive holds of the sample, a section to a file (schema/authoring/v1): no more than the document reads of it. */
interface Archive {
  authoring: { exportedAt: string; project: { id: string } };
  project: {
    name: string;
    slug: string;
    description: string;
    settings: {
      default_locale: string;
      entry: ProjectBody["entry"];
      publish_min_role: ProjectBody["publish_min_role"];
    };
  };
  folders: {
    id: string;
    kind: Folder["kind"];
    parentId?: string;
    name: string;
    order: string;
  }[];
  boards: {
    id: string;
    folderId?: string;
    order: string;
    name: string;
    slug: string;
    description: string;
    color: Board["color"];
    entryNodeId?: string;
  }[];
  variables: {
    id: string;
    scope: Variable["scope"];
    boardId?: string;
    folderId?: string;
    order: string;
    key: string;
    type: Variable["type"];
    default: Variable["default"];
    description: string;
    resetOnEnter: boolean;
  }[];
  component_types: {
    id: string;
    key: string;
    name: string;
    icon: ComponentType["icon"];
    attributes: {
      id: string;
      order: string;
      key: string;
      name: string;
      type: Attribute["type"];
      enumOptions?: string[];
      default: Attribute["default"];
      isRuntime: boolean;
    }[];
  }[];
  components: {
    id: string;
    componentTypeId: string;
    folderId?: string;
    order: string;
    key: string;
    name: string;
    description?: RichTextDoc;
    values: Component["attributes"];
  }[];
  nodes: {
    id: string;
    boardId: string;
    type: Node["type"];
    kind?: Node["kind"];
    title: string;
    text?: RichTextDoc;
    speakerId?: string;
    color: Node["color"];
    tags: string[];
    x: number;
    y: number;
    width?: number;
    height?: number;
    isEnding: boolean;
    targetBoardId?: string;
    targetNodeId?: string;
  }[];
  branch_outputs: {
    id: string;
    nodeId: string;
    kind: BranchOutput["kind"];
    order?: string;
  }[];
  connections: {
    id: string;
    boardId: string;
    fromNodeId: string;
    fromOutputId?: string;
    toNodeId: string;
    order: string;
    label?: RichTextDoc;
  }[];
  expressions: {
    ownerId: string;
    field: ExpressionField;
    source: string;
  }[];
  validation_mutes: {
    ownerType: MuteItem["entity_type"];
    ownerId: string;
    code: MuteItem["code"];
    reason: string;
  }[];
}

/** The fields of the entities that hold expressions, as the archive names them, and the API does. */
type ExpressionField = "on_enter" | "on_exit" | "condition" | "on_traverse";

/** The sections of the archive that hold a list of items. */
type Section = Exclude<keyof Archive, "authoring" | "project">;

/** The visitor's own IDs, of the account and the workspace that the demo's project is of, which no server has given anything. */
const visitorId = "usr_0000000000000000000000000D";
const workspaceId = "ws_0000000000000000000000000D";

/** The sample, as the demo opens it. */
export interface Sample {
  /** The project's document, which holds the whole of it, as of seq 1. */
  doc: Doc;
  /** The project, of the visitor's, as its owner. */
  project: ProjectBody;
  workspace: Workspace;
  /** The visitor, whose session no server has. */
  account: AccountBody;
  session: SignedInBody;
  instance: InstanceBody;
  /** The board that the demo opens at, the project's entry. */
  entry: string;
}

/** Leaves the keys of value whose value is undefined out of it, as JSON does, so that an entity has no key that the API's would not. */
function defined<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as T;
}

/** Returns entities by their IDs. */
function byId<T extends { id: string }>(
  entities: readonly T[],
): ReadonlyMap<string, T> {
  return new Map(entities.map((e) => [e.id, e]));
}

/** The empty text, as the server stores it. */
const emptyText: RichTextDoc = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

/** Returns what the demo opens of archive, the bytes of the sample's authoring export. */
export async function readSample(
  archive: Uint8Array<ArrayBuffer>,
): Promise<Sample> {
  const files = await readZip(archive);
  const text = new TextDecoder();
  const read = (path: string): unknown => {
    const file = files.get(path);
    if (file === undefined) {
      throw new Error(`The sample's archive has no ${path}.`);
    }
    return JSON.parse(text.decode(file));
  };
  const items = <S extends Section>(section: S): Archive[S] =>
    (read(`draft/${section}.json`) as { items: Archive[S] }).items;

  const { exportedAt, project: named } = read(
    "authoring.json",
  ) as Archive["authoring"];
  const about = read("draft/project.json") as Archive["project"];
  const projectId = named.id;
  const at = exportedAt;
  /** What every entity has, as one just made. */
  const made = { created_at: at, updated_at: at, rev: 1 };
  const own = { ...made, project_id: projectId };

  const expressions = new Map<
    string,
    Partial<Record<ExpressionField, Expression>>
  >();
  for (const { ownerId, field, source } of items("expressions")) {
    expressions.set(ownerId, {
      ...expressions.get(ownerId),
      [field]: { source, is_valid: false },
    });
  }

  const outputs = new Map<string, BranchOutput[]>();
  for (const o of items("branch_outputs")) {
    outputs.set(o.nodeId, [
      ...(outputs.get(o.nodeId) ?? []),
      defined<BranchOutput>({
        ...made,
        id: o.id,
        node_id: o.nodeId,
        kind: o.kind,
        order: o.order,
        ...expressions.get(o.id),
      }),
    ]);
  }
  /** Returns the outputs of a branch in the order that it tries them, its else last, as the server lists them. */
  const outputsOf = (nodeId: string) =>
    (outputs.get(nodeId) ?? []).sort((a, b) =>
      a.order === undefined || b.order === undefined
        ? Number(a.order === undefined) - Number(b.order === undefined)
        : compareChildren(
            { id: a.id, order: a.order },
            { id: b.id, order: b.order },
          ),
    );

  const boards = items("boards").map((b) =>
    defined<Board>({
      ...own,
      id: b.id,
      folder_id: b.folderId,
      order: b.order,
      name: b.name,
      slug: b.slug,
      description: b.description,
      color: b.color,
      entry_node_id: b.entryNodeId,
    }),
  );
  const nodes = items("nodes").map((n) =>
    defined<Node>({
      ...own,
      id: n.id,
      board_id: n.boardId,
      type: n.type,
      kind: n.kind,
      title: n.title,
      text: n.text,
      speaker_component_id: n.speakerId,
      color: n.color,
      tags: n.tags,
      position: { x: n.x, y: n.y },
      size:
        n.width === undefined || n.height === undefined
          ? undefined
          : { width: n.width, height: n.height },
      is_ending: n.isEnding,
      target:
        n.targetBoardId === undefined
          ? undefined
          : defined({ board_id: n.targetBoardId, node_id: n.targetNodeId }),
      outputs: n.type === "branch" ? outputsOf(n.id) : undefined,
      ...expressions.get(n.id),
    }),
  );

  const project: ProjectBody = {
    created_at: at,
    updated_at: at,
    rev: 1,
    id: projectId,
    workspace_id: workspaceId,
    name: about.name,
    slug: about.slug,
    description: about.description,
    default_locale: about.settings.default_locale,
    entry: about.settings.entry,
    publish_min_role: about.settings.publish_min_role,
    role: "owner",
    seq: 1,
  };
  const entry = project.entry.board_id;
  if (entry === undefined) {
    throw new Error("The sample has no entry board.");
  }

  const mutes = items("validation_mutes").map(
    (m): MuteItem => ({
      code: m.code,
      entity_id: m.ownerId,
      entity_type: m.ownerType,
      mute: { muted_at: at, reason: m.reason },
    }),
  );
  const doc: Doc = {
    seq: project.seq,
    project: projectOf(project),
    folders: byId(
      items("folders").map((f) =>
        defined<Folder>({
          ...own,
          id: f.id,
          kind: f.kind,
          parent_id: f.parentId,
          name: f.name,
          order: f.order,
        }),
      ),
    ),
    boards: byId(boards),
    nodes: byId(nodes),
    connections: byId(
      items("connections").map((c) =>
        defined<Connection>({
          ...own,
          id: c.id,
          board_id: c.boardId,
          from_node_id: c.fromNodeId,
          from_port: c.fromOutputId ?? "out",
          to_node_id: c.toNodeId,
          order: c.order,
          label: c.label ?? emptyText,
          ...expressions.get(c.id),
        }),
      ),
    ),
    annotations: new Map(),
    variables: byId(
      items("variables").map((v) =>
        defined<Variable>({
          ...own,
          id: v.id,
          scope: v.scope,
          board_id: v.boardId,
          folder_id: v.folderId,
          order: v.order,
          key: v.key,
          type: v.type,
          default: v.default,
          description: v.description,
          reset_on_enter: v.resetOnEnter,
        }),
      ),
    ),
    componentTypes: byId(
      items("component_types").map((t) =>
        defined<ComponentType>({
          ...own,
          id: t.id,
          key: t.key,
          name: t.name,
          icon: t.icon,
          attributes: t.attributes.map((a) =>
            defined<Attribute>({
              ...made,
              id: a.id,
              component_type_id: t.id,
              order: a.order,
              key: a.key,
              name: a.name,
              type: a.type,
              options: a.enumOptions,
              default: a.default,
              runtime: a.isRuntime,
            }),
          ),
        }),
      ),
    ),
    components: byId(
      items("components").map((c) =>
        defined<Component>({
          ...own,
          id: c.id,
          component_type_id: c.componentTypeId,
          folder_id: c.folderId,
          order: c.order,
          key: c.key,
          name: c.name,
          description: c.description ?? emptyText,
          attributes: c.values,
        }),
      ),
    ),
    mutes: new Map(mutes.map((m) => [muteKey(m.entity_id, m.code), m])),
    parts: new Set([...projectParts, ...boards.map((b) => boardPart(b.id))]),
    gone: new Map(),
  };

  return {
    doc,
    project,
    entry,
    workspace: {
      id: workspaceId,
      name: about.name,
      slug: about.slug,
      role: "owner",
      default_locale: project.default_locale,
      membership: true,
      two_factor_required: false,
    },
    account: {
      id: visitorId,
      display_name: "",
      email: "",
      email_verified: false,
      instance_admin: false,
      mention_emails: false,
      shortcuts: {},
      two_factor: { enabled: false, recovery_codes_remaining: 0 },
    },
    session: {
      user_id: visitorId,
      // No request is made, so none needs a token.
      csrf_token: "",
      session: {
        id: "ses_0000000000000000000000000D",
        current: true,
        created_at: at,
        last_seen_at: at,
        expires_at: at,
        idle_expires_at: at,
      },
    },
    instance: {
      default_locale: "en",
      email_configured: false,
      setup_pending: false,
      signup_policy: "open",
    },
  };
}
