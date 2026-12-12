import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetEndpoints } from '@hanzo/desktop-sdk';
import { App } from '../App';

describe('minimal-chat-desktop example App', () => {
  afterEach(() => {
    cleanup();
    resetEndpoints();
    vi.restoreAllMocks();
  });

  it('renders starter titlebar, checks engine health, and completes a chat turn', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/v1/ai/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'qwen3-4b' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/ai/chat/completions')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Local model response ready.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    render(<App />);

    expect(screen.getByText('Hanzo Desktop Starter')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Engine online (1 models)');
    });

    const promptInput = screen.getByLabelText('Prompt');
    fireEvent.change(promptInput, { target: { value: 'Hello starter!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(screen.getByText('Local model response ready.')).toBeTruthy();
    });
  });

  it('persists a switched local engine endpoint across remounts', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/v1/ai/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'local-1234' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    });

    const first = render(<App />);
    const urlInput = screen.getByLabelText('Engine URL') as HTMLInputElement;
    fireEvent.change(urlInput, { target: { value: 'http://127.0.0.1:1234/' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check Engine' }));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Engine online (1 models)');
    });

    first.unmount();

    render(<App />);
    const remountedInput = screen.getByLabelText('Engine URL') as HTMLInputElement;
    expect(remountedInput.value).toBe('http://127.0.0.1:1234');
    vi.unstubAllGlobals();
  });
});
