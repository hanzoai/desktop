// SPDX-License-Identifier: Apache-2.0
import React, { useMemo, useState } from 'react';

import {
  filterPlugins,
  PLUGIN_CATEGORIES,
  PLUGIN_LANGUAGES,
  type NodePlugin,
  type PluginCategory,
  type PluginLanguage,
} from '../../unified-node';
import { NODE_STYLES } from './styles';

export interface PluginBrowserProps {
  plugins: NodePlugin[];
  daemonOnline: boolean;
  busyPluginId: string | null;
  statusMessage: string | null;
  onPluginAction: (
    plugin: NodePlugin,
    next: { installed: boolean; enabled: boolean },
  ) => void;
}

function categoryLabel(category: PluginCategory): string {
  return PLUGIN_CATEGORIES.find((c) => c.id === category)?.label ?? category;
}

export const PluginBrowser: React.FC<PluginBrowserProps> = ({
  plugins,
  daemonOnline,
  busyPluginId,
  statusMessage,
  onPluginAction,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | PluginCategory>('all');
  const [language, setLanguage] = useState<'all' | PluginLanguage>('all');

  const filtered = useMemo(
    () => filterPlugins(plugins, { query, category, language }),
    [plugins, query, category, language],
  );

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: plugins.length };
    for (const p of plugins) {
      map[p.category] = (map[p.category] ?? 0) + 1;
    }
    return map;
  }, [plugins]);

  return (
    <div style={{ ...NODE_STYLES.col, gap: 14 }} data-testid="plugin-browser">
      <div style={NODE_STYLES.rowBetween}>
        <div style={{ ...NODE_STYLES.col, gap: 4 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>
            ZAP &amp; HVM1 Plugin Browser
          </div>
          <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
            Install, enable, or disable native Rust, Go, C++, and WASM plugins
            wired to <span style={NODE_STYLES.mono}>hanzod :3690</span>.
          </div>
        </div>

        <span
          style={{
            ...NODE_STYLES.badge,
            color: daemonOnline ? NODE_STYLES.good : undefined,
          }}
          data-testid="plugin-daemon-source"
        >
          {daemonOnline
            ? `DAEMON SYNCED · ${plugins.filter((p) => p.enabled).length} ENABLED`
            : `OFFLINE FALLBACK CATALOG · ${plugins.length} PLUGINS`}
        </span>
      </div>

      {/* Search & Language Filter Row */}
      <div style={NODE_STYLES.row}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <input
            aria-label="Search plugins"
            data-testid="plugin-search-input"
            placeholder="Search plugins by name, description, protocol, or language (Go, Rust, C++, WASM)…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={NODE_STYLES.input}
          />
        </div>

        <div style={NODE_STYLES.row} data-testid="plugin-language-filters">
          {PLUGIN_LANGUAGES.map((lang) => {
            const active = language === lang;
            return (
              <button
                key={lang}
                type="button"
                data-testid={`plugin-lang-${lang.toLowerCase().replace('++', 'pp')}`}
                style={NODE_STYLES.button(active ? 'default' : 'outline')}
                onClick={() => setLanguage(lang)}
              >
                {lang === 'all' ? 'All Languages' : lang}
              </button>
            );
          })}
        </div>
      </div>

      {/* Category Filter Pills */}
      <div style={NODE_STYLES.row} data-testid="plugin-category-filters">
        {PLUGIN_CATEGORIES.map((cat) => {
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              data-testid={`plugin-category-${cat.id}`}
              style={NODE_STYLES.button(active ? 'default' : 'outline')}
              onClick={() => setCategory(cat.id)}
            >
              <span>{cat.label}</span>
              <span style={{ ...NODE_STYLES.mono, opacity: 0.72 }}>
                ({counts[cat.id] ?? 0})
              </span>
            </button>
          );
        })}
      </div>

      {statusMessage ? (
        <div
          style={{ ...NODE_STYLES.sunken, fontSize: 12, ...NODE_STYLES.muted }}
          data-testid="plugin-status-banner"
        >
          {statusMessage}
        </div>
      ) : null}

      <hr style={NODE_STYLES.divider} />

      {/* Plugin Cards Grid */}
      {filtered.length === 0 ? (
        <div
          style={{
            ...NODE_STYLES.card,
            alignItems: 'center',
            textAlign: 'center',
            padding: 24,
          }}
          data-testid="plugin-empty-state"
        >
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            No matching plugins found
          </div>
          <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
            Try clearing your search or switching category/language filters.
          </div>
          <button
            type="button"
            style={NODE_STYLES.button('outline')}
            onClick={() => {
              setQuery('');
              setCategory('all');
              setLanguage('all');
            }}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: 12,
          }}
          data-testid="plugin-grid"
        >
          {filtered.map((plugin) => {
            const busy = busyPluginId === plugin.id;
            return (
              <div
                key={plugin.id}
                data-testid={`plugin-card-${plugin.id}`}
                style={NODE_STYLES.card}
              >
                <div style={NODE_STYLES.rowBetween}>
                  <div style={{ ...NODE_STYLES.col, gap: 6, flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{plugin.name}</div>
                    <div style={NODE_STYLES.row}>
                      <span style={NODE_STYLES.badge}>{plugin.protocol}</span>
                      <span style={NODE_STYLES.badge}>{plugin.language}</span>
                      <span
                        style={{
                          fontSize: 11,
                          ...NODE_STYLES.mono,
                          ...NODE_STYLES.quiet,
                        }}
                      >
                        v{plugin.version}
                      </span>
                    </div>
                  </div>

                  <span
                    style={{
                      ...NODE_STYLES.badge,
                      color: plugin.enabled ? NODE_STYLES.good : undefined,
                      opacity: plugin.enabled ? 1 : plugin.installed ? 0.78 : 0.56,
                    }}
                    data-testid={`plugin-state-${plugin.id}`}
                  >
                    {plugin.running
                      ? 'RUNNING'
                      : plugin.enabled
                        ? 'ENABLED'
                        : plugin.installed
                          ? 'DISABLED'
                          : 'AVAILABLE'}
                  </span>
                </div>

                <div style={{ fontSize: 12, lineHeight: 1.5, ...NODE_STYLES.muted }}>
                  {plugin.description}
                </div>

                <div
                  style={{
                    ...NODE_STYLES.row,
                    fontSize: 11,
                    ...NODE_STYLES.quiet,
                  }}
                >
                  <span>{categoryLabel(plugin.category)}</span>
                  <span>·</span>
                  <span style={NODE_STYLES.mono}>{plugin.runtimeArtifact}</span>
                </div>

                <div style={NODE_STYLES.row}>
                  {plugin.capabilities.map((cap) => (
                    <span key={cap} style={NODE_STYLES.badgeSecondary}>
                      {cap}
                    </span>
                  ))}
                </div>

                <div style={{ ...NODE_STYLES.rowBetween, marginTop: 'auto', paddingTop: 4 }}>
                  <span
                    style={{
                      fontSize: 11,
                      ...NODE_STYLES.mono,
                      ...NODE_STYLES.quiet,
                    }}
                  >
                    {plugin.syncState === 'synced'
                      ? 'Synced · hanzod'
                      : plugin.syncState === 'local-staged'
                        ? 'Staged locally'
                        : 'Offline catalog'}
                  </span>

                  {!plugin.installed ? (
                    <button
                      type="button"
                      data-testid={`plugin-install-${plugin.id}`}
                      disabled={busy}
                      style={NODE_STYLES.button('default', busy)}
                      onClick={() =>
                        onPluginAction(plugin, {
                          installed: true,
                          enabled: true,
                        })
                      }
                    >
                      {busy ? 'Installing…' : 'Install & Enable'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid={`plugin-toggle-${plugin.id}`}
                      disabled={busy}
                      style={NODE_STYLES.button(
                        plugin.enabled ? 'outline' : 'default',
                        busy,
                      )}
                      onClick={() =>
                        onPluginAction(plugin, {
                          installed: true,
                          enabled: !plugin.enabled,
                        })
                      }
                    >
                      {busy ? 'Updating…' : plugin.enabled ? 'Disable' : 'Enable'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
