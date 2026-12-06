description: Edit the remaining ticket queue while a ticket session runs.
type: feature
parent: n/a
---
# Context
Users must be able to add or remove upcoming work during a ticket run.
The current ticket must stay out of the picker and run to completion.

# Plan
- Identify the live ticket session that owns the remaining queue.
- Reuse the pending queue picker and exclude the current ticket.
- Use the saved queue to advance after the current ticket finishes.

# Acceptance Criteria
- /tickets shows the remaining selection in an extension-owned ticket session.
- The current ticket does not appear in the picker.
- Enter saves additions and removals, even when the new selection is empty.
- A failed or interrupted ticket does not start the next ticket.

# Events
[CREATE]
ticket created.

[NOTE]
Pi loads a new extension instance for each replacement session. Share only
live queues by session ID. Tested queue edits, empty selections, aborted runs,
and summaries with mock sessions and a Pi 1.8.0 terminal.
