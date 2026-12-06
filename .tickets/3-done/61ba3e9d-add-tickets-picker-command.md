description: Add the /tickets command and its ordered ticket picker.
type: feature
parent: n/a
---
# Context
Start work from the Pi terminal without entering ticket IDs by hand.

# Plan
- Use the ticket CLI to get todo tickets in its existing sort order.
- Add a scrolling picker that assigns numbers in selection order.

# Acceptance Criteria
- The picker starts on the newest todo ticket.
- Space changes the selection and removes gaps in the numbering.
- Enter submits the selection or the highlighted ticket if none is selected.

# Events
[CREATE]
ticket created.

[NOTE]
Tested scroll, numbering, and cancellation with 16 todo tickets in Pi.
