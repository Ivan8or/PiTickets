description: Queue and edit ticket selections while an unrelated Pi turn runs.
type: feature
parent: n/a
---
# Context
Users must be able to prepare ticket work without interrupting a Pi turn.
They must be able to change that selection before the turn finishes.

# Plan
- Check how Pi dispatches commands and waits for a turn to finish.
- Keep a pending selection for the session and reopen the picker with it.
- Start the latest selection only after the turn settles and the picker closes.

# Acceptance Criteria
- /tickets opens during an unrelated turn without stopping that turn.
- Enter saves the pending queue. Escape leaves it unchanged.
- Reopening the picker shows the pending selection in its saved order.
- When the turn finishes, one runner uses the most recently saved queue.

# Events
[CREATE]
ticket created.

[NOTE]
Pi dispatches extension commands during a turn. Let the command return after
it saves the queue. Wait for Pi to settle and for the picker to close before
starting work. Verified both waits in a Pi 1.8.0 terminal with a mock provider.
