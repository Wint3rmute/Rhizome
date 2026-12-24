// A `ProjectStore` that forwards to a store built on first use. The app's
// store depends on the instance (browser-only, or a server), which is known
// only once `GET /api/instance` has answered; forwarding lets the store be
// one constant that every module can import when it loads.
import type { CreateProjectOptions, EditStart, ProjectStore } from "./store";
import type { FileReplacement } from "./operations";
import type { FsDirectory, FsFile, FsNode, Project } from "./types";

export class DeferredProjectStore implements ProjectStore {
  private readonly build: () => Promise<ProjectStore>;
  private target: ProjectStore | null = null;
  private pending: Promise<ProjectStore> | null = null;

  constructor(build: () => Promise<ProjectStore>) {
    this.build = build;
  }

  /** The real store, built by the first call that needs it. */
  private store(): Promise<ProjectStore> {
    if (this.target !== null) return Promise.resolve(this.target);
    this.pending ??= this.build().then(
      (store) => {
        this.target = store;
        return store;
      },
      (error: unknown) => {
        // Not kept: the next call tries again.
        this.pending = null;
        throw error;
      },
    );
    return this.pending;
  }

  async listProjects(): Promise<Project[]> {
    return (await this.store()).listProjects();
  }

  async createProject(
    name: string,
    options?: CreateProjectOptions,
  ): Promise<Project> {
    return (await this.store()).createProject(name, options);
  }

  async renameProject(id: string, name: string): Promise<Project> {
    return (await this.store()).renameProject(id, name);
  }

  async abandonProject(id: string): Promise<void> {
    return (await this.store()).abandonProject(id);
  }

  async deleteProject(id: string): Promise<void> {
    return (await this.store()).deleteProject(id);
  }

  async listNodes(projectId: string, since?: EditStart): Promise<FsNode[]> {
    return (await this.store()).listNodes(projectId, since);
  }

  /** Before the store exists nothing was shown that could be outdated. */
  startEdit(projectId: string): EditStart {
    return this.target?.startEdit?.(projectId) ?? { refusals: 0, takenIn: 0 };
  }

  async writeFiles(
    projectId: string,
    entries: { path: string; content?: string }[],
    since?: EditStart,
  ): Promise<void> {
    return (await this.store()).writeFiles(projectId, entries, since);
  }

  async replaceFiles(
    projectId: string,
    files: readonly FileReplacement[],
    since?: EditStart,
  ): Promise<void> {
    return (await this.store()).replaceFiles(projectId, files, since);
  }

  async createFile(
    projectId: string,
    parentId: string | null,
    name: string,
    content: string,
    since?: EditStart,
  ): Promise<FsFile> {
    return (await this.store()).createFile(
      projectId,
      parentId,
      name,
      content,
      since,
    );
  }

  async createDirectory(
    projectId: string,
    parentId: string | null,
    name: string,
    since?: EditStart,
  ): Promise<FsDirectory> {
    return (await this.store()).createDirectory(
      projectId,
      parentId,
      name,
      since,
    );
  }

  async updateFileContent(
    projectId: string,
    fileId: string,
    content: string,
    since?: EditStart,
  ): Promise<void> {
    return (await this.store()).updateFileContent(
      projectId,
      fileId,
      content,
      since,
    );
  }

  async renameNode(
    projectId: string,
    nodeId: string,
    name: string,
    since?: EditStart,
  ): Promise<void> {
    return (await this.store()).renameNode(projectId, nodeId, name, since);
  }

  async moveNode(
    projectId: string,
    nodeId: string,
    newParentId: string | null,
    since?: EditStart,
  ): Promise<void> {
    return (await this.store()).moveNode(projectId, nodeId, newParentId, since);
  }

  async deleteNode(
    projectId: string,
    nodeId: string,
    since?: EditStart,
  ): Promise<void> {
    return (await this.store()).deleteNode(projectId, nodeId, since);
  }

  async pin(projectId: string, query: string): Promise<void> {
    await (await this.store()).pin?.(projectId, query);
  }

  evict(projectId: string, movedTo?: string): void {
    this.target?.evict?.(projectId, movedTo);
  }

  async refreshList(): Promise<void> {
    await (await this.store()).refreshList?.();
  }

  version(projectId: string): string | null {
    return this.target?.version?.(projectId) ?? null;
  }

  outdated(projectId: string): boolean {
    return this.target?.outdated?.(projectId) ?? false;
  }

  /** Nothing is cached before the store exists, so there is nothing to drop. */
  invalidate(): void {
    this.target?.invalidate();
  }
}
