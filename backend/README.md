# Legacy Google Apps Script backend (inactive)

This folder is retained for historical reference and rollback only.

**The active Daily Collection cloud database is Supabase.** The current application no longer calls this Apps Script endpoint, and new deployments must not configure or deploy it as the active sync backend.

Do not delete this source during the Supabase migration review. It may be used to understand the former spreadsheet workflow, but any future rollback must be an explicit, reviewed change because running two sync systems concurrently can create divergent records.

See the root README for the active Supabase project, authentication, table mappings, local-data merge behavior and verification steps.
