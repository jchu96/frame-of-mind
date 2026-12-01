# Propose moments and read exact edges

A finder can submit one JSON document for an original recording. Frame of Mind checks the document locally, grades the selected windows and measures eligible edges on the recording. Gemini's first pass goes through the same check. The CLI capabilities report advertises the candidates major and supported roles.

## Input on the source clock

A whole-file transcript can establish the frame clock from picture packets. It requires at least two packets, a stated frame count equal to the packet count, whole presentation timestamps, positive whole durations and flags containing only `K` and `_`. The nominal and average rates must agree. In presentation order, packet zero must start at zero and each packet must occupy exactly one period of that rate. The resulting length is the packet count. If the read or proof fails, the decoded scan supplies the clock and timing report, including native ticks when needed.

Twelve Labs receives selections up to 200,000,000 bytes directly. For larger local selections, the opening lines explain that a session-specific storage host receives the recording in pieces and that deletion of interrupted pieces remains unconfirmed after expiry. The tool prints the host on stderr, including under `--json`, before sending recording bytes. The private receipt records `storageHost` before the first piece. The same receipt appears in `library[]` in the reply and success or failure manifest.

Use `--forbid-twelvelabs-multipart` on an individual command to keep the direct-upload limit. The default allows multipart. Doctor shows the mode for large recordings. Analyze with `--dry-run` previews the selected mode locally. A shorter `--from` / `--to` range can fit the direct limit. If multipart is forbidden, the tool creates zero sessions. If an allowed session supplies no addresses, one metadata-only create is recorded and no storage request is made. Both cases give `media-limit`. The default dual route announces a switch to Gemini for both roles. A chosen Twelve Labs route supplies a Gemini retry command in `details.retryWith`.

The session create at the Twelve Labs API sends an opaque filename, type, byte count and operation ID. The multipart limit is 10,737,418,240 bytes. Routes that also upload to Gemini retain its 2 GB limit. The client validates the returned part size and count against the local selection. Each HTTPS PUT carries one piece to its signed address at the announced host. The client omits ambient credentials and engine keys and refuses redirects, credentials in an address and changes of host (`storage-address`). Before announcing the host or sending a piece, the client checks the literal host of each issued URL. It refuses non-HTTPS URLs, loopback, private, link-local, unspecified and shared IPv4 addresses, their IPv4-mapped IPv6 forms, and single-label or local names (`localhost`, `.localhost`, `.local`, `.internal`). The fixed reason is `storage-host-refused`. The check performs no DNS lookup. A public name that resolves to a private address passes this literal check and the run still names the host on its opening lines. Inconsistent session geometry returns `invalid-reply`. A failed piece can obtain a fresh URL for the same session within its deadline. The API receives a start index and count for URL renewal, then a chunk index, byte count and ETag for each completed piece. Status reads confirm session completion and asset readiness.

An interrupted multipart session leaves a pending receipt with its `uploadId`, reserved `assetId` and `expiresAt` when the engine supplies it. Expiry can end the session while its pieces remain in storage. Deletion stays unconfirmed. Doctor reports the count as `scratchReceipts.pendingMultipart`, or null if the receipts are unreadable. The tool never replays an unresolved creation. Live library listing reports `pendingMultipart` for the selected account. Local listing and doctor count all local pending multipart receipts. Library add uses the same host disclosure, per-command forbid setting, and pending receipt. On completion, a named library keeps the asset and index entry under its catalog receipt. A scratch run uses ordinary owned-asset cleanup.

Gemini analyses sound-only recordings on their native sample clock. Twelve Labs preflights the selected picture dimensions and aspect ratio. Pegasus supports 360×360 through 5184×2160, between 1:2.4 and 2.4:1. Whole-selection analysis accepts one second through two hours. Grading shorter windows supports a source of up to four hours. The same preflight returns `media-limit` for sound-only media, with the Gemini transition or retry command. Pre-send errors carry `phase: "prepare"` and `sent: false`, including a missing engine key.

Pass `--candidates FILE` to `analyze`. Hash the complete original file with SHA-256 and use 64 lowercase hex digits. A frame or sample recording uses `rate` in units per second. A tick recording uses `tick` in seconds per unit. Both ratios use positive, coprime safe integers. Length is the exclusive source end as a canonical unsigned decimal string. A tick recording with unknown end has `length: null`. The tool verifies fingerprint, clock and known length before upload. For a locally unknown end it checks fingerprint, unit and tick even if the file states a length. Rows and passes may reach at most one tick beyond the last observed presentation timestamp.

```json
{
  "schemaVersion": 1,
  "recording": {
    "recordingSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "unit": "video-frame", "length": "1500", "rate": {"num":25,"den":1}
  },
  "candidates": [
    {
      "id":"door-1","start":300,"end":400,
      "precisionMs":{"start":1000,"end":1000},"basis":{"start":"model","end":"model"},
      "label":"Door opens","reason":"The latch clicks before the door moves.","surface":"Entry camera",
      "proposedBy":{"engine":"finder","model":"visual-1"},
      "definition":"Find the opening movement",
      "chain":[{"pass":1,"edge":"start","at":305,"precisionMs":120,"basis":"word",
                "by":{"engine":"finder","model":"visual-1"}}]
    },
    {
      "id":"door-2","start":500,"end":600,
      "precisionMs":{"start":500,"end":1000},"basis":{"start":"speech","end":"model"},
      "label":"Door closes","reason":"A second click is audible.",
      "proposedBy":{"engine":"finder","model":null},"chain":[]
    }
  ]
}
```

Document order is the finder’s rank. The budget keeps the first eligible rows and the grader processes them in source-time order. A score is local to its finder. Gemini writes its rows best first, breaking score ties by source start.

IDs are nonempty and unique. The recording owns each half-open interval from start through end-exclusive. Counts are nonnegative JSON safe integers. Each precision is an independent positive safe-integer radius in milliseconds. Basis is one of `model`, `word`, `shot`, `speech`, `person` or `search-hit`. The actor's model may be null. A finite finder-local score, definition, search phrase and surface string are optional. The limits are 10,000 characters for `reason`, 500 for `surface` and 120 for `label`, counted in UTF-16 code units as in the built-in first pass. One field over its limit refuses the entire document before grading. A file returns `USAGE` with `invalid-candidates`. An invalid proposer document returns `PROVIDER_REFUSED` with `invalid-reply`. An empty candidates array is valid. The validator refuses the whole document on an invalid row, chain, identity or schema major. [Machine schema](../schemas/cli/candidates.schema.json)

Passes are numbered consecutively starting at one. A pass moves one edge and strictly reduces its radius. Its entire uncertainty interval must fit inside the previous interval for that edge, and the two edges must stay ordered. A first placement of a search block can move both edges together within the block plus one block of margin on either side, clipped to the available recording and caller range. Both placement entries use model basis, the grading actor and 1,000 ms precision.

With the built-in proposer, `--depth deep` uses 1 FPS sampling and also configures grading. With a candidates file it configures grading alone.

The built-in index assigns IDs such as `gemini-1` by original response order. It maps the model’s seconds through the recording’s source-bound rules, applying the sent-window offset once, clipping at the read limit and dropping empty intersections. Printed source times are computed from their exact bounds. The model’s one-second support describes every native unit touched by the stated second. Measurement and `resolvedEdges` use native counts. Gemini receives the released first-pass request and reply schema at both standard and deep depth. Frame of Mind converts each returned moment to a typed proposal locally. The kind becomes the label and the summary becomes the reason. Both edges have model basis and 1,000 ms precision. High, medium and low importance give scores 3, 2 and 1, respectively. The tool copies the surface when Gemini supplies one. Twelve Labs receives typed fields in its segment definitions. The chain starts empty. The grader receives one sentence in the same context section as transcript evidence. It quotes the full reason, or the label if the reason is empty, followed by the surface. A missing or empty surface reads “an unknown surface”. Markup and control characters are escaped. The standing instruction identifies this material as data to check. During a retry the sentence stays in context. Definition and search phrase remain local.

A hostile claim can argue for its own acceptance within the window the caller selected. The grader already sees untrusted speech and screen text there. The tool validates the grader’s typed reply and evidence time against the window. Items and failure rows retain the full proposal, including its surface. Result summaries and evidence quotes come from the grader. The effect of showing the claim was measured on one set of screen recordings.

## Hand over words from a host transcript

A host can offer an end from a transcript it already holds. For `door-1` above, append `{"pass":2,"edge":"end","at":402,"precisionMs":140,"basis":"word","by":{"engine":"premiere","model":"1.0"}}` to its chain on the 25 fps file. The host must establish five things before sending a pass.

1. Send an end only where a gap follows the word or the transcript stops. Inside a remark the reported end can be the next word’s start.
2. Write the time once as a whole count of frames, samples or ticks on the source file’s stated clock. Set the radius to at least the host’s grid plus its measured spread. The stated radius must also cover rounding to the recording’s unit, which can add up to half a frame of error. Passing a time through decimal seconds loses the original count.
3. On a file with a start timecode, establish which zero the transcript counts from. Withhold passes until that is known.
4. Bind the transcript to the media file it was read for. Withhold passes for a clip whose source file the host cannot name.
5. A transcript item with no words contributes no word passes.

Only a host word end with `by.engine` exactly `premiere` is eligible (synthetic voices only). Put the program version in `by.model`. This release accepts no host start. Per-word confidence has no field. A host can use confidence to withhold a pass. Frame of Mind never asks the host to transcribe. A first-word start attributed to `twelvelabs` is eligible. Its ends, unknown actors and the tool’s own transcription are ineligible. The built-in segment adapter supplies model times and an empty chain.

## Interpret word evidence

Each new speech snap in `times.json` has `evidence`. Historical entries may omit it. Read `text` and `wordState` together. For example, “sound alone” with `ineligible` means the acoustic measurement placed the edge and the supplied word earned no credit. “No sound boundary, no usable word” has null precision.

The signed distance is sound minus word on the source clock. The inclusive trial windows are −150 through +150 ms for starts and −120 through +80 ms for ends. An eligible word inside its window corroborates sound even if another pass later refined this edge. The first sound search uses the latest nonword pass on each edge, or the original proposal when there is none. When that search finds clean sound, both “sound agrees with word” and “sound alone, word disagrees” keep the measured position and its original radius. On disagreement the evidence also identifies the word and its author’s radius. Noisy agreement keeps the noisy mark and the wider of 300 ms and the word’s radius. Listen there before cutting.

When the first search reports `no-boundary` and the latest claim on that edge is an eligible word, Frame of Mind searches the classified sound once more, centred on the word and bounded by its radius, the configured window, the cut and the mate. If the boundary it selects falls inside the signed agreement window, the edge is measured there and reports “sound agrees with word”. A clean measurement found this way takes the largest of the acoustic radius, the word’s radius and 100 ms on a start or 150 ms on an end. A noisy measurement keeps its mark and the wider of 300 ms and the word’s radius. If this search yields no agreeing boundary, the word alone fills the miss. An ambiguous or unavailable first result retains its status.

Only the latest claim on that edge can replace a disagreeing noisy measurement or fill a miss. “Word alone, sound disagrees” preserves the sound as an acoustic alternative. “Word alone, no sound boundary” keeps the miss. Read the source count and author’s radius from `evidence.wordClaim`, and the tool’s radius from `evidence.precisionMs` (at least 130 ms on starts or 150 ms on ends). A word placement has no measured frame, pause or target. Grid spacing describes where the count can land. The radius describes the uncertainty around it. All trial windows and precision figures here are from synthetic voices only. No real room has been measured.

## Read the answer

On meeting analysis 4 and video-only analysis 5, every accepted or rejected item has `candidateId`, `proposedBy`, `gradedBy`, `proposal` and `resolvedEdges`. The proposal preserves the original row and its passes. `candidate.proposalEdges` gives the latest attributed claim at each edge. `candidate.exactSpan` retains the whole-second support on the read span. Outcome 2 failure rows carry the candidate ID, actors, proposal and proposal edges. Historical bundles can omit these extensions. Treat absent attribution as unknown.

Before cutting, read `resolvedEdges.start` and `resolvedEdges.endExclusive` independently. A clipped cut takes precedence over a successful speech snap. Otherwise the tool writes the latest claim. The following excerpts are on the 25 fps clock of the input above.

| Item and edge | Written resolved edge |
|---|---|
| door-1 start, read begins at frame 310 | `{"bound":{"clock":"source","unit":"video-frame","frames":"310","rate":{"num":25,"den":1},"origin":"cut","precisionMs":0},"by":{"engine":"frame-of-mind","model":null},"status":"measured"}` |
| door-2 start, speech onset at 20.08 s | `{"bound":{"clock":"source","unit":"video-frame","frames":"502","rate":{"num":25,"den":1},"origin":"snap","gridMs":10,"precisionMs":50},"by":{"engine":"frame-of-mind","model":null},"status":"measured"}` |
| door-1 endExclusive, untouched proposal | `{"bound":{"clock":"source","unit":"video-frame","frames":"400","rate":{"num":25,"den":1},"origin":"model","at":400,"precisionMs":1000,"by":{"engine":"finder","model":"visual-1"},"basis":"model","pass":0},"by":{"engine":"finder","model":"visual-1"},"status":"claim"}` |

With speech snapping enabled, search up to the smaller of the nonword claim’s radius and the configured window. A radius above 3,000 ms skips measurement. The manifest marks that edge `skipped` and its resolved edge carries the attributed claim. A window smaller than two frames or samples also skips measurement. On variable-rate video the floor uses observed frame times. A miss, ambiguity or unavailable audio preserves the full attributed radius. `times.json` keeps the snap history.

## Routes and faults

`--proposer gemini` and `--grader gemini` select roles. Flags override optional recipe `engines.proposer` and `engines.grader`. With a file, the plan's proposer is `{"engine":"file","model":null,"source":"file"}`. Per-row actors remain available on the items. The other selection sources are `flag`, `recipe` and `default`. The reply and manifest contain `enginePlan`. Preview fills `planned` and `expected`, execution fills `planned` and `used`. The unused route field and `reason` are null. Doctor reports null routes when it sees no key. Manifest `engineItems` records the source actor, grader and edge outcomes by candidate ID.

| Code | Fixed reason | Caller action |
|---|---|---|
| USAGE | invalid-candidates | Correct the document structure, chain or out-of-bounds positions. |
| USAGE | candidate-recording-mismatch | Select the matching original recording. |
| USAGE | unsupported-engine | Select a registered engine for the role. |
| USAGE | conflicting-options | Supply a file or select a proposer. |
| PROVIDER_REFUSED | invalid-reply | The assembled engine document failed local validation. |

## One recording and two engines

Explicit role flags override recipe roles. An unspecified role follows the run’s `--route one-engine|two-engines`, then the account’s `defaultRoute`, then key provenance. A selected Twelve Labs key command admits the second engine. A generic key alone leaves both default roles on Gemini with `enginePlan.reason: "second-key-ambient"`. Asking for two engines without a Twelve Labs key leaves Gemini in both roles and records `second-key-missing`. Either reason is reported on stderr. A role naming Twelve Labs can use any selected key. An explicit one-engine flag conflicts with a Twelve Labs role. The same account setting conflicts with a recipe naming Twelve Labs unless a run flag names Twelve Labs or selects two engines. Invalid route values and role conflicts return USAGE with `invalid-route` and `route-conflict` respectively. A candidates file supplies the proposal locally. Use `doctor --json` for the default plan or `analyze --dry-run` for a particular selection. The run discloses recipients, material and retention on stderr before provider requests, including in JSON mode.

Doctor’s optional `keys.<engine>.onPurpose` reports a selected key command. The optional `routes.default`, `routes["two-engines"]` and `routes["one-engine"]` report proposer, grader and a fixed reason. The optional `routeHint` gives the same guidance as plain doctor. A dry-run also returns `routeReason` and each key’s `present`, `onPurpose` and `source` under `keys`. The manifest’s `engineCalls[]` records each call’s engine, material and state. Read `engineCalls[].engine` on media-bearing rows and examine `state` for transmission status. Cleanup rows carry zero bytes. A pending deletion for this account can therefore contact Twelve Labs during a Gemini-only run. The tool announces that retry before contact.

The reply and manifests identify `planned` and `used`. A preview sets `expected` and leaves `used` null. A valid empty proposal selects zero windows. Before a valid proposal, the default two-engine route may move both passes to Gemini. If Twelve Labs names a refused storage host, the default route announces the switch on stderr and records `storage-host-refused` alongside the planned and used routes. When the refusal precedes the first piece, the JSON reply says that Twelve Labs received no recording bytes. The unfinished session stays receipted. A route chosen by flag or recipe fails with Gemini retry arguments. Library add stops with the same reason. A chosen route returns its fault and retry arguments. A partial Twelve Labs proposal keeps validated rows on its planned route, records `result: partial` and `reason: proposal-incomplete` on the proposer call, and warns the caller. The plan reason stays null. Each call lists the role, engine, model, material, full selection sent, inference window, state and result. Window times are seconds relative to the selected upload.

A grading call starts as `attempted` while the request may still be local. A reply from the grading endpoint confirms `sent`, even if the verdict fails validation and the call has `result: failed`. An upload or asset lookup alone does not confirm delivery of a grading request. A network failure or timeout with uncertain delivery has state `unknown`.

The Twelve Labs grader supplies one recording-clock time in `HH:MM:SS` for each evidence timestamp. A range fails that row with `invalid-reply`. Other valid rows are kept. Before validation, an empty or whitespace-only string in an optional field of this grader’s reply reads as an omitted field. A blank required field fails the row.

Use `--withhold-grader-claim` to omit the fenced claim, including its reason, label and surface. The default is told. Read `enginePlan.graderToldClaim` in the reply or manifest. A partly right claim can be rejected whole. Only search hits are re-placed. The effect of showing the claim was measured on one set of screen recordings.

Twelve Labs uses Pegasus 1.6 structured analysis. Select `--twelve-labs-shape flat` for one candidate per segment or `--twelve-labs-shape lines` for one candidate per timed spoken line. Flat is the initial default pending comparative measurement. An optional recipe field, `twelveLabsSegments`, overrides the built-in shape and supplies definitions with an ID, description and typed fields. A definition may include up to four named reference images in `media_sources`, each carrying `name`, `media_type: "image"` and inline `base64_string`. The disclosure names them before sending their bytes. Per-job enum values are operator-authored material sent to Twelve Labs. Use only the text the definition needs. The grader uses the interrogation instruction, scoped transcript and labelled full-size stills for screen quotations. [Segment structure](https://docs.twelvelabs.io/docs/guides/segment-videos)

### Copies and recovery

Gemini follows the selected upload retention policy. Twelve Labs direct uploads and analysis tasks are run-owned scratch copies. A private receipt records the operation before the create, then the returned ID. Deletion uses the receipt and its account scope. An unidentified creation remains unconfirmed and is never blindly replayed. Read `library[]` in the reply, manifest or failure manifest. A deleted receipt has a confirmation time. A pending receipt records the reason. Cleanup retries at a subsequent start with the same credential.

At startup, even a Gemini-only run may retry earlier Twelve Labs deletions when that key is configured. Before the first retry request, stderr reports the total number of copies with known IDs and says that no material is sent, including under `--json`. The tool reads its local receipts before starting the three-second deadline for optional key lookup and remote retries. Confirmed deletions advance their receipts. A refusal, unreadable reply or timeout leaves outstanding receipts in place and the analysis continues.

If any local receipt is unsafe or unreadable, the tool leaves the files in place and skips all Twelve Labs calls for that run. The default two-engine route announces the switch to Gemini for both roles. An explicitly selected Twelve Labs route, or a Twelve Labs-only configuration, fails in preparation with `sent: false`, `receipts-unreadable` and Gemini retry arguments. A Gemini-only route proceeds. Doctor shows the folder path and whether its receipts can be read safely. In JSON these are `scratchReceipts.path` and `scratchReceipts.readable`. A missing receipt folder has no receipts to read. If the account folder itself cannot be located, the path is null.

The reply and manifest record the batch in `engineCalls` with `role: "cleanup"`, `engine: "twelvelabs"`, `model: null`, `material: "none"`, `bytes: 0` and null sent and inference windows. `copies` counts eligible known IDs. The result is `complete` when every deletion is confirmed, `partial` when some are confirmed, and `failed` otherwise. A contacted batch that times out has state `unknown` and reason `retry-timeout`. A failed optional key lookup has state `attempted`, and an answered retry has state `sent`. Cleanup does not count toward candidate coverage.

Cleanup removes owned analysis tasks before their source asset. Immediately before deleting an owned asset, the tool lists indexed assets, knowledge stores using the asset, and entity links. Any link or unreadable or ambiguous result leaves the asset pending. The tool sends no forced deletion or unlink request. The API performs the entity lookup and asset deletion separately. If another client attaches the asset after the lookup and before deletion, Twelve Labs can remove that new entity link when it deletes the asset. Keep run-owned scratch assets exclusive until cleanup finishes. [Asset deletion](https://docs.twelvelabs.io/api-reference/manage-assets/delete) · [Entity lookup](https://docs.twelvelabs.io/api-reference/entities/list-entities-by-asset)

### Faults

| Code | Details |
| --- | --- |
| `KEY_MISSING`, `KEY_REFUSED` | `engine` identifies the key. A refused key command has reason `key-command`. A refused credential gives plan reason `key-refused`. |
| `PROVIDER_UNREACHABLE` | Engine and phase, with `index-timeout`, `network` or `request-timeout`. |
| `PROVIDER_LIMIT` | Engine and phase, with `quota` or `media-limit`. |
| `RATE_LIMITED` | Engine and phase, with `rate-limit`. |
| `PROVIDER_REFUSED` | Engine and phase, with `index-failed` for an entry the provider could not index, `duplicate-entry` for multiple kept copies of the same recording and selection, `invalid-reply`, `storage-host-refused` for a refused literal host or scheme, or `storage-address` for other unsafe destination changes, credentials or redirects. |
| `CAPABILITY_MISSING` | Engine and `local-media-unavailable` when local recording bytes are unavailable, or `receipts-unreadable` when its receipt folder or files cannot be read safely. |
| `USAGE` | Candidate inputs use `invalid-candidates` or `candidate-recording-mismatch`. Role options use `unsupported-engine` or `conflicting-options`. |

Phases are `prepare`, `upload`, `index`, `propose`, `grade` and `cleanup`. The non-null plan reasons are `second-key-ambient`, `second-key-missing`, `index-timeout`, `index-failed`, `duplicate-entry`, `quota`, `media-limit`, `rate-limit`, `network`, `request-timeout`, `key-refused`, `invalid-reply`, `local-media-unavailable`, `receipts-unreadable`, `storage-address` and `storage-host-refused`. The selected-window count includes every unattempted window after a terminal grading fault. Those failure rows carry zero attempts and a null grader. Completed verdicts stay in the run.

## Named libraries on one recording

On `analyze`, `--library NAME` selects Twelve Labs for that run with any supported key source. It supplies the proposer when both the caller and the recipe leave that role open. The grader follows its usual order. Flags take precedence over recipe roles. If neither resolved role uses Twelve Labs, the CLI refuses with `USAGE`, reason `route-conflict`, and exit 2 before contacting either engine.

An explicit `--route one-engine` conflicts with a named library. An account setting of `defaultRoute: one-engine` gives the same refusal unless the caller supplies `--route two-engines`, `--proposer twelvelabs` or `--grader twelvelabs`. A caller's `--query` requires Twelve Labs as proposer. Selecting it only as grader works when the caller omits the phrase. Optional recipe queries stay inactive on a Gemini-only run.

`library add --library NAME FILE...` returns an entry receipt for each recording. A receipt identifies the account scope, model, recording fingerprint, digest and span of the bytes sent, and remote IDs. What the run adds stays until you delete it or the provider's index expires. Live listing returns the expiry date when known and reconciles the index entry and source independently. Local listing sets `lastKnown` and includes other keys’ receipts. Each list row reports `ownedByKeyInUse` as `true` for a matching key, `false` for a different key, or `"unknown"` when the key or stored account scope is unavailable. The CLI compares scopes locally. Live listing and named operations check eligible kept receipts made with another key. The source ID and operation ID must match. Each recorded index and entry must match or answer 404. Unavailable reads leave the receipt untouched and stop a named operation before media transfer or search. Under both scopes’ library locks, adoption syncs a private log line before updating the receipt’s scope and existing state fields. The live list returns the number adopted in `adopted`. Each live row carries `checkedInThisRun`. A fresh observation or successful adoption sets it to true. Rows displayed from the private ledger carry false. A held lock or a scope change reports `busy`; a failed provider read reports `network`. The list emits one stderr line per affected library, returns its unchecked rows with their last known states, and leaves their receipts untouched. Offline lists omit the field. An expired index can leave a source asset present. Uncertain identity blocks further creation. Deletion verifies receipt ownership and links, removes the entry first, then confirms absence of the source. Scratch analysis tasks retain their run lifetime.

When indexing fails, the entry state is `failed` and the receipt reason is `index-failed`. The source and entry IDs stay on the receipt. Doctor counts it as pending because the kept copy still needs attention. Delete it with `library delete <receipt>` before adding the recording again, or analyse the file on its own. A run does not upload a replacement.

With Twelve Labs proposing, one or more `--query` arguments override recipe `searchQueries`. Without a query the generative proposer runs. Marengo searches the named index. Narrow its modalities with `--search-evidence picture,sound,words`. Only the indexed asset ID, rank and span enter the hit projection. Hit text is discarded. The budget takes the top results per phrase by rank and combines contiguous blocks. Adjacent hits merge only within the same index entry and phrase. Merged windows compete by best rank, phrase ordinal and start. The search receipt records returned and kept hits and graded windows for each phrase. A merged proposal retains its member candidates.

The grading window extends each outer block by its own length, bounded by the caller's selection. The grader receives the query and rank as evidence. A null or out-of-window placement rejects the window. The two placed edges enter the proposal chain together as model claims with 1,000 ms precision. Local measurement follows the ordinary edge rules. An unplaced edge wider than 3,000 ms remains a claim. Explicit `--tighten search-hits` adds a disclosed Pegasus request on the existing asset. The run records the actual model and accepts only narrower claims nested in the prior intervals.

For a placed hit the item keeps only stills inside its exact source span, including the start and excluding the end. The grading call in `manifest.json` lists the exact source positions of the attached stills in `engineCalls[].sentStillTimes`, including any outside the placement. A screen quotation requires a retained still at its cited time. When none of the stills lies inside, the item has no still. A grader's evidence time outside its placed span counts as one failed row with reason `invalid-reply` in `analysis-outcome.json`. Other rows continue and the run publishes its analysis.

## Reading a failed grading row

In `analysis-outcome.json`, `attempts` counts structured generations. A first-generation failure has `attempts: 1`. A failure during schema repair has `attempts: 2`, because the first generation returned a reply. A skipped candidate can have `attempts: 0` in outcome version 2.

Only a `generation_failed` row can carry the optional fields `provider` and `sends`. Direct grading writes `sends` as an integer from 1 to 5 counting calls to the client for the failing generation, including retries. A client that rejects a call before transmission still counts once. Older rows can omit both fields.

`provider.class` is `refused`, `not_found`, `rate_limited`, `other` or `no_reply`. The row includes the HTTP status and fixed fault code when available. If the client reports no HTTP status and identifies its own deadline or a network failure (`PROVIDER_UNREACHABLE`), the grader retries once within the send limit. A final failure of that kind reads `no_reply`. A stall the client cannot identify and other errors without a status read `other` and get no retry. [Outcome JSON Schema](../schemas/cli/analysis-outcome.schema.json)

## Search a whole shoot

Use `analyze --library NAME --query TEXT --json` to search an index once per phrase. The finder receives the query and catalog entry filters. It receives zero media bytes. The local receipt binds each matched entry to the original recording fingerprint and indexed clock. Hits outside this catalog increment `counts.unmatchedHits`. They consume no budget and produce no candidate or identifier in the output.

The CLI v1 reply identifies the library, carries `enginePlan.disclosures`, and maps each hit recording’s SHA-256 to its candidates document in `candidatesByFingerprint`. Join `results` by `recordingSha256`. A `run` result supplies its run ID, including when a placed hit failed its evidence check. An `unmeasured` result retains the indexed intervals and their original uncertainty. Its reason is `file-missing` or `fingerprint-mismatch`. A `failed` source supplies its receipt ID and a fixed `reason`, such as `media-limit` or `unexpected_failure`. Other sources continue. Older replies can omit the reason.

For each recording, `--max-moments` caps the hits kept for each query and the merged windows kept across its queries. `--max-shoot-moments` caps grading across the shoot and defaults to the same budget. With one hit on each of three recordings, `--max-moments 1 --max-shoot-moments 2` returns three one-hit documents and grades the two highest-ranked windows. Cuts indexed as separate entries keep separate windows, including when their source spans overlap. Each grading margin ends at its indexed cut boundary. Twelve Labs grades each window on that entry’s asset, in the asset’s time coordinates. Windows compete by best member rank, query ordinal, fingerprint, then source start. Counts include returned and kept hits, scheduled and omitted windows, hit recordings, runs and unmeasured sources. Only a recording with a scheduled window enters grading and gets a results row. With a shoot limit of 0 the finder searches and ranks without a grader key, opening a recording or creating the output folder. The plan names the grader as `none`.

The required `ranked` list contains every kept window in scheduling order. Join `recordingSha256` and `candidateId` to the candidate for start, end and precision. Each row gives the best member `rank`, the one-based `queryOrdinal`, and whether the recording was opened for grading (`scheduled`). The `path` comes from the receipt of the entry that produced the window, or is null when absent. Only the operator’s stdout carries it. Rank is per query: the provider ranks the hits of each query on their own, so rows of two different queries are not comparable by rank. The order across queries is the scheduling order above, not rank alone.

Whole-shoot search skips entries the provider could not index. The reply counts them in `counts.failedEntries`, and stderr reports the count once. Each skipped entry keeps its receipt and can be deleted and added again. The search grades hits on the remaining entries. If every catalog entry failed, the command reports `PROVIDER_REFUSED` with reason `index-failed` and explains that there is nothing to search. A search naming one recording still reports `index-failed` if its entry failed.

Other library search failures stop the shoot before grading and preserve the fault and fixed reason on every route, including `index-timeout`, `quota`, `media-limit`, `rate-limit`, `network`, `request-timeout`, `key-refused`, `invalid-reply`, `local-media-unavailable` and `receipts-unreadable`. Each recording can be analysed on its own. [CLI v1 analyze schema](../schemas/cli/analyze.schema.json)
