# PiTickets

## Run tickets from Pi

Install this Pi package from its checkout (tested with Pi 1.8.0):

```sh
pi install .
```

Start Pi in a project with a `.tickets` board, or run `/reload` in an existing
session. The package provides the [tickets-commands](extensions/tickets-commands/index.ts)
extension and the [tickets skill](skills/tickets/SKILL.md). It also registers the
standalone `tickets` command as described below.

Type `/tickets` to open the ticket picker, even while Pi is responding. The
picker lists open tickets from both the todo and active statuses; done tickets
stay hidden. Queued items appear first in run order, followed by the other todo
and active tickets in newest-first order by file creation time (or modification
time if unavailable). The extension
reads the nearest `.tickets` board in the current directory or its parents. It
does not run the CLI. The picker shows up to 10 tickets at a time. The last line
shows how many are hidden below. The top level shows epic tickets and tickets
without a matching epic entry. Epic children appear only inside their epic,
even when they are queued. Tickets whose epic has no entry stay at the top level
so they remain reachable.

Rows use `id | type | description`. A nonempty `epic` header adds `[epic name]`
before the description, except for `n/a` (case-insensitive). Epic tickets show
their own epic name too. Session titles and summaries use the same labels.

- **↑/↓** move the highlight; **Page Up/Down** scroll by a page.
- **Space** toggles a normal ticket. Numbers show the run order and close up
  when you remove a ticket from the selection.
- **Enter** or **Space** on an epic opens a separate scroll view of its child
  tickets, newest first, without selecting the epic. **Esc** returns to
  the top-level list and restores its highlight and scroll position. Selections
  keep the same run order across both views.
- **Enter** on a normal ticket saves the numbered selection. When starting a
  new queue, it uses the highlighted ticket if nothing is selected. When editing
  an existing queue, deselect everything and confirm to save an empty queue.
  **Del** clears the queued selection immediately. **Esc** at the top level
  discards all selection changes.

Tickets marked done are removed from the queue when you open the picker or
before the runner starts the next ticket.

If Pi is responding, the queue waits without interrupting it. Run `/tickets`
again to add or remove tickets before work starts. During a ticket run,
`/tickets` edits the remaining queue and leaves out the ticket in progress.
If a turn finishes while the picker is open, the queue waits for you to close it.
Interrupting an unrelated turn does not clear queued tickets; the runner starts
when that turn settles. If you interrupt a ticket turn, the runner pauses and
keeps that ticket first, followed by the remaining queue. Reopen `/tickets` and
confirm to resume, or press **Del** to clear the queue. The queue stays in memory
for the active Pi session; exiting Pi clears it.

With Pi's normal session persistence enabled, each ticket gets its own saved
session titled `id | type | description` and the user message `complete ticket <id>`.
Find and reopen these sessions with `/resume`. The queue runs one ticket at a
time, then opens a separate summary session, even if only one ticket ran. The
summary lists each ticket's ID and description followed by its final assistant
reply, in run order. It also shows the total time spent at the top and the time
each ticket took next to its title. It does not ask the model to write a new report or verify
or change board status. If you interrupt a ticket turn or it does not finish
normally, the queue pauses in that ticket's session and retains the current
ticket before the remaining tickets. Reopen `/tickets` to resume the queue.

The extension uses the model selected immediately before each ticket starts. A
model change between tickets applies to the next ticket.

## Start an ordered ticket run from the command line

Run `pi tickets` to open the ticket picker when Pi starts. To start a run with
specific tickets, use `pi tickets <id>...` with full IDs or unique hexadecimal
prefixes. The extension resolves every ID across all board statuses before it
starts a run. It reports an ambiguous ID as `ambiguous ticket '<prefix>'`, like
the CLI. Pi runs tickets in the order given and applies the per-ticket model
selection rule described above.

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

### Automatic command registration

On macOS and Linux (including WSL), the separate `tickets-path` helper makes
`<agent-dir>/bin/tickets` available when a Pi session starts or reloads. The
default is `~/.pi/agent/bin/tickets`. It creates a symlink to the bundled CLI
when the path is empty. It accepts an existing link or executable file with
identical CLI contents without replacing it. The helper uses Pi's effective agent directory,
including `--agent-dir` and `PI_CODING_AGENT_DIR` overrides.

For access outside Pi, that directory must already be on your shell's PATH.
For example, add `export PATH="$PATH:$HOME/.pi/agent/bin"` to your shell's startup
configuration once. The helper does not edit shell configuration. Native
Windows command registration is not supported; the CLI needs a POSIX shell.

Repeated loads leave the same link alone. The helper never replaces another
file, directory, or unrelated link, even a broken one; it warns once per
conflict during a Pi process. Remove a conflicting path yourself only if you no
longer need it. An extension-only installation without the bundled CLI still
loads normally.

Closing Pi leaves `tickets` available. Pi has no uninstall hook, so after
uninstalling this package or Pi, remove the link manually:

```sh
rm "$HOME/.pi/agent/bin/tickets"
```

Use the corresponding path if you chose a custom agent directory. To stop
registration while keeping the package installed, disable `tickets-path` with
`pi config`, reload Pi, then remove the link. Otherwise the next session start
or reload recreates it.

### CLI commands

`tickets list` (or `tickets ls`) includes all tickets, including epic children.
It shows the 10 newest tickets per status; use `--all` to remove that limit.
Descriptions start with `[epic name]` when the `epic` header is nonempty and not
`n/a` (case-insensitive), including on epic tickets themselves.

Use `--epic NAME|ID` to show only that epic and its tickets. Use `--filter PATTERN`
(or `--search PATTERN`) to match original descriptions with a case-insensitive
extended regex. The display prefix does not change what the filter matches.

`tickets show <id>` accepts a full ticket ID or a prefix that matches exactly
one ticket across all statuses. If more than one ticket matches, it prints
`ambiguous ticket '<prefix>'` and exits with status 1.

`tickets rm <id>` uses the same lookup as `show`. It prints `id | description`
with the full ticket ID, then asks for confirmation. Enter `y` or `yes` to delete
the `.md` file. Other answers, an empty line, or end of input leave it in place.
The command does not change Git notes.

`tickets diff <id>` uses the same lookup as `show`. It prints the Git patches
for commits whose notes in `refs/notes/tickets` contain the full ticket ID on a
line by itself. A note can link a commit to several tickets by listing one ID
per line. For merge commits, the patch is relative to the first parent.

When output goes to a terminal and `less` is available, use it to scroll and
press `q` to quit. Redirect or pipe the output to get unpaged patches. If no
commits match, the command reports that and does not open `less`.
