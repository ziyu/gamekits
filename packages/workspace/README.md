# @gamekits/workspace

A shared, editable directory for GameKits applications and editors. File access,
content revisions and change notifications are provided by a directory provider.
Data validation, indexing and references remain in the native @gamekits/data registry.

## Start a local workspace service

Use Node 22 or newer. The service binds only to 127.0.0.1.

    gamekits-workspace /absolute/path/LingshanContent --port 4317 \
      --mount /character=/absolute/path/CharacterStudio/dist \
      --mount /combat=/absolute/path/CombatStudio/dist \
      --mount /game=/absolute/path/Lingshan/dist

Open the printed launcher URL. Its links pass a workspace query parameter to
each editor. The connection URL contains a per-service token in its fragment;
the launcher also offers a copy button. The CLI does not print the token.
Editors should remove connection credentials from displayed URLs and avoid
storing tokens in localStorage.

An editor served from a separate origin must be explicitly allowed:

    gamekits-workspace /absolute/path/Content --origin https://editor.example

The equivalent Node API is:

    import { createNodeWorkspaceServer } from "@gamekits/workspace/node";

    const service = await createNodeWorkspaceServer({
      root: "/absolute/path/Content",
      port: 4317,
      staticMounts: { "/editor": "/absolute/path/Editor/dist" },
      allowedOrigins: []
    });
    console.log(service.url);
    // Later:
    await service.close();

Static mounts are read-only. Each mount has its own explicit root. Neither the
workspace provider nor static serving follows symbolic links.

## Directory manifest

The root contains workspace.json:

    {
      "schemaVersion": 1,
      "id": "my-game.content",
      "name": "My game content",
      "packRoots": ["packs"],
      "assetRoots": ["assets"]
    }

Roots are distinct, non-overlapping relative directories. DataPack JSON files
are discovered recursively under packRoots. Asset directories contain original
files; a project's asset.definition entries reference their relative paths.
The workspace does not infer gameplay types from file names.

## Browser connection and conflict-safe saving

    import { createHttpWorkspaceProvider } from "@gamekits/workspace/browser";

    const connectionUrl = new URLSearchParams(location.search).get("workspace");
    if (!connectionUrl) throw new Error("Choose a workspace connection.");
    const provider = createHttpWorkspaceProvider({ baseUrl: connectionUrl });
    const connection = await provider.connect();
    const original = await provider.readText("packs/characters/hero.json");

    // Keep the editor's draft separately until this resolves successfully.
    const draft = original.text;
    const saved = await provider.writeText(original.path, draft, {
      expectedRevision: original.revision
    });
    const unsubscribe = provider.subscribe(event => {
      if (event.type === "change") {
        // Refresh clean documents. Mark dirty documents as externally changed.
        // event.reset means a complete rescan is necessary.
      }
    });
    unsubscribe();
    await provider.disconnect();

Every mutation requires expectedRevision. Use null only when creating a new
file. Stale writes reject with WorkspaceConflictError and code
"workspace.conflict"; path, expectedRevision and actualRevision identify the
conflict. The existing file and caller-owned draft are unchanged.
Deletion likewise requires the current revision.

The Node service serializes writes for clients sharing that authority, writes
to a temporary sibling file, syncs it and atomically replaces the target. A new
file is created without overwriting an existing path. External changes made
before commit are checked again. Portable filesystem APIs do not provide a
transaction with arbitrary external programs that ignore the service; do not
run independent editing authorities for the same root.

Subscriptions poll for directory revisions (750 ms by default). They report
created, updated and deleted paths, including changes made by external tools.
The HTTP client reports disconnection and continues polling until explicitly
disconnected. Reconnection or expired change history requests a full rescan.
No per-frame or busy polling is used.

## Load native DataPacks

### Direct browser directory

An application can also pass a directory handle obtained by its user-initiated
directory picker to createBrowserDirectoryProvider(handle, {mode: "readwrite"})
from the browser entry point. It uses the same provider API and polls for changes.
The application owns picker UI and any persisted-handle permission flow.

This mode advertises conflictScope "provider" and atomicReplace false. It detects
stale file revisions and serializes operations sharing that handle in the same
JavaScript realm; it cannot enforce atomic compare-and-swap against another tab,
origin or external tool. Use the Node authority for simultaneous editors.
Read-only mounts are available with mode "read".

Call read(path) before assetUrl(path, revision) in this mode. The URL refers to
the exact bytes already read, remains valid across external edits, and is revoked
on disconnect. Retain the provider until its preview resources have been disposed.

### Native registry candidate

    import { loadWorkspace } from "@gamekits/workspace";
    import { createNodeDirectoryProvider } from "@gamekits/workspace/node";

    const provider = createNodeDirectoryProvider({ root: "/absolute/path/Content" });
    try {
      const candidate = await loadWorkspace(provider, {
        configureRegistry(registry) {
          // Register your domain types and asset.definition here.
        },
        validateRegistry(registry) {
          // Optional synchronous or asynchronous project-level validation.
        }
      });
      // Adopt candidate.registry only after load and validation succeed.
    } finally {
      await provider.disconnect();
    }

loadWorkspace returns {manifest, registry, files, revision}. It creates a new
native DataRegistry, runs the supplied type registration, registers all packs
in one native transaction, runs project validation, and checks that the directory
revision stayed stable while reading. Invalid JSON, invalid domain data, missing
references or a concurrent edit reject the candidate. The previous successful
registry is never modified.

## Assets

Use read(path) for {bytes, revision} and assetUrl(path, revision) to create an
engine-loader URL for that exact revision. HTTP asset requests return 409 if
the file has since changed. Unversioned asset responses are not cached.
The application retains its previous valid preview until a candidate has been
validated and decoded. AssetManager still owns loaded-resource scopes and
lifetime; Workspace is not a second resource registry or renderer.

## Entry points

- @gamekits/workspace: contracts, errors, path/manifest validation, loadWorkspace.
- @gamekits/workspace/browser: HTTP provider; no Node imports.
- @gamekits/workspace/node: filesystem provider and loopback service.

The package is versioned independently; internal dependencies resolve to the
versions declared by their own workspace manifests. A repository-produced
tarball is an explicit distribution artifact and does not imply that this
package/version has been published to npm. Consumers of such a tarball should
record its source commit and SHA-256. pnpm pack resolves workspace dependencies
to the real matching package versions.
