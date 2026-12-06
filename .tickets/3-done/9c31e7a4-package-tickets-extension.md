description: Ship tickets-commands as a PiTickets package extension.
type: bug
parent: 61ba3e9d
---
# Context
The project-local extension is only discovered in this checkout. Users need
to install the PiTickets package and use its command on other ticket boards.

# Plan
- Move the extension to the package extension directory.
- Expose the extension and the ticket skill in the Pi package manifest.
- Test installation and command discovery from a different project.

# Acceptance Criteria
- Installing this checkout provides /tickets and the ticket skill.
- The command uses the package CLI on the current project's board.

# Events
[CREATE]
ticket created.
