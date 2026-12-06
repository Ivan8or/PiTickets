description: Add a tickets diff command that shows the Git patches for commits linked to a ticket.
type: feature
parent: n/a
---
# Context
Git notes in the `ticket` namespace link commits to tickets. Users need one command to review the changes from all
commits that reference a ticket. They must be able to scroll through the patches in `less`.

# Plan
- Add `tickets diff <id>` and use the same ticket ID lookup as `tickets show`.
- Find commits with the resolved ID on its own line in `refs/notes/ticket` and show the patch for each commit.
- Send interactive output to `less` and document the command in the CLI help and README.
- Add CLI tests for ID lookup, matching commits, notes with multiple IDs, and tickets with no matching commits.

# Acceptance Criteria
- `tickets diff <id>` accepts a full ticket ID or a unique ID prefix across all ticket statuses.
- An ambiguous or unknown ID gives the same error and exit status as `tickets show`.
- The output includes the patch for each commit whose ticket note contains the resolved ID, and excludes unrelated
  commits. A note that lists more than one ticket ID still matches each ticket it lists.
- In an interactive terminal, users can scroll through the patches in `less` and quit the view normally.
- If no commits reference the ticket, the command reports this without opening `less`.

# Events
[CREATE]
