import { describe, expect, it } from 'vitest';
import { escapeHtml } from './escapeHtml';

describe('escapeHtml', () => {
  it('escapes tags, quotes and ampersands', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>Tom & Jo</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#x27;y&#x27;&gt;Tom &amp; Jo&lt;/a&gt;',
    );
  });

  it('turns missing values into an empty string', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });

  it('leaves ordinary text alone', () => {
    expect(escapeHtml('Jane Smith, 12 High St')).toBe('Jane Smith, 12 High St');
  });
});
