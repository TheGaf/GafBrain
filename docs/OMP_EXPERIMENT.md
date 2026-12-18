# GafBrain experimental Open Memory Protocol export

An opt-in, local-only prototype of the exchange format in the Open Memory Protocol editors' draft v0.6.1 (2026-11-25): https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/blob/main/SPEC.md

GafBrain preserves its own archive and indexing architecture. This adapter projects explicitly selected original ChatGPT text turns into OMP-style objects. It does not upload anything, change raw archives, or require API keys.

**Experimental only.** This is not a conforming OMP implementation, audit-profile implementation, import tool, or runtime server. The draft is evolving. No upstream interoperability certification or endorsement is claimed.

## Run the synthetic tests

From the repository root (Node 20+):

```sh
node --test tests/export-omp.test.mjs
```

## Export a selected subset

First review the original export offline. Use one extracted ChatGPT conversations JSON file, not a ZIP. Locate the original conversation ID and original message ID inside its mapping. Do not use the generated verbatim message number as a message ID.

Create a selection JSON file **inside your private, gitignored workspace**, with real IDs substituted for the placeholders:

```json
[
  {
    "conversation_id": "original-conversation-id",
    "message_id": "original-message-id"
  }
]
```

Then run:

```sh
node app/Compiler/export-omp.mjs /absolute/path/to/conversations.json workspace/omp-selection.json --confirm-private-export
```

Only the listed user/assistant messages are exported. The output is an inline JSON manifest under `workspace/OMP/` (directory mode 0700, output mode 0600 on POSIX); a persistent private `origin.json` gives each Brain instance a distinct origin. Preserve the origin file across local restores. Copies intended to be a separate store need a separate origin. The output is capped at 1 MiB; split larger selections. Raw files are read only.

**Review the exported content and identifiers before sharing.** Conversation IDs, message IDs, timestamps and text may be sensitive. A limited heuristic blocks obvious credential patterns, but it cannot detect all confidential data, credentials or private personal information. Never commit the workspace or a real export. There is deliberately no automatic upload, network request, or export-all mode.

## Mapping

| Raw ChatGPT record | OMP-style representation |
|---|---|
| Conversation ID and original message ID | UUIDv5 derived from a private store namespace and the two immutable source IDs |
| Single text part | Exact string as `body`; no trimming or normalization |
| Original recorded timestamp | `created_at` |
| Source role | `gafbrain.source_role` extension |
| Source transcript address | `supported_by` link with type `transcript` |
| Memory content and metadata | SHA-256 checksum following draft field order; deterministic revision hash |
| Explicit selection | Manifest `selection: selection`, `intent: copy` |

Transcript links are marked dangling because the original private archive is not included. An owner can map the encoded conversation/message IDs in the URN back to the raw archive. No verified contributor identity or accountable human is asserted. Only single UTF-8-compatible plain-text parts are supported; multipart, binary, system/tool content, invalid timestamps and ambiguous IDs fail closed. Original ChatGPT mapping/branch relationships remain in the source file, not this projection.

## Next steps

- Test a synthetic bundle with an independent OMP implementation.
- Confirm the evolving exchange format and extension conventions with the OMP group.
- Add streaming JSONL bundle export, optional consent-safe reference resolution, richer source formats, and durable revision history as appropriate.
- Consider an OMP import/runtime adapter only after deletion, conflict, consent and identity semantics are designed and tested.

The purpose is to let a person's private intelligence store participate in interoperability without giving up ownership of the original archive.
