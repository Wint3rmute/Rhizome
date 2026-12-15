-- Model diffs (proposal 0007, task 0007.10).
--
-- What each revision changed in model terms: the systems, components, ports,
-- connections and protocols it added, removed, changed or renamed, as the
-- JSON of `rhizome_core::ModelDiff`, compared with the revision before it
-- (the empty model for revision 1). It is written with the revision, so the
-- activity feed and the History page summarise saves without the web app's
-- hints, and MCP edits get summaries too. Revisions saved before this
-- migration are filled in when the server starts.

ALTER TABLE revisions ADD COLUMN model_diff TEXT CHECK (model_diff IS NULL OR json_valid(model_diff));
