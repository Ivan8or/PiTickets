description: Add scrolling and a hidden ticket count to the /tickets picker.
type: feature
parent: n/a
---
# Context
The /tickets picker must stay compact when the project has many tickets.
Users need to see how many tickets are below the visible list.

# Plan
- Review the picker and the Pi TUI guidance.
- Limit the visible list and update it when the selection moves.
- Test the hidden count, navigation, and selection.

# Acceptance Criteria
- The picker shows no more than 10 tickets at a time.
- The final line shows the number of tickets hidden below the visible list.
- Users can scroll in both directions and select any ticket.

# Events
[CREATE]
ticket created.

[NOTE]
Kept the existing scroll controls. Tested the row limit, hidden count,
terminal resize, and selection order with Pi TUI 1.8.0 keybindings.
