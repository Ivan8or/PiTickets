description: Remove completed tickets from the /tickets queue before display or dispatch.
type: bug
parent: n/a
---
# Context
A ticket can move to done after the user adds it to the /tickets queue.
The queue must not show or start a ticket that is already done.

# Plan
- Check the current status of queued tickets by ID when /tickets opens and
  before the runner starts the next ticket.
- Remove completed tickets from the saved queue and keep the order of the
  remaining tickets.
- Add regression tests for both checks, including a queue that becomes empty.

# Acceptance Criteria
- Reopening /tickets removes completed tickets from the saved queue and does
  not show them as queued.
- If a queued ticket completes before its turn, the runner skips it and
  starts the next unfinished ticket in queue order.
- If no tickets remain after the check, the runner does not start a ticket.

# Events
[CREATE]
ticket created.

[NOTE]
The runner continues after Pi replaces the session. Use a CLI call that does
not depend on the old session. Tests use real ticket files to check queue order,
removal on cancel, and empty queues.
