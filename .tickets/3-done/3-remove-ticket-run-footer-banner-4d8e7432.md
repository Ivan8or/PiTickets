description: Remove the working-on-ticket banner from the Pi footer.
type: chore
parent: n/a
---
# Context
The ticket session title already identifies the ticket. The footer does not
need to repeat the ticket ID and description.

# Plan
- Remove the ticket-specific footer status updates.
- Verify that the session title and ticket prompt do not change.

# Acceptance Criteria
- Ticket runs do not show the working-on-ticket banner.
- Ticket sessions still show the ticket ID and description in the title.

# Events
[CREATE]
ticket created.

[NOTE]
Tested single and batch runs with a mock session that has no footer status
API. Verified the titles, prompts, selection order, and summary.
