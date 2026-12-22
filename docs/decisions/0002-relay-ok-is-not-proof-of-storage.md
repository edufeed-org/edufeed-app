# 0002 A relay's OK does not prove the event is stored

## Decision

When verifying that a publish worked (in a test against a live relay, in a
bug report, in a migration), read the event back with a REQ. An `["OK", id,
true]` alone is not evidence.

## Why

Some relays acknowledge an event and drop it silently, for example kind 1
from pubkeys they do not know. Some relays process a kind 5 but never serve
it back; there the check is that the target is gone, not that the kind 5
is visible.

## How code follows it

- Live checks and scripts REQ the event back from each relay written to.
- Deletion checks look for the deleted event, not for the deletion.
