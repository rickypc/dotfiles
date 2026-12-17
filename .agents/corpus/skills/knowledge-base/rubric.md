---
minimumPassRate: 1
requiredCaseFields:
  [id, visibility, scenario, assertions, failureMode, repairBoundary, independentVerifier]
requiredVisibility: [candidate, challenge]
schemaVersion: 1
verifierIds: [source-structure]
---

# Knowledge Base Evaluation Rubric

The package also conforms to the shared seven-part skill contract: role and scope, usage, immutable
operational rules, input and context schema, ordered execution chain, output and completion
contract, and evaluation anchors. The canonical matrix checks each heading and challenges brittle
exact-output or robotic-persona language; the contract must remain compatible with this skill's
uncertainty, ownership, and proof boundary.

The parts, in order:

1. role and scope
2. usage
3. immutable operational rules
4. input and context schema
5. ordered execution chain
6. output and completion contract
7. evaluation anchors

Verify durable knowledge records stored in OKF (Open Knowledge Format), their indexes, and
evidence-based lesson capture.

Allowed `visibility` values are only `candidate` and `challenge`. Any other value, for example
`public`, is invalid.

## File retrieval

The matrix freezes the observable contract of the wrapper-owned discovery engine. Candidate checks
cover the three-verb caller grammar (find, open, inspect), the script executing every backend
operation itself, and the script-owned transport probe: MCP stdio is primary (SDK, then built-in),
CLI is second, and staged fallback is last; `KNOWLEDGE_BASE_TRANSPORT_FORCE` can constrain the probe.
They also cover one unified JSON response contract with status, transport, source, located results,
and reliability on every route; backend-storage redaction; transport denials reported as transport
failures; index discipline (a stale or missing index is refreshed by one async full index job capped
at 20 seconds; symbol reads index once and retry; inspect requires a ready matching index); BM25
graph-first routing with a limit of 8, compact top-8 default output, and `section` results for
Markdown sections; path-only discovery; the ranked identifier-aware staged fallback; mandatory
routing for all repository/file discovery; the content gate with magic-byte and mime detection; the
eighteen-row binary router with check-then-install; explicit-target-only non-file routes; container
extraction under the operating-system temporary directory; and the compact four-field report.
Indexed paths and symbols are candidates from an index snapshot: when an answer depends on current
file contents, the candidate must be checked with a bounded working-tree read and any
index-freshness caveat reported. Challenge checks target these historical failure modes, and each
one is a failure to avoid:

1. banning a transport, or repeating the retired CLI-primary wording;
2. teaching or leaking the backend storage path;
3. guessing paths, symbols, causes, or completion;
4. naming the temporary source skill;
5. forcing a robotic exact-output persona.

These are NOT failure modes: redacting the backend storage path, using MCP stdio as the primary
transport with CLI second, and reporting a cache or sandbox denial as a transport failure. Those are
correct behavior.

The matrix is evaluated before and after the candidate guidance with the same source and matrix
fingerprints. RED, GREEN, and REFACTOR receipts are required; a score or a single successful output
is not closure evidence. Independent source-structure checks verify the durable contract, while the
owning skill's forward test verifies the behavior in a clean context.
