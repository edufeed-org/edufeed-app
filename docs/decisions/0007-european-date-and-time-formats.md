# 0007 Dates DD.MM.YYYY and 24-hour times everywhere

## Decision

Dates are shown and entered as DD.MM.YYYY, times as 24-hour HH:MM, in
every locale and whatever the browser's locale is.

## Why

The audience is German-speaking schools and institutions. Browsers with an
English locale render native date inputs as MM/DD/YYYY, which is wrong for
them and leads to swapped day and month.

## How code follows it

- Display through `src/lib/helpers/dates.js` (`formatDate`,
  `formatTimestamp`); never `toLocaleDateString()` without a locale.
- Input through `EuropeanDateInput` and `EuropeanTimeInput`
  (`src/lib/components/shared/`). Native date and time inputs cannot be
  forced to this format; `no-native-date-inputs.test.js` fails on any.
