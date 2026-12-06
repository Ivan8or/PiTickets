description: Allow tickets show to resolve an unambiguous ticket ID prefix.
type: feature
parent: n/a
---
# Context
Users want to enter a short ticket ID in `tickets show` instead of copying
all eight characters. The command must reject a prefix that matches more
than one ticket.

# Plan
- Resolve ticket ID prefixes across all status directories.
- Add CLI tests for unique, ambiguous, and missing matches.

# Acceptance Criteria
- A unique ID prefix displays the matching ticket.
- If more than one ticket matches, the command prints
  `ambiguous ticket '<prefix>'` and exits with status 1.
- A unique full ID still displays its ticket. A missing ID still gives a
  ticket-not-found error.

# Events
[CREATE]
