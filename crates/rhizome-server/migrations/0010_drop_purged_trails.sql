-- Purging a project now erases its audit trail. Earlier purges kept it, and
-- a new project that got the freed id showed it in its activity feed. This
-- removes those leftovers.
INSERT INTO events_maintenance (id) VALUES (1);

-- A project's events are all newer than its `project.created` event, so
-- anything older under the same id, or older than a purge of that id, or
-- under an id with no project, belongs to a purged one.
-- That boundary is computed once per project id: looking it up again for
-- every event would take quadratically long on a long history.
DELETE FROM events
WHERE id IN (
    WITH boundaries AS MATERIALIZED (
        SELECT project_id, max(id) AS id
        FROM events
        WHERE kind IN ('project.created', 'project.purged')
            AND project_id IS NOT NULL
        GROUP BY project_id
    )
    SELECT events.id
    FROM events
    LEFT JOIN projects ON projects.id = events.project_id
    LEFT JOIN boundaries ON boundaries.project_id = events.project_id
    WHERE events.project_id IS NOT NULL
        AND events.kind <> 'project.purged'
        AND (projects.id IS NULL OR events.id < boundaries.id)
);

-- The purges themselves stay, no longer tied to a reusable id.
UPDATE events SET project_id = NULL WHERE kind = 'project.purged';

DELETE FROM notifications
WHERE NOT EXISTS (SELECT 1 FROM events WHERE events.id = notifications.event_id);

DELETE FROM events_maintenance;
