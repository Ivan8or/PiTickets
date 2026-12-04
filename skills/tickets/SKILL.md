---
name: tickets
description: a system for agents to organize past, present, and future tasks in a project. use this skill to understand the tickets system before doing any research or code changes
---
## initial ticket system setup
follow these instructions if the current project does not yet have a .tickets directory:
1. create a .tickets directory in the root of the project
2. create subdirectories 1-todo, 2-active, 3-done inside of .tickets
3. ensure the project .gitconfig is set to copy git notes after rebases so they don't get erased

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

be careful not to create a duplicate of an existing ticket; always check the todo and active directories before making a ticket.


## committing code changes for a ticket
if the ticket you are currently working on involves code changes, always git commit the changes after completing it and moving the ticket status to done.
after making the git commit, add a git note in the 'ticket' namespace that specifies the ticket id associated with the commit.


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
`$priority-$name-$id.md`

$priority is an integer value from 1-5, with 1 being the highest priority and 5 being the lowest.
$name is a hyphen separated descriptive title (roughly 3 to 10 words) that holds a succinct description of the aim of the ticket.
$id is an 8 character randomly generated hexadecimal string that acts as a unique identifier for the ticket.

the $priority and $name of a ticket can be modified at any time as deemed necessary, but the identifier must not be changed after initial creation.


## ticket file structure
a ticket file has the following structure:
```
description: $description
tags: $tags
parent: $pid
date: $date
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

### Header
the header is designed to be machine parseable, perfect for the `head` command followed by regex or other filtering to allow ai assistants to quickly search through many tickets for relevant context.

$description is a 1-2 sentence line that explains what the ticket aims to do, designed to provide maximum context when grepped in bulk alongside other tickets' descriptions.
$tags is a comma and space separated list of tags that categorize the ticket:
- always use one of "feature", "bug", "chore", "research" to describe the type of ticket
- use feature names that the ticket affects; scan existing tickets to see what feature names they use to avoid creating two different tags for the same feature
$pid is the ticket id of the parent ticket to this ticket (if there is one; leave blank if none)
$date is the date the ticket was made (formatted as YYYY-MM-DD)

### Body
the body contains the majority of information relating to the ticket.
all text in the ticket body must:
- respect an 80 character width limit; split up lines longer than 80 characters.
- follow ASD-STE100 Simplified Technical English

$context is a multi sentence text block that explains the motivation behind the ticket's ask.
$plan is a bullet list of expected steps that need to be done to complete the ticket.
$criteria is a brief bullet list of what the end state of the project is expected to be after this ticket is properly completed

#### Events
$events is an extensive audit log of updates to the ticket
it captures events such as:
- changed ticket requirements (ALTER)
- a subticket was created (SUBTICKET)
- discovered blockerswhile working on the ticket that prevent reaching the acceptance criteria (NOTE)
- discovered differences between the planned implementation steps and what was actually done (NOTE)

each log entry in $events should be formatted like so:
```
[$type]
$details

```

where $type is an enum and can be one of the following:
- CREATE: the first event in any ticket. details is always 'ticket created.'
- ALTER: some part of the ticket context / plan / criteria / header section was modified. details uses `diff` format to indicate the change
- NOTE: the event is a notable step for achieving the goal the ticket (whether good or bad). details briefly describes the notable step
- SUBTICKET: a subticket for this ticket was made. details is formatted as 'subticket created: $id | $description' where $id and $description are that of the subticket





