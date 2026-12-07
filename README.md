# PiTickets

## Run tickets from Pi

Install this Pi package from its checkout (tested with Pi 1.8.0):

```sh
pi install .
```

Start Pi in a project with a `.tickets` board, or run `/reload` in an existing
session. The package provides the [tickets-commands](extensions/tickets-commands/index.ts)
extension and the [tickets skill](skills/tickets/SKILL.md).

Type `/tickets` to open the todo picker, even while Pi is responding. Queued
items appear first in run order, followed by other todo tickets in newest-first
order by file creation time (or modification time if unavailable). The extension
reads the nearest `.tickets` board in the current directory or its parents. It
does not run the CLI. The picker shows up to 10 tickets at a time. The last line
shows how many are hidden below.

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

With Pi's normal session persistence enabled, each ticket gets its own saved
session titled `id | description` and the user message `complete ticket <id>`.
Find and reopen these sessions with `/resume`. The queue runs one ticket at a
time, then opens a separate summary session, even if only one ticket ran. The
summary lists each ticket's ID and description followed by its final assistant
reply, in run order. It does not ask the model to write a new report or verify
or change board status. If you abort a run or the turn does not finish normally,
the queue stops in that ticket's session.

## Start an ordered ticket run from the command line

Run `pi tickets` to open the todo picker when Pi starts. To start a run with
specific tickets, use `pi tickets <id>...` with full IDs or unique hexadecimal
prefixes. The extension resolves every ID across all board statuses before it
starts a run. It reports an ambiguous ID as `ambiguous ticket '<prefix>'`, like
the CLI. Pi runs tickets in the order given and uses its default model for each
ticket session.

For example:

```sh
pi tickets 59167fc2 4ab2
```

This startup command requires an interactive terminal. It does not use or
launch the standalone `tickets` CLI.

## Use the standalone CLI

Run [`bin/tickets`](bin/tickets) with `init`, `list`, `show`, `rm`, `diff`, or `help`.
The CLI works without Pi or the extension. The two interfaces share only the
on-disk `.tickets` board format.

`tickets show <id>` accepts a full ticket ID or a prefix that matches exactly
one ticket across all statuses. If more than one ticket matches, it prints
`ambiguous ticket '<prefix>'` and exits with status 1.

`tickets rm <id>` uses the same lookup as `show`. It prints `id | description`
with the full ticket ID, then asks for confirmation. Enter `y` or `yes` to delete
the `.md` file. Other answers, an empty line, or end of input leave it in place.
The command does not change Git notes.

`tickets diff <id>` uses the same lookup as `show`. It prints the Git patches
for commits whose notes in `refs/notes/ticket` contain the full ticket ID on a
line by itself. A note can link a commit to several tickets by listing one ID
per line. For merge commits, the patch is relative to the first parent.

When output goes to a terminal and `less` is available, use it to scroll and
press `q` to quit. Redirect or pipe the output to get unpaged patches. If no
commits match, the command reports that and does not open `less`.
