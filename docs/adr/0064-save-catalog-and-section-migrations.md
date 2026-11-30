# ADR 0064: Save catalog operations and independent section migrations

## Status

Accepted.

## Context

Games need to rename, inspect and export multiple slots without restoring them. Capturing the active game to rename a different slot risks replacing its progress. Treating catalog reads as accepted checkpoint reads can also let an outdated session overwrite a newer checkpoint. Contributor schemas evolve independently of the shared envelope schema, so requiring an envelope version bump for every game section leads to unrelated migrations and application-owned migration pipelines.

## Decision

- SaveManager owns metadata validation, checksum regeneration, raw export and the sequencing of envelope and section migrations. Game packages own the actual domain transforms and current-content hydration rules. UI only presents those operations.
- `peek` reads opaque stored bytes without accepting a new gameplay revision. `replace` compares expected bytes and atomically commits bytes and metadata. Metadata edits fail when the store lacks these capabilities; a non-atomic read/write fallback is forbidden.
- IndexedDB replacement compares bytes before preparation and revision inside the commit transaction. A successful metadata edit forwards an already accepted lease only when it referred to the exact source checkpoint. It does not promote a stale or unread session, and it preserves the previous gameplay backup.
- Renaming changes slot metadata only. Creation and gameplay update timestamps are preserved; ordinary saves preserve omitted metadata and creation time. Catalog summaries include encoded byte size.
- Section migrations are explicit directed paths scoped to stable section ids. They run on isolated data before contributor validation or restore, keep the native envelope version independent, and do not persist implicitly. Unsupported versions and missing migration paths remain errors.
- Export returns the store's selected opaque bytes without decoding the envelope. Downloading cannot accept a newer checkpoint revision. The application chooses how to present damaged or unsupported saves and how to name a downloaded file.

## Consequences

Existing SaveStore implementations remain valid for save/load; catalog mutation requires explicit optional capabilities. Memory and IndexedDB provide safe replacements. Generic platform key-value and file stores cannot claim cross-connection compare-and-swap without corresponding platform primitives. Applications can use separate storage adapters while sharing all SaveManager catalog and migration semantics.

Tests must cover unchanged gameplay timestamps/payloads, invalid metadata, stale and unread writers, byte-level replacement races, damaged-payload export, independent section versions, missing paths and failure before restore. Publication uses the existing lockstep Changesets workflow; capability additions do not imply changing envelope format versions.
