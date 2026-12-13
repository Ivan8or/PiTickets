# Ticket Run Concurrency
The extension coordinates the picker, the current assistant turn, and the ticket runner in one Pi process.

## Ticket Run Diagram
```text
Pi process [process]
|
+-- tickets extension [async]
    |
    +-- /tickets picker [UI]
    |   +-- reads: todo tickets
    |   +-- writes: pending queue
    |   +-- Del clears: pending queue
    |
    +-- queue runner [async]
        +-- waits for: current turn
        +-- reads: pending queue
        +-- creates: ticket session
        |   +-- sends: ticket prompt
        |   +-- waits for: assistant turn
        |   +-- success: advances queue
        |   +-- interrupt: restores current ticket and pauses
        +-- creates: summary session after final ticket
```
