# Database Agent Instructions

- Migrations are append-only after release: add a new numbered file, never edit
  a released one.
- Use SQLite/D1-compatible SQL, STRICT tables, and explicit indexes and constraints.
- Back up remote D1 before schema changes.
- Never commit `.sqlite`, D1 exports, or production-derived fixtures.
