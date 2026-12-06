description: Verify the ticket migration and fix ticket ID lookup.
type: bug
parent: n/a
---
# Context
The ticket ID now comes before the title. The CLI can also match the last
word in a new title as an ID. The picker must use the ID from the CLI.

# Plan
- Use the same filename rules for listing and finding tickets.
- Test the CLI and picker on boards with ID-first ticket files.
- Check that the migration keeps ticket IDs and contents unchanged.

# Acceptance Criteria
- A new ticket is found only by its ID, not by a word in its title.
- The CLI reads only filenames with a leading ID and a nonempty title.
- The picker starts a session with the ID from an ID-first ticket file.

# Events
[CREATE]
ticket created.

[NOTE]
The CLI found a ticket by the last word in its title. The regression test
confirmed the error before the fix.

[NOTE]
The checkout has no local Pi dependencies. All 10 tests passed with the
installed Pi 1.8.0 dependencies. All 10 migrated files kept their contents.

[NOTE]
The user asked to remove support for filenames in the old format.

[ALTER]
```diff
-- The CLI still reads filenames with a priority and trailing ID.
+- The CLI reads only filenames with a leading ID and a nonempty title.
```
