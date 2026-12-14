import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BlockSectionsNav } from './BlockSectionsNav';

const sections = [{ start: 0, end: 2, label: 'Getting started' }, { start: 2, end: 4, label: 'Daily use' }];

describe('BlockSectionsNav', () => {
  it('names the section list after its blocks field, as it does previous and next', () => {
    const html = renderToStaticMarkup(
      <BlockSectionsNav label="Body" sections={sections} current={0} problems={[]} pending={false} onGo={() => {}} />,
    );
    // aria-labelledby (the visible "Section" label) would win over aria-label.
    const list = html.match(/<div[^>]*role="combobox"[^>]*>/)?.[0] ?? '';
    expect(list).toContain('aria-label="Section of Body"');
    expect(list).not.toContain('aria-labelledby');
    expect(html).toContain('aria-label="Previous section of Body"');
    expect(html).toContain('aria-label="Next section of Body"');
  });
});
