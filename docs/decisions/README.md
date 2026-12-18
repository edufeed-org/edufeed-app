# Decisions

Product and protocol decisions with the reason they were made, so they are
not argued again every time the code is touched. Each record is short:
what was decided, why, and how code follows it.

Add a record when a decision constrains future code and its reason is not
obvious from the code. Change a record when the decision changes; keep the
reason for the change in the record.

| Record                                                          | Decision                                                               |
| --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [0001](0001-confirmed-absence-before-creating-a-replaceable.md) | Create a replaceable list only after relays confirmed it is absent     |
| [0002](0002-relay-ok-is-not-proof-of-storage.md)                | A relay's OK does not prove the event is stored                        |
| [0003](0003-identity-kinds-go-beyond-the-outbox.md)             | Profile and relay lists are published beyond the author's write relays |
| [0004](0004-no-derived-data-on-signed-events.md)                | Data the app derives never goes onto a user-signed event               |
| [0005](0005-notifications-are-not-gated.md)                     | The inbox reads ungated relays, also in gated mode                     |
| [0006](0006-user-notices-go-through-termi.md)                   | Notices and hints are Termi cards, not page banners                    |
| [0007](0007-european-date-and-time-formats.md)                  | Dates DD.MM.YYYY and 24-hour times everywhere                          |
| [0008](0008-kanban-boards-are-created-elsewhere.md)             | The app shows kanban boards but does not create them                   |
