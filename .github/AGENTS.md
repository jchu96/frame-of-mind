# GitHub Automation Agent Instructions

## Workflows

- Use Bun 1.4.4 and `bun install --frozen-lockfile`.
- Run `bun run check:pr` (fast/local only) on pushes and pull requests.
- Keep the complete hosted lane in nightly/manual `serial-check` and the checked deploy prerequisite.
- Preserve required `auth-contract`, `browser-e2e`, and all three `fresh-clone` jobs.
- Fail the PR `check` job on high or critical advisories in packages shipped in
  the CLI (`scripts/audit-shipped.mjs`); the full production audit runs in `serial-check`.
- Keep workflow permissions read-only; only the tag-triggered release job may
  write contents.
- Never expose repository, Bluedot, or Gemini secrets to pull-request code.

## Dependency Updates

- Keep Google Gen AI and MCP SDK updates in separate reviewable changes.
- Review official API contracts before accepting provider major versions.
- Run the live maintainer matrix after provider-boundary changes.
