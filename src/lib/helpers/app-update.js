/**
 * Pure decision behind the "new version available" toast in the root layout.
 *
 * The toast is shown at most once per page lifetime (`prompted`), and never
 * while a call is live: a reload mid-conference would drop the user out of
 * the room, so the prompt waits until the call phase returns to idle.
 * Unless a lazily loaded part already failed to load (`chunkFailed`): the
 * new build replaced the files this tab asks for, so e.g. the call chat can
 * no longer open and only a reload helps — the user decides when.
 *
 * @param {{ updateAvailable: boolean, inCall: boolean, prompted: boolean, chunkFailed?: boolean }} input
 * @returns {boolean} true when the toast should be shown now
 */
export function shouldPromptUpdate({ updateAvailable, inCall, prompted, chunkFailed = false }) {
  return Boolean(updateAvailable) && (!inCall || chunkFailed) && !prompted;
}
