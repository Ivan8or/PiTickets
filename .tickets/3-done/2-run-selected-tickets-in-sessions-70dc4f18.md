description: Run selected tickets in separate Pi sessions and show a summary.
type: feature
parent: n/a
---
# Context
Keep ticket work in separate sessions and do not start the next ticket until
Pi finishes the current turn.

# Plan
- Start a named session for each submitted ticket and show the ticket status.
- Send the ticket prompt and advance when Pi finishes the turn.
- Show a summary in a new session after the last ticket in a batch.

# Acceptance Criteria
- Each ticket gets its own title, prompt, and status indicator.
- A batch follows selection order and reports the tickets that ran.

# Events
[CREATE]
ticket created.

[NOTE]
Pi saves the report session only after it has a conversation message.
Use a display entry so the report does not require a model request.

[NOTE]
A mock provider verified session order, titles, status, and interruption.
