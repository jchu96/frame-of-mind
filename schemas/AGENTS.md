# CLI Schema Instructions

- `cli/*.schema.json` ship in every release and are checked one-to-one against
  the CLI by `test/cli-contract.test.ts` and `test/release-bundle.test.ts`.
- Change a schema only with the matching command and a version note in
  `docs/VERSIONING.md`; never rename or remove one inside a schema version.
