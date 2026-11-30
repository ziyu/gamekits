import { GameError } from "@gamekits/core";

export class WorkspaceError extends GameError {
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(code, message, details);
    this.name = "WorkspaceError";
  }
}

export class WorkspaceConflictError extends WorkspaceError {
  readonly path: string;
  readonly expectedRevision: string | null;
  readonly actualRevision: string | null;

  constructor(path: string, expectedRevision: string | null, actualRevision: string | null) {
    super("workspace.conflict", "The file changed; the draft was not saved: " + path, {
      path,
      expectedRevision,
      actualRevision
    });
    this.name = "WorkspaceConflictError";
    this.path = path;
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

export function workspaceFailure(error: unknown, path?: string): WorkspaceError {
  if (error instanceof WorkspaceError) return error;
  const code = (error as { code?: string } | undefined)?.code;
  return new WorkspaceError(
    code === "ENOENT" ? "workspace.not_found" : "workspace.io",
    error instanceof Error ? error.message : String(error),
    path === undefined ? {} : { path }
  );
}
