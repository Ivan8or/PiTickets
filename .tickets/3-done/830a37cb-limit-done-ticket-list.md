description: Limit the done section of the tickets list to ten entries.
type: feature
parent: n/a
---
# Context
Long done lists can push todo and active tickets out of view. The queue still
needs to find all done tickets, including those the default list hides.

# Plan
- Show the ten newest matching done tickets and count the remaining matches.
- Let the queue request the full list to keep its done-ticket checks intact.
- Test the limit, filtering, and queue behavior.

# Acceptance Criteria
- Show `(and N more)` below the tenth done ticket only when more matches exist.
- Do not limit the todo or active section.
- Keep all done tickets available to the queue.

# Events
[CREATE]
