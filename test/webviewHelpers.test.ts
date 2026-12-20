import { describe, expect, it } from 'vitest';
import { renderDataTable, renderErrorHtml, renderLoadingHtml } from '../src/views/webviewHelpers';

describe('webviewHelpers', () => {
  it('escapes HTML in headers and cells and renders NULL badges', () => {
    const html = renderDataTable(
      ['id', '<script>'],
      [
        { id: 1, '<script>': '<img onerror=alert(1)>' },
        { id: 2, '<script>': null }
      ],
      'Empty'
    );

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img onerror');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img onerror=alert(1)&gt;');
    expect(html).toContain('<td class="null-val">NULL</td>');
  });

  it('renders sortable headers with active sort indicators', () => {
    const html = renderDataTable(
      ['id', 'created_at'],
      [{ id: 1, created_at: '2026-01-01' }],
      'Empty',
      { column: 'created_at', direction: 'DESC' },
      true
    );

    expect(html).toContain('class="sortable" data-col="id"');
    expect(html).toContain('created_at ▼</th>');
  });

  it('escapes loading and error status pages', () => {
    expect(renderLoadingHtml('Loading <b>db</b>...')).toContain('Loading &lt;b&gt;db&lt;/b&gt;...');
    expect(renderErrorHtml('db.tbl', 'ERR <bad>')).toContain('ERR &lt;bad&gt;');
  });
});
