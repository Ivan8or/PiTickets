# PiTickets

## Run tickets from Pi

Install this Pi package from its checkout (tested with Pi 1.8.0):

```sh
pi install .
```

Start Pi in a project with a `.tickets` board, or run `/reload` in an existing
session. The package provides the [tickets-commands](extensions/tickets-commands.ts)
extension and the [tickets skill](skills/tickets/SKILL.md).

Type `/tickets` to open the todo picker, even while Pi is responding. Queued
items appear first in run order, followed by other todo tickets in the same
newest-first order as [`tickets list`](bin/tickets). The extension uses the CLI
bundled with the package; there is no need to put `tickets` on `PATH`. The picker
shows up to 10 tickets at a time. The last line shows how many are hidden below.

- **↑/↓** move the highlight; **Page Up/Down** scroll by a page.
- **Space** toggles a ticket. Numbers show the run order and close up when you
  remove a ticket from the selection.
- **Enter** saves the numbered selection. When starting a new queue, it uses
  the highlighted ticket if nothing is selected. When editing an existing
  queue, deselect everything to clear it. **Esc** discards selection changes.

Tickets marked done are removed from the queue when you open the picker or
before the runner starts the next ticket.

If Pi is responding, the queue waits without interrupting it. Run `/tickets`
again to add or remove tickets before work starts. During a ticket run,
`/tickets` edits the remaining queue and leaves out the ticket in progress.
If a turn finishes while the picker is open, the queue waits for you to close it.
Interrupting the turn stops the queued work.

Each ticket gets a fresh session titled `id | description` and the user message
`complete ticket <id>`. A single ticket leaves its session open. A batch runs one
ticket at a time, then opens a separate summary session without asking the model
to write the report. If you abort a run or the turn does not finish normally,
the queue stops in that ticket's session.
The summary reports completed Pi runs; it does not verify or change board status.
