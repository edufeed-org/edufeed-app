/**
 * The Christmas decoration (FestiveLayer) shows from 1 December to 6 January,
 * in the visitor's local time.
 * @param {Date} [date]
 */
export function isFestiveSeason(date = new Date()) {
  const month = date.getMonth();
  return month === 11 || (month === 0 && date.getDate() <= 6);
}
