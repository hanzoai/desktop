import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Dark mode only (see `color-scheme: dark` in styles.css): the starter has no
// light theme, so these floors are stated against the panel ground the
// bubbles actually sit on, `.starter-messages`.
const css = readFileSync(resolve(import.meta.dirname, '../styles.css'), 'utf8');

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`styles.css has no ${selector} rule`);
  return match[1];
}

function hex(decl: string, property: string): string {
  const match = decl.match(new RegExp(`${property}:\\s*(#[0-9a-f]{6})`, 'i'));
  if (!match) throw new Error(`no hex ${property} in: ${decl}`);
  return match[1].toLowerCase();
}

function luminance(hexColor: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hexColor.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('minimal-chat-desktop dark-mode bubble contrast (#60)', () => {
  const text = hex(block(':root'), 'color');
  const ground = hex(block('.starter-messages'), 'background');
  const userBg = hex(block(".starter-msg[data-role='user']"), 'background');
  const assistant = block(".starter-msg[data-role='assistant']");
  const assistantBg = hex(assistant, 'background');
  const edgeMatch = assistant.match(/solid\s*(#[0-9a-f]{6})/i);
  if (!edgeMatch) throw new Error(`no border colour in: ${assistant}`);
  const assistantEdge = edgeMatch[1].toLowerCase();

  it('keeps both bubble fills and the assistant outline legible on the panel', () => {
    // Before, user sat at ~1.28:1 and the assistant fill at ~1.08:1 against
    // the ground, so in dark mode the bubbles read as bare outlines.
    expect(contrast(userBg, ground)).toBeGreaterThanOrEqual(1.7);
    expect(contrast(assistantBg, ground)).toBeGreaterThanOrEqual(1.25);
    expect(contrast(assistantEdge, ground)).toBeGreaterThanOrEqual(1.7);
  });

  it('keeps message text at WCAG AA on either bubble', () => {
    expect(contrast(text, userBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(text, assistantBg)).toBeGreaterThanOrEqual(4.5);
  });
});
