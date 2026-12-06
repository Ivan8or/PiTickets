description: Decouple the tickets commands extension from the CLI.
type: bug
parent: n/a
---
# Context
The CLI changed its `todo:` heading to `todo (N):`. The picker looked for the
old heading and could not load the board. The two interfaces must work
independently.

# Plan
- Read todo files and done IDs directly from the board in the extension.
- Test both interfaces with the other one absent.

# Acceptance Criteria
- The extension works without the CLI executable or its output.
- The CLI works without the extension.
- The two interfaces share the board format, but no code.

# Events
[CREATE]
