// @ts-nocheck
/**
 * ScreenShareTile — one screen share on the stage: the video, who shares,
 * pin / full screen / stop. Full screen is the stage's to do (the dock has to
 * stay on screen): the tile only asks for it.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';

function Stub() {}
vi.mock('$lib/components/icons', () => ({ PinIcon: Stub, ExpandIcon: Stub, CollapseIcon: Stub }));
vi.mock('$lib/paraglide/messages', () => ({
  groups_call_pin: () => 'Pin',
  groups_call_unpin: () => 'Unpin',
  groups_call_fullscreen: () => 'Full screen',
  groups_call_exit_fullscreen: () => 'Exit full screen',
  groups_call_screen_share_stop: () => 'Stop sharing'
}));

const { default: ScreenShareTile } = await import(
  '$lib/components/groups/call/ScreenShareTile.svelte'
);
const track = () => ({ attach: vi.fn(), detach: vi.fn() });

beforeEach(() => vi.clearAllMocks());

describe('ScreenShareTile', () => {
  it('attaches the track to its video and detaches on unmount', () => {
    const t = track();
    const { container, unmount } = render(ScreenShareTile, {
      props: { track: t, label: 'Bea shares' }
    });
    expect(t.attach).toHaveBeenCalledWith(container.querySelector('video'));
    unmount();
    expect(t.detach).toHaveBeenCalled();
  });

  it('full screen asks the stage, and the button turns into the way out', async () => {
    const onToggleFullscreen = vi.fn();
    const view = render(ScreenShareTile, {
      props: { track: track(), label: 'Bea shares', onToggleFullscreen }
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    await view.rerender({ fullscreen: true });
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeTruthy();
  });

  it('pin and stop are offered as given; compact keeps only the pin (a strip share can come back big)', async () => {
    const onTogglePin = vi.fn();
    const onStop = vi.fn();
    render(ScreenShareTile, {
      props: {
        track: track(),
        label: 'You share',
        isLocal: true,
        onTogglePin,
        onStop,
        onToggleFullscreen: vi.fn()
      }
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Pin' }));
    expect(onTogglePin).toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
    expect(onStop).toHaveBeenCalled();
    render(ScreenShareTile, {
      props: {
        track: track(),
        label: 'x',
        compact: true,
        onTogglePin,
        onStop,
        isLocal: true,
        onToggleFullscreen: vi.fn()
      }
    });
    expect(screen.getAllByRole('button', { name: 'Pin' }).length).toBe(2);
    expect(screen.getAllByRole('button', { name: 'Full screen' }).length).toBe(1);
    expect(screen.getAllByRole('button', { name: 'Stop sharing' }).length).toBe(1);
  });
});
