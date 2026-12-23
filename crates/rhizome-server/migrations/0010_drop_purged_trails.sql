-- Purging a project now erases its audit trail. Earlier purges kept it, and
-- a new project that got the freed id showed it in its activity feed. This
-- removes those leftovers.
INSERT INTO events_maintenance (id) VALUES (1);

-- A project's events are all newer than its `project.created` event, so
-- anything older under the same id, or older than a purge of that id, or
-- under an id with no project, belongs to a purged one.
DELETE FROM events
WHERE project_id IS NOT NULL
    AND kind <> 'project.purged'
    AND (
        NOT EXISTS (SELECT 1 FROM projects WHERE projects.id = events.project_id)
        OR id < (
            SELECT max(marker.id) FROM events AS marker
            WHERE marker.project_id = events.project_id
                AND marker.kind IN ('project.created', 'project.purged')
        )
    );

-- The purges themselves stay, no longer tied to a reusable id.
UPDATE events SET project_id = NULL WHERE kind = 'project.purged';

DELETE FROM notifications
WHERE NOT EXISTS (SELECT 1 FROM events WHERE events.id = notifications.event_id);

DELETE FROM events_maintenance;
