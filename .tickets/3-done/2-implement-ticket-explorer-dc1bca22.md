description: Implement the tickets command to initialize, list, and search boards.
tags: feature, tickets
parent:
date: 2026-12-04
---
# Context
The tickets skill defines the board layout. The command is an empty script.
The command must find a board from a directory below the board.

# Plan
- Find the nearest board in the current directory or its parents.
- Add the status, init, and search commands.
- Test the commands in temporary directories.

# Acceptance Criteria
- Status lists Markdown tickets by status.
- Init makes a board only if no board exists in the current directory or a
  parent directory.
- Search matches the description and tags and lists the newest matches first.
- The skill file does not change.

# Events
- Added board lookup and the status, init, and search commands.
- Smoke tests passed for board lookup, the init checks, status output, and
  search matches and order.
