# 0034. Kept receipts after a provider key rotation

Accepted · 2026-11-29 · Local CLI recording library · Extends ADR 0033

Replacing a provider key changes its local scope digest. When the replacement key can read a kept source by ID, its operation ID ties that source to the private receipt. A matching index and entry corroborate that identity. Either may already have expired or been deleted.

A live list or named operation may adopt an eligible kept receipt after that proof. A contradictory read leaves ownership unresolved. An unavailable read stops a named operation before it can upload another copy or delete anything. Ordinary deletion still verifies identity, checks links and confirms absence.

Both library scopes are locked during proof and adoption. The private audit log beside the receipt directory records the scope change before the receipt is replaced. The receipt retains its exact keys so an older release can read it. Scratch receipts and unfinished multipart sessions retain their original scope. [Engine contract](../ENGINE_CONTRACT.md)
