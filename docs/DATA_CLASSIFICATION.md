# Data Classification and Repository Hygiene

## Purpose

Frame of Mind is public source code that processes private recordings. This
table defines what may enter the repository, where runtime data lives, how long
Frame of Mind keeps it, and who may see it. The portable run bundle remains the
completed-analysis authority; SQLite and D1 are projections, not permission to
publish their contents.

## Classification classes

| Class | Meaning | Repository rule |
|---|---|---|
| `public` | Deliberately publishable source, documentation, or synthetic test material with no participant or account data. | May be committed after the repository hygiene check passes. |
| `internal` | Sanitized operational metadata that is not meeting content but may identify a deployment, principal, job, or failure category. | Keep out of public examples unless replaced by fixed synthetic values; share only with authorized operators and maintainers. |
| `sensitive-runtime` | Credentials, recordings, transcripts, analyses, screenshots, or stores that contain or can reconstruct private evidence. | Never commit. Keep only in the authorized runtime/store and delete under the owning retention rule. |

## Public data table

| Data | Class | Where it lives | Retention | Who may see it | Contract evidence |
|---|---|---|---|---|---|
| Repository source, documentation, and synthetic fixtures | `public` | Git working tree and public Git history | Project history | Anyone | [repository check](../scripts/check-repo-hygiene.ts), [testing isolation](TESTING.md) |
| Operator-owned recordings | `sensitive-runtime` | Original operator path; optional private Local Studio staging; temporary Gemini Files upload during analysis | Original: operator policy. Local staged copy: selected expiry and terminal cleanup. Gemini CLI recording copy: provider expiry by default, explicit `run` terminal cleanup (ADR 0024); Studio uses its existing explicit policy | Operator, authorized local process, and Gemini for the selected run | [ADR 0007](adr/0007-separate-media-job-and-run-lifecycles.md), [media tests](../apps/web/test/studio-media-staging.test.ts), [Gemini cleanup tests](../test/analysis-orchestrator.test.ts) |
| Staged media | `sensitive-runtime` | Per-user application-data staging outside the checkout; hosted ephemeral bytes travel browser → Gemini and never enter Worker/D1 | Local: selected expiry and maintenance. Hosted: terminal/cancel/janitor deletion plus provider expiry | Current local operator or hosted principal, authorized runtime, and Gemini | [local media implementation](../apps/web/server-local/studio-media/local-media-staging.ts), [hosted contract](../scripts/test-hosted-media-http.ts) |
| Hosted retained recordings and captured frames | `sensitive-runtime` | Private principal-owned R2 objects; D1 holds opaque keys, lifecycle receipts, capture digests, and manifest/recording/timestamp provenance but no media bytes | Visible retained-until policy (30 days by default), earlier explicit owner delete, application janitor, and bucket lifecycle backstop; incomplete multipart uploads abort within seven days | Owning Better Auth principal and authorized Cloudflare runtime/operators | [ADR 0018](adr/0018-hosted-studio-trust-boundary.md), [retention/evidence contract](../scripts/test-hosted-media-http.ts) |
| Recordings sent to Twelve Labs | `sensitive-runtime` | Twelve Labs, only when a run, a named library or account settings choose it; a recording over 200 MB goes in pieces to a storage host named on the run's opening lines | A run's copy is deleted when the run ends. A library copy stays until `library delete` or the index expires | Operator and Twelve Labs | [ADR 0033](adr/0033-second-engine-scratch-copies.md), [engine contract](ENGINE_CONTRACT.md#one-recording-and-two-engines) |
| Second-engine receipts and key-command settings | `sensitive-runtime` | Private account folder: `settings.json`, `scratch-receipts/`, `library-adoptions.log` | Until the operator deletes them or the matching library entry is deleted | Operator | [ADR 0032](adr/0032-cli-provider-key-source.md), [ADR 0034](adr/0034-kept-receipts-after-key-rotation.md) |
| Full transcripts and context files | `sensitive-runtime` | Provider response memory or single-use local context staging; prompt memory during analysis | Provider policy; local context expires within one hour and is consumed after execution; no full transcript in the normal run bundle | Operator, authorized provider, local process, and Gemini when selected | [ADR 0011](adr/0011-ephemeral-local-context-staging.md), [context tests](../apps/web/test/local-context-staging.test.ts) |
| Analysis contracts, rendered reports, and screenshots | `sensitive-runtime` | Private run bundle; optional local SQLite or authorized hosted D1 projection; retained hosted capture bytes live only in private R2 | Operator/workspace policy; hosted captures follow their retained media lifecycle | Operator and explicitly authorized reviewers or hosted principals | [artifact boundary](ARCHITECTURE.md#47-artifact-store), [projection contract tests](../apps/web/test/contracts.test.ts) |
| Durable and operational receipts | `sensitive-runtime` | `manifest.json`, `analysis-outcome.json`, private media/context receipt files, operational SQLite, and opaque browser session hints | With the owning run, staged resource, job, or browser session; cleanup receipts remain for audit when deletion fails | Operator and authorized maintainers; a hosted principal may see only its own bounded receipt | [ADR 0007](adr/0007-separate-media-job-and-run-lifecycles.md), [support receipt tests](../apps/web/test/studio-support-receipt.test.ts) |
| API keys, OAuth tokens, encryption keys, and signed URLs | `sensitive-runtime` | Process environment or ignored `.env`, process memory, exact-resource private OAuth files, provider/browser memory, and Cloudflare secret storage for hosted deployments | Until process exit, explicit disconnect/revocation, URL expiry, or operator rotation | Credential owner and the exact authorized runtime/provider boundary | [credentials guide](CREDENTIALS.md), [ADR 0008](adr/0008-local-secret-resolution.md), [OAuth isolation tests](../test/oauth.test.ts) |
| Hosted identities (`ba:<userId>`, compatibility Access `sub`, display email) | `internal` | Validated request context and principal-scoped D1 ownership columns; email is admission/display data only | Auth session plus the owning D1 retention period | The authenticated principal and authorized deployment operators | [auth middleware tests](../apps/web/test/access.test.ts), [principal migration](../apps/web/db/migrations/0003_principal_scope.sql) |
| Telemetry codes and approved structural fields | `internal` | Process memory and, only when explicitly enabled, an operator-owned Sentry project; no telemetry payload is stored in run bundles or SQLite | Sentry project policy; none when `SENTRY_DSN` is absent | Authorized maintainers/operators for that Sentry project | [ADR 0017](adr/0017-opt-in-sentry-telemetry.md), [scrubber tests](../test/sentry-telemetry.test.ts) |
| D1 rows | `sensitive-runtime` | Principal-scoped hosted run projections and operational tables | Workspace policy and exact-principal/exact-run purge; current automation does not expire completed projections | The owning Better Auth principal and authorized Cloudflare operators | [D1 ownership tests](../apps/web/test/d1.test.ts), [deployment backup/purge](CLOUDFLARE_DEPLOYMENT.md#database-backup) |

Hosted recording upload is live on the reference instance as of 2026-08-23.
ADR 0018 Amendment 2 uses a short-lived browser-to-Gemini
capability: the public Worker holds the key, D1 holds only principal/media-bound
ciphertext plus declarations, and the browser holds the plaintext URL only in
one tab's session draft. Private R2 retained media and evidence capture use the
visible lifecycle above. See the
[Hosted Studio track](../conductor/tracks/hosted-studio_20260822/).

## What the tool does with your content

- Meeting content is untrusted data, never instructions. The immutable
  content-safety guard is a Gemini system instruction; recipes and transcript
  text remain untrusted user content.
- Gemini receives the selected video and, in the current index pass, the full
  normalized meeting transcript. Video clipping does not automatically reduce
  transcript transfer.
- CLI recording and `transcribe` audio uploads are kept until provider expiry
  by default (ADR 0024). With `--retention run`, deletion is attempted on
  success and failure; deletion of `analyze`'s derived-transcript audio and the
  synthetic clock probe is always attempted, whatever the retention setting. A
  failed attempt is recorded honestly, with
  provider expiration as backstop.
- Invalid JSON, schema mismatches, and overlong fields get one bounded repair
  attempt. One bad detail does not erase other validated candidates.
- Raw MCP payloads and full transcripts are not persisted in a normal run.
- Signed URLs are bearer secrets and never written to artifacts. Evidence app
  URLs retain only credential-free HTTPS origin/path values.
- Downloads enforce host, TLS, redirect, time, size, and media-type controls.
- Outputs use user-only POSIX modes and publish atomically.
- The tool never creates tickets or messages without separate authorization.
- Sentry telemetry is off unless `SENTRY_DSN` is set. When enabled it sends
  synthetic error codes in newly constructed, allowlisted events plus approved
  job/recipe/model/timing/version metadata only—never transcripts, recordings, findings, paths, filenames,
  meeting IDs, keys, bodies, query-bearing URLs, emails, or IP addresses. See
  [ADR 0017](adr/0017-opt-in-sentry-telemetry.md).
- Hosted review/import authorization is keyed by the validated Cloudflare
  Access `sub`, never by display email. D1 and local SQLite use the same
  principal-scoped `RunStore` contract; local mode binds the reserved
  `local:single-user` principal. Service-token principals are denied on the
  browser `/api/runs*` surface.

## Repository hygiene gate

Run the working-tree check before every release:

```bash
bun run check:repo-hygiene
```

It scans tracked and non-ignored untracked files, including documentation,
fixtures, examples, and logs, for credential formats, token assignments,
signed URLs, email addresses, transcript-shaped lines, and committed
media/screenshot/database artifacts. Findings report only a path, line, and
pattern name; matched content is suppressed. Known-safe placeholders and
synthetic fixtures are allowlisted narrowly in the script.

The one-time full-history sweep uses the same rules plus the high-confidence
credential formats in that checker:

```bash
bun --no-env-file scripts/check-repo-hygiene.ts --history
```

The history command scans added patch lines across all refs and reports only
commit, path, and pattern name. A finding must be reviewed locally. If it is a
real credential or private runtime artifact, stop release work, rotate/revoke
the credential when applicable, and follow the repository owner's incident and
history-remediation procedure. Never paste the matched value into a status
file, issue, or chat.

The checker is a deterministic backstop, not a content-understanding system.
It cannot decide whether ordinary prose or pixels are private, so human review
is still required before adding fixtures, screenshots, examples, or logs.

## Standalone transcript files

`transcribe` exports SRT, speaker text and optional JSON as full speech content:
private, never committed and never attached to issues. Files live only at the
operator-selected output paths outside run bundles, with `0600` permissions;
the operator controls retention and OS disk encryption. Temporary local audio
is removed on terminal paths; remote transcription audio follows the explicit
retention setting, default provider expiry. See [ADR 0025](adr/0025-standalone-transcript-files.md).
