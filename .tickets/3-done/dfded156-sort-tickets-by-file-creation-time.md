description: List the most recently created ticket files first in each status.
type: feature
parent: n/a
---
# Context
Bulk edits can give older and newer tickets the same modification time.
File creation time keeps those edits from changing the list order.

# Plan
- Sort tickets by file creation time when the filesystem provides it.
- Check the order for files with different creation and modification times.

# Acceptance Criteria
- Each status lists the newest files first by creation time when available.
- Status grouping and description filters stay the same.

# Events
[CREATE]
ticket created.

[NOTE]
Use creation-time sorting if ls supports it. Otherwise, use modification time.
Tests passed for differing creation and modification times, the fallback,
filters, and empty statuses. Read-only checks in AutoRetoSwap confirmed
creation-time order for all 74 tickets.
