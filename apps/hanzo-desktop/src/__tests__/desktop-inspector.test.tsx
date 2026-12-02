import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  machines: vi.fn(),
  change: vi.fn(),
  identity: 'org-a',
  signed: true,
}));
vi.mock('@hanzo/iam/react', () => ({
  useIam: () => ({ isAuthenticated: mocks.signed }),
}));
vi.mock('@hanzo/app/lib/session', () => ({
  org: () => mocks.identity,
  subject: () => 'person',
  bearer: () => 'test-token',
  ORG: 'hanzo:org',
}));
vi.mock('@hanzo/app/lib/api', () => ({ api: () => 'https://example.test' }));
vi.mock('@hanzo/build/api/machines', () => ({
  machines: mocks.machines,
  change: mocks.change,
  state: (m: { status: string; seen: string }) =>
    m.status === 'online' && !m.seen ? 'not seen yet' : m.status,
}));
import { DesktopInspector, InspectorToggle } from '../desktop-inspector';

const machine = {
  id: 'tgt-one',
  label: 'Workstation',
  status: 'online',
  seen: '2026-11-13T12:00:00Z',
};
function open() {
  render(
    <>
      <InspectorToggle />
      <DesktopInspector path="/chat" navigate={vi.fn()} />
    </>,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Environment and context' }),
  );
}
beforeEach(() => {
  mocks.identity = 'org-a';
  mocks.signed = true;
  mocks.machines.mockReset().mockResolvedValue([machine]);
  mocks.change.mockReset();
});
afterEach(() => {
  const close = screen.queryByRole('button', { name: 'Close inspector' });
  if (close) fireEvent.click(close);
  cleanup();
  act(() => window.__HANZO_DESKTOP_CONTEXT__?.(null));
});

describe('desktop inspector', () => {
  it('waits for the server before changing remote run status and retains failures', async () => {
    open();
    const toggle = await screen.findByRole('switch', {
      name: 'Accept new remote runs',
    });
    let reject!: (reason: Error) => void;
    mocks.change.mockReturnValue(
      new Promise((_, no) => {
        reject = no;
      }),
    );
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle).toBeDisabled();
    expect(mocks.change).toHaveBeenCalledWith(
      expect.objectContaining({ org: 'org-a' }),
      'tgt-one',
      { status: 'draining' },
    );
    await act(async () =>
      reject(new Error('Only the owner can update this machine.')),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only the owner',
    );
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('does not enable a registered machine that has never sent a heartbeat', async () => {
    mocks.machines.mockResolvedValue([{ ...machine, seen: '' }]);
    open();
    expect(await screen.findByRole('switch')).toBeDisabled();
    expect(screen.getByText('not seen yet')).toBeVisible();
  });

  it('discards an old organization response when the user switches organizations', async () => {
    let oldReply!: (result: unknown[]) => void;
    mocks.machines
      .mockReturnValueOnce(
        new Promise((yes) => {
          oldReply = yes;
        }),
      )
      .mockResolvedValue([]);
    open();
    await waitFor(() => expect(mocks.machines).toHaveBeenCalledTimes(1));
    act(() => {
      mocks.identity = 'org-b';
      window.dispatchEvent(new Event('hanzo:org'));
    });
    await waitFor(() => expect(mocks.machines).toHaveBeenCalledTimes(2));
    await act(async () => oldReply([machine]));
    expect(screen.queryByRole('option', { name: 'Workstation' })).toBeNull();
    expect(screen.getByText(/No linked machines yet/)).toBeVisible();
  });

  it('updates context counts, clears them with the chat, and never guesses capacity', async () => {
    mocks.signed = false;
    open();
    act(() =>
      window.__HANZO_DESKTOP_CONTEXT__?.({
        model: 'test-model',
        key: '',
        messages: [],
        draft: '12345678',
      }),
    );
    expect(screen.getByText('test-model')).toBeVisible();
    expect(
      screen.getByText(/does not report its context capacity/),
    ).toBeVisible();
    expect(screen.queryByRole('progressbar')).toBeNull();
    act(() => window.__HANZO_DESKTOP_CONTEXT__?.(null));
    expect(screen.getByText('Waiting for conversation context…')).toBeVisible();
    expect(mocks.machines).not.toHaveBeenCalled();
  });
});
