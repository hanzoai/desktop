import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ZEN7_VARIANTS,
  Zen7VariantSwitcher,
  buildUnifiedZen7ServeToml,
  classifyZen7Variant,
  resolveZen7SubAgentModel,
  sendChatCompletion,
} from '../index';

describe('Zen 7 fluent 4-variant switching & sub-agent Mini routing (@hanzo/desktop-sdk)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies all 4 variants, generates unified single-process TOML, and routes sub-agents to zen7-mini', () => {
    expect(ZEN7_VARIANTS).toHaveLength(4);
    expect(classifyZen7Variant('zenlm/zen7-35b-a3b-GGUF')).toBe('flagship');
    expect(classifyZen7Variant('zenlm/zen7-mini-35b-a3b-GGUF')).toBe('mini');
    expect(classifyZen7Variant('zenlm/zen7-coder-35b-a3b-mlx-4bit')).toBe('coder');
    expect(classifyZen7Variant('zenlm/zen7-cyber-35b-a3b-GGUF')).toBe('cyber');

    const routed = resolveZen7SubAgentModel({
      parentModel: 'local:zenlm/zen7-coder-35b-a3b-GGUF',
      availableModels: ['zenlm/zen7-coder-35b-a3b-GGUF', 'zenlm/zen7-mini-35b-a3b-GGUF'],
    });
    expect(routed.routedToMini).toBe(true);
    expect(routed.model).toBe('local:zenlm/zen7-mini-35b-a3b-GGUF');
    expect(routed.sharedPleNgram).toBe(true);
    expect(routed.unifiedKvCache).toBe(true);

    const toml = buildUnifiedZen7ServeToml({
      port: 36900,
      prefixCacheN: 16,
      models: [
        {
          modelId: '/models/zen7',
          ggufFile: 'Zen7-35B-A3B-Q4_K_M.gguf',
          sharedPlePath: '/models/Zen7-35B-A3B-PLE-Q8_0.gguf',
        },
        {
          modelId: '/models/zen7-mini',
          ggufFile: 'Zen7-Mini-35B-A3B-PQ2_0.gguf',
          sharedPlePath: '/models/Zen7-35B-A3B-PLE-Q8_0.gguf',
        },
      ],
    });
    expect(toml).toContain('command = "serve"');
    expect(toml).toContain('prefix_cache_n = 16');
    expect(toml).toContain('Zen7-Mini-35B-A3B-PQ2_0.gguf;/models/Zen7-35B-A3B-PLE-Q8_0.gguf');
  });

  it('routes sub-agent sendChatCompletion turns to zen7-mini on the same local endpoint', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', mockFetch);

    const reply = await sendChatCompletion({
      baseUrl: 'http://127.0.0.1:36900',
      protocolAdapter: 'openai',
      model: 'zen7-coder',
      agentRole: 'subagent',
      messages: [{ role: 'user', content: 'summarize diff' }],
    });

    expect(reply).toBe('ok');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:36900/v1/chat/completions');
    expect(JSON.parse(String(init.body)).model).toBe('zen7-mini');
    expect((init.headers as Record<string, string>)['X-Hanzo-Agent-Role']).toBe('subagent');
  });

  it('renders CSS Grid 4-variant switcher with warm shared PLE/KV status and Sub-agents -> Mini toggle', () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    render(
      <Zen7VariantSwitcher
        activeModel="zen7"
        warmModels={['zen7', 'zen7-mini', 'zen7-coder', 'zen7-cyber']}
        subAgentMiniRouting={true}
        onSelectVariant={onSelect}
        onToggleSubAgentMini={onToggle}
      />,
    );

    expect(screen.getByTestId('zen7-cache-status').textContent).toContain(
      '4 warm · Shared PLE · Unified KV',
    );
    fireEvent.click(screen.getByTestId('zen7-variant-cyber'));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'zen7-cyber' }));

    fireEvent.click(screen.getByTestId('zen7-subagent-toggle'));
    expect(onToggle).toHaveBeenCalledWith(false);
  });
});
