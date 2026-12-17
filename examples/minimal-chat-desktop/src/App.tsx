import { type FormEvent, useEffect, useState } from 'react';
import { getBrand } from '@hanzo/desktop-brand-config';
import { BrandMark } from '@hanzo/desktop-logo';
import {
  DEFAULT_LOCAL_ENGINE_URL,
  EngineStatusBadge,
  isTauriAvailable,
  probeEngineHealth,
  resolveInferenceEndpoint,
  safeInvoke,
  saveEndpoints,
  sendChatCompletion,
  UnifiedNodePanel,
  WindowTitlebar,
  type ChatMessage,
  type EngineHealth,
} from '@hanzo/desktop-sdk';

export function App() {
  const brand = getBrand();
  const initialEngineUrl = resolveInferenceEndpoint({
    defaults: { cloudApi: brand.cloudApi, inferenceEndpoint: DEFAULT_LOCAL_ENGINE_URL },
  });
  const [engineUrl, setEngineUrl] = useState(initialEngineUrl);
  const [health, setHealth] = useState<EngineHealth>({
    online: false,
    baseUrl: initialEngineUrl,
    models: [],
  });
  const [model, setModel] = useState('default');
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingMessage, setPendingMessage] = useState<ChatMessage | null>(null);
  const [projects, setProjects] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'chat' | 'node'>('chat');
  const busy = pendingMessage !== null;
  const visibleMessages = pendingMessage ? [...messages, pendingMessage] : messages;

  const refreshEngine = async (targetUrl = engineUrl) => {
    try {
      saveEndpoints({ inferenceEndpoint: targetUrl });
    } catch {
      // Allow probing/editing even if the user has not finished typing a valid URL.
    }
    const next = await probeEngineHealth(targetUrl);
    setHealth(next);
    if (next.models.length > 0 && (model === 'default' || !next.models.includes(model))) {
      setModel(next.models[0]);
    }
  };

  useEffect(() => {
    void refreshEngine(initialEngineUrl);
    void safeInvoke<string[]>('list_recent_projects').then((found) => {
      if (found) setProjects(found);
    });
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || busy) return;
    setError(null);
    const userMessage: ChatMessage = { role: 'user', content: trimmed };
    const nextHistory = [...messages, userMessage];
    setPendingMessage(userMessage);
    setPrompt('');
    try {
      const reply = await sendChatCompletion({
        baseUrl: engineUrl,
        model,
        messages: nextHistory,
      });
      setMessages([...nextHistory, { role: 'assistant', content: reply }]);
    } catch (err) {
      setPrompt((draft) => draft || prompt);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingMessage(null);
    }
  };

  return (
    <div className="starter-shell">
      <WindowTitlebar
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className="starter-btn"
              data-testid="toggle-node-panel"
              onClick={() => setView((v) => (v === 'chat' ? 'node' : 'chat'))}
              style={{ padding: '3px 9px', fontSize: 11 }}
              type="button"
            >
              {view === 'node' ? 'Chat' : 'Node Panel'}
            </button>
            <span style={{ fontSize: 12, opacity: 0.7 }}>
              {isTauriAvailable() ? 'Tauri Host' : 'Web Preview'}
            </span>
          </div>
        }
        icon={<BrandMark brand={brand.brand} size={18} />}
        status={<EngineStatusBadge modelCount={health.models.length} online={health.online} />}
        title={`${brand.name} Desktop Starter`}
      />

      {view === 'node' ? (
        <main className="starter-main" style={{ overflow: 'auto' }}>
          <UnifiedNodePanel onBack={() => setView('chat')} />
        </main>
      ) : (
      <main className="starter-main">
        <div className="starter-toolbar">
          <input
            aria-label="Engine URL"
            className="starter-input"
            onChange={(e) => setEngineUrl(e.target.value)}
            placeholder="http://127.0.0.1:36900"
            value={engineUrl}
          />
          <input
            aria-label="Model ID"
            className="starter-input"
            onChange={(e) => setModel(e.target.value)}
            placeholder="Model ID"
            style={{ maxWidth: 200 }}
            value={model}
          />
          <button
            className="starter-btn"
            onClick={() => void refreshEngine(engineUrl)}
            type="button"
          >
            Check Engine
          </button>
        </div>

        {projects.length > 0 ? (
          <div style={{ fontSize: 12, opacity: 0.75 }}>
            Recent workspaces: {projects.slice(0, 3).join(', ')}
          </div>
        ) : null}

        <section aria-label="Conversation" className="starter-messages">
          {visibleMessages.length === 0 ? (
            <p style={{ margin: 0, opacity: 0.65, fontSize: 14 }}>
              Point at any local OpenAI-compatible inference server (such as hanzo-engine,
              Ollama, or llama.cpp) and send a message to start chatting.
            </p>
          ) : (
            visibleMessages.map((m, idx) => (
              <div className="starter-msg" data-role={m.role} key={idx}>
                {m.content}
              </div>
            ))
          )}
        </section>

        {error ? (
          <div role="alert" style={{ color: '#f87171', fontSize: 13 }}>
            {error}
          </div>
        ) : null}

        <form className="starter-toolbar" onSubmit={(e) => void onSubmit(e)}>
          <input
            aria-label="Prompt"
            className="starter-input"
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask your local model anything..."
            value={prompt}
          />
          <button className="starter-btn" disabled={busy || !prompt.trim()} type="submit">
            {busy ? 'Sending...' : 'Send'}
          </button>
        </form>
      </main>
      )}
    </div>
  );
}
