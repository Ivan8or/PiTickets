---
name: tickets
description: a system for agents to organize past, present, and future tasks in a project. use this skill to understand the tickets system before doing any research or code changes
---

## initial ticket system setup
follow these instructions if the current project does not yet have a .tickets directory:
1. create a .tickets directory in the root of the project
2. create subdirectories 1-todo, 2-active, 3-done inside of .tickets
3. ensure the project .gitconfig is set to copy git notes after rebases so they don't get erased
4. ensure /.tickets/ is in .gitignore

## making a ticket
criteria to warrant making a new ticket for some candidate task:
- a non-trivial amount of work is required to complete the candidate task
- completion of the candidate task will have a lasting impact / the results will be valuable to retain

tickets can be made:
- in response to the user's current request if it meets our new ticket criteria
- after discovering either an issue or a missing functionality while in the process of reviewing or writing code for the user / for another ticket.

when making a ticket for the user's current request:
- you should make more than one ticket if the request is secretly multiple tasks where each separate task fits our criteria
  - in this case either make multiple distinct tickets or a parent ticket with subtickets
- remember to make a ticket before starting on the work; the ticket must exist first
- do not exceed the scope of the user's request in the ticket requirements

be careful not to create a duplicate of an existing ticket; always check the todo and active directories before making a ticket.

## working on a ticket
when you start work on a ticket, be sure to grasp the full intended scope of the ticket by looking at which other tickets are still in todo and active so you don't overstep the ticket's intended scope.
if your ticket is part of an epic, look at all past and present tickets including the epic ticket to fully understand what portion of the epic you are meant to complete.

### committing code changes for a ticket
if the ticket you are currently working on involves code changes, always git commit all changes you made after completing the ticket and moving the ticket status to done.
after making the git commit, add a git note in the 'tickets' namespace that specifies the ticket id associated with the commit. for multiple tickets include one ticket id per line.

## ticket statuses
the .tickets directory contains subdirectories that represent the different statuses a ticket can be in.

### 1-todo
all tickets start in the todo status.
these tickets represent future planned work that is suspected to be worthwhile to complete at some point.
tickets can sit in this status for a long time. they need to be double-checked before being started to ensure they are not stale / irrelevant.

### 2-active
currently being worked on tickets are moved to the active status.
the events section of tickets in this status should be continuously appended to as new information about the task comes in

### 3-done
after a ticket is completed it is moved to the done status.
these tickets generally do not receive further updates, and mainly exist to allow future agents to look at past context to learn about the history of a feature / the project.


## ticket name structure
ticket files are named in a specific format:
`$id-$name.md`

$id is an 8 character randomly generated hexadecimal string that acts as a unique identifier for the ticket.
$name is a hyphen separated descriptive title (roughly 3 to 10 words) that holds a succinct description of the aim of the ticket.

the $name of a ticket can be modified at any time as deemed necessary, but the $id must not be changed after initial creation.


## ticket file structure
a ticket file has the following structure:
```
---
description: $description
type: $type
epic: $epic
needs: $dependencies
---
# Context
$context

# Plan
$plan

# Acceptance Criteria
$criteria

# Events
$events
```

this structure has two main sections: the header, and the body.
all text in the ticket should follow ASD-STE100 Simplified Technical English and use active voice.

### Header
the header is designed to be machine parseable, perfect for the `head` command followed by regex or other filtering to allow ai assistants to quickly search through many tickets for relevant context.

$description is a single sentence that explains what the ticket aims to do. write it with `grep`pability in mind.
$type is one of "feature", "bug", "chore", "research", "docs", "epic"
$epic is the name of the epic the ticket falls under. epic tickets will use their own epic title in this field. the name should be 1 to 3 words, very short, and space separated. (set to `null` if no epic)
$needs is a space separated list of ticket ids that need to be implemented before this ticket can be started. (set to `null` if none) 

#### epic tickets
epic tickets are designed specifically to be the parent of multiple tickets.
epic tickets may not be nested.

### Body
the body contains the majority of information relating to the ticket.
all text in the ticket body must respect a 120 character width limit; split up lines longer than 120 characters.

$context is a text block that in very simple terms explains the motivation behind the ticket's ask. if a user was the creator, include the user's exact wording that prompted ticket creation in here.
$plan is a bullet list of expected steps that need to be done to complete the ticket.
$criteria is a brief bullet list of what the end state of the project is expected to be after this ticket is properly completed

#### Events
$events is an extensive audit log of updates to the ticket

each log entry in $events should be formatted like so:
```
[$type]
$details

```

$type is an enum and can be one of 'CREATE', 'TICKET', 'BLOCKER', 'CORRECT', 'NOTE'.
$details is an extremely brief and simple-language sentence that adds context to the event.

the following explains when and how events of various types should be added to the log:
- CREATE
  the first event in any ticket.
  no $details
- TICKET
  another ticket was made that relates to this ticket
  $details is always '[created|modified] ticket: $id | $description'
  if modifying a ticket, include a second line in $details that very tersely explains what the modification was. 
- BLOCKER
  something prevents the ticket from reaching all its acceptance criteria right away and needs extra work or decisions to overcome
- CORRECT
  the user asked for a correction to the work the assistant made during completion of the ticket
  $details tersely explains what the desired change is, then on separate lines specifies old and new behavior as old: ... and new: ... 
- NOTE
  any extra information that comes up and is deemed very important to add to the ticket during the process of completing it

