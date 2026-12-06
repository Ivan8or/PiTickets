# PiTickets

## Run tickets from Pi

Start Pi (tested with 1.8.0) from this checkout and trust the project if prompted.
Pi loads [tickets-commands](.pi/extensions/tickets-commands.ts) automatically.
To use it from another checkout, start Pi there with
`pi -e /path/to/PiTickets/.pi/extensions/tickets-commands.ts`.

Type `/tickets` to open the todo picker. It uses the same newest-first order as
[`tickets list`](bin/tickets).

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
