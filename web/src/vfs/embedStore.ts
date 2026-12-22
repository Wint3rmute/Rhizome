// The `ProjectStore` of an embed opened through an embed link
// (`…/embed/<view>#share=rhz_share_…`, proposal 0007). It holds what the
// link shows, read once from `GET /api/embed` with the token as a bearer
// token: the project's `main.hcl` and one view's file, at the state the link
// pins. Nothing else of the project is readable with the token, and an embed
// never writes, so every change is refused.
//
// The project is listed under the id the page's URL names, so the project
// layout finds it even when the project moved since the link was made.
import type { EmbedView } from "../embeds/embeds";
import { nodesOf, type ServerFile } from "./serverStore";
import type { ProjectStore } from "./store";
import type { FsDirectory, FsFile, FsNode, Project } from "./types";

/** The refusal for every change: embeds are read-only. */
function readOnly(): Promise<never> {
  return Promise.reject(new Error("An embed is read-only"));
}

/** A read-only store holding one embed link's files. */
export class EmbedProjectStore implements ProjectStore {
  /** What the link shows; null when it does not work. */
  readonly embed: EmbedView | null;
  /** Why the link does not work, when it does not. */
  readonly error: string | null;
  private readonly project: Project | null;
  private readonly nodes: FsNode[];

  /**
   * A store for `embed` listed as `projectId`, or an empty one carrying
   * `error` when the link does not work.
   */
  constructor(
    projectId: string,
    embed: EmbedView | null,
    error: string | null = null,
  ) {
    this.embed = embed;
    this.error =
      embed === null ? (error ?? "This embed link does not work") : null;
    if (embed === null) {
      this.project = null;
      this.nodes = [];
      return;
    }
    const updatedAt =
      embed.files.find((file) => file.updatedAt !== undefined)?.updatedAt ??
      new Date(0).toISOString();
    this.project = {
      id: projectId,
      name: embed.project.name,
      createdAt: updatedAt,
      updatedAt,
      role: "viewer",
    };
    const files: ServerFile[] = embed.files.map((file) => ({
      path: file.path,
      ...(file.content !== undefined && { content: file.content }),
      ...(file.updatedAt !== undefined && { updatedAt: file.updatedAt }),
    }));
    this.nodes = nodesOf(this.project, files);
  }

  /** The view file's path under `views/`, as the embed page names it. */
  get diagramPath(): string | null {
    return this.embed?.path.replace(/^views\//, "") ?? null;
  }

  listProjects(): Promise<Project[]> {
    return Promise.resolve(this.project === null ? [] : [this.project]);
  }

  listNodes(projectId: string): Promise<FsNode[]> {
    if (this.project?.id !== projectId) {
      return Promise.reject(new Error(`No project ${projectId}`));
    }
    return Promise.resolve(this.nodes.map((node) => ({ ...node })));
  }

  createProject(): Promise<Project> {
    return readOnly();
  }

  renameProject(): Promise<Project> {
    return readOnly();
  }

  abandonProject(): Promise<void> {
    return readOnly();
  }

  deleteProject(): Promise<void> {
    return readOnly();
  }

  writeFiles(): Promise<void> {
    return readOnly();
  }

  replaceFiles(): Promise<void> {
    return readOnly();
  }

  createFile(): Promise<FsFile> {
    return readOnly();
  }

  createDirectory(): Promise<FsDirectory> {
    return readOnly();
  }

  updateFileContent(): Promise<void> {
    return readOnly();
  }

  renameNode(): Promise<void> {
    return readOnly();
  }

  moveNode(): Promise<void> {
    return readOnly();
  }

  deleteNode(): Promise<void> {
    return readOnly();
  }

  invalidate(): void {
    // Nothing to drop: the link's files never change while the page is open.
  }
}

/** The project id an embed page's path names (`…/projects/<ns>/<slug>/embed/…`). */
export function embedProjectIdOf(pathname: string): string | null {
  const match = /\/projects\/([^/]+)\/([^/]+)\/embed(?:\/|$)/.exec(pathname);
  if (match === null) return null;
  const [, namespace, slug] = match;
  if (namespace === undefined || slug === undefined) return null;
  return `${decodeURIComponent(namespace)}/${decodeURIComponent(slug)}`;
}
