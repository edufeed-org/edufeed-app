// @ts-nocheck
/** @vitest-environment jsdom */
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';

vi.mock('$lib/paraglide/messages', () => ({
  common_cancel: () => 'common_cancel',
  groups_call_timer_title: () => 'groups_call_timer_title',
  groups_call_timer_hint: () => 'groups_call_timer_hint',
  groups_call_timer_preset: () => 'groups_call_timer_preset',
  groups_call_timer_minutes: () => 'groups_call_timer_minutes',
  groups_call_timer_label: () => 'groups_call_timer_label',
  groups_call_timer_label_placeholder: () => 'groups_call_timer_label_placeholder',
  groups_call_timer_start: () => 'groups_call_timer_start',
  groups_call_timer_stop: () => 'groups_call_timer_stop'
}));

const { default: CallTimerDialog } = await import(
  '$lib/components/groups/call/CallTimerDialog.svelte'
);

const setup = (running = false) => {
  const props = { running, onStart: vi.fn(), onStop: vi.fn(), onClose: vi.fn() };
  return { props, ...render(CallTimerDialog, { props }) };
};

describe('CallTimerDialog', () => {
  it('starts the chosen preset with the phase name, in seconds', async () => {
    const { props, getByTestId, queryByTestId } = setup();
    expect(queryByTestId('call-timer-stop')).toBeNull();
    await fireEvent.click(getByTestId('call-timer-preset-10'));
    await fireEvent.input(getByTestId('call-timer-label'), { target: { value: 'Pause' } });
    await fireEvent.submit(getByTestId('call-timer-start').closest('form'));
    expect(props.onStart).toHaveBeenCalledWith(600, 'Pause');
    expect(props.onClose).toHaveBeenCalled();
  });

  it('does not start without a valid duration', async () => {
    const { props, getByTestId } = setup();
    await fireEvent.input(getByTestId('call-timer-minutes'), { target: { value: '0' } });
    expect(getByTestId('call-timer-start').disabled).toBe(true);
    await fireEvent.submit(getByTestId('call-timer-start').closest('form'));
    expect(props.onStart).not.toHaveBeenCalled();
  });

  it('offers stop while a timer runs', async () => {
    const { props, getByTestId } = setup(true);
    await fireEvent.click(getByTestId('call-timer-stop'));
    expect(props.onStop).toHaveBeenCalled();
  });
});
