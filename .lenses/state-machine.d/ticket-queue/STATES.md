# Ticket Queue States

## States
| State | Description |
| --- | --- |
| Empty | The current Pi session has no queued tickets. |
| Queued | Tickets wait for Pi to become idle or wait for the user to resume them. |
| Running | One ticket is active and the queue holds any remaining tickets. |
| Paused | A ticket turn did not finish, so the queue keeps that ticket first and stops. |
| Complete | All tickets finished and Pi opened the run summary. |
| Closed | Pi closed the in-memory queue when the session ended. |

## Transitions
| Transition | Start | End | Description |
| --- | --- | --- | --- |
| Select | Empty | Queued | The user saves one or more tickets in the picker. |
| Start | Queued | Running | Pi starts the queue when it can run ticket work. |
| Finish with work | Running | Running | Pi completes one ticket and starts the next queued ticket. |
| Finish all | Running | Complete | Pi completes the last ticket and opens the run summary. |
| Stop turn | Running | Paused | Pi restores the interrupted or failed ticket before the remaining queue. |
| Resume | Paused | Running | The user confirms the saved queue in the picker. |
| Cancel edit | Queued | Queued | The user presses Esc and keeps the saved queue unchanged. |
| Cancel paused edit | Paused | Paused | The user presses Esc and keeps the paused queue unchanged. |
| Delete | Queued | Empty | The user presses Del in the picker to clear the queue. |
| Delete paused | Paused | Empty | The user presses Del in the picker to clear the paused queue. |
| Delete remaining | Running | Running | The user presses Del to clear pending tickets while the current ticket runs. |
| End session empty | Empty | Closed | Pi ends the session and drops its in-memory queue. |
| End session queued | Queued | Closed | Pi ends the session and drops its in-memory queue. |
| End session running | Running | Closed | Pi ends the session and drops its in-memory queue. |
| End session paused | Paused | Closed | Pi ends the session and drops its in-memory queue. |
| End session complete | Complete | Closed | Pi ends the session and drops its in-memory queue. |
