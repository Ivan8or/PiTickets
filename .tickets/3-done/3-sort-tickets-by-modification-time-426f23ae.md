description: List the most recently modified tickets first in each status.
tags: feature, tickets
parent:
date: 2026-12-04
---
# Context
The list command shows tickets in file name order. Show recently changed
tickets first so that they are easy to find.

# Plan
- Sort the tickets in each status by file modification time.
- Test the list command with files that have different modification times.

# Acceptance Criteria
- Each status shows the most recently modified tickets first.
- The status order, description filter, and empty status output do not change.

# Events
[CREATE]
ticket created.

[NOTE]
The list command sorts each status by file modification time before it
filters descriptions. Smoke tests passed for order within the same second,
status order, filters, empty or missing statuses, and the show command.
