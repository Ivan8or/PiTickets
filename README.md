# PiTickets

## Run tickets from Pi

Install this Pi package from its checkout (tested with Pi 1.8.0):

```sh
pi install .
```

Start Pi in a project with a `.tickets` board, or run `/reload` in an existing
session. The package provides the [tickets-commands](extensions/tickets-commands.ts)
extension and the [tickets skill](skills/tickets/SKILL.md).

Type `/tickets` to open the todo picker. It uses the same newest-first order as
[`tickets list`](bin/tickets). The extension uses the CLI bundled with the package;
there is no need to put `tickets` on `PATH`. The picker shows up to 10 tickets
at a time. The last line counts the tickets hidden below the visible list.

- **↑/↓** move the highlight; **Page Up/Down** scroll by a page.
- **Space** toggles a ticket. Numbers show the run order and close up when you
  remove a ticket from the selection.
- **Enter** runs the numbered selection, or just the highlighted ticket if
  nothing is selected. **Esc** closes the picker without starting work.

Each ticket gets a fresh session titled `id | description`, the user message
`complete ticket <id>`, and a working indicator in the footer. A single ticket
leaves its session open. A batch runs one ticket at a time, then opens a separate
summary session without asking the model to write the report. If you abort a run
or the turn does not finish normally, the queue stops in that ticket's session.
The summary reports completed Pi runs; it does not verify or change board status.
