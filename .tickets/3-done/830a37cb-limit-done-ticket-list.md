description: Limit each status section of the tickets list to ten entries.
type: feature
parent: n/a
---
# Context
Long status lists can push other tickets out of view. The picker and queue
still need the full list, including tickets the default display hides.

# Plan
- Show the ten newest matching tickets per status and count the rest.
- Let users and the queue request the full list with `--all`.
- Test the limit, filtering, and queue behavior.

# Acceptance Criteria
- Show `(and N more)` below the tenth ticket when more matches exist.
- Apply the limit separately to the done, todo, and active sections.
- Show every matching ticket in all sections with `--all`.

# Events
[CREATE]

[NOTE]
Apply the same display limit to every status.
old: Limit only the done section unless the user gives `--all`.
new: Limit each section unless the user gives `--all`.
