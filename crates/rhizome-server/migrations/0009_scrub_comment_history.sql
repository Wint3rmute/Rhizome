-- Events stay append-only, with two exceptions the server makes on purpose
-- inside one transaction: deleting a comment removes its text from the
-- events that quoted it, and an owner or admin may delete a feed entry. The
-- server marks such a transaction by inserting a row into
-- `events_maintenance` and removing it before committing; the triggers let
-- changes through only while a row is there.
CREATE TABLE events_maintenance (id INTEGER PRIMARY KEY) STRICT;

DROP TRIGGER events_never_change;
DROP TRIGGER events_never_go;

CREATE TRIGGER events_never_change BEFORE UPDATE ON events
WHEN NOT EXISTS (SELECT 1 FROM events_maintenance)
BEGIN
    SELECT RAISE(ABORT, 'events are append-only');
END;

CREATE TRIGGER events_never_go BEFORE DELETE ON events
WHEN NOT EXISTS (SELECT 1 FROM events_maintenance)
BEGIN
    SELECT RAISE(ABORT, 'events are append-only');
END;

-- Edited and deleted comments used to keep their old text in the event that
-- recorded the change, where the activity feed served it to every reader.
-- New events carry no old text; this removes it from the old ones.
INSERT INTO events_maintenance (id) VALUES (1);

UPDATE events
SET payload = json_remove(payload, '$.previous')
WHERE kind LIKE 'comment.%' AND json_extract(payload, '$.previous') IS NOT NULL;

UPDATE events
SET payload = json_remove(payload, '$.excerpt')
WHERE json_extract(payload, '$.comment') IN (SELECT id FROM comments WHERE deleted_at IS NOT NULL);

DELETE FROM events_maintenance;
