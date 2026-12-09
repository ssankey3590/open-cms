import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { MARKDOWN_TYPE, MarkdownMedia } from '@opencms/shared';
import { markdownExportFile } from '../src/services/markdownTemplates';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('markdownExportFile', () => {
  it('is the .md file alone when the document shows no pictures', () => {
    const media = new MarkdownMedia('Harbor opens_images');
    const out = markdownExportFile('Harbor opens.md', '# Harbor opens\n', media);
    expect(out).toMatchObject({ extension: 'md', contentType: MARKDOWN_TYPE });
    expect(out.file.toString('utf8')).toBe('# Harbor opens\n');
  });

  it('is a zip of the .md file and its pictures when the document shows any', () => {
    const media = new MarkdownMedia('Harbor opens_images');
    const link = media.add('a1', PNG);
    const out = markdownExportFile('Harbor opens.md', `![pier](${link})\n`, media);
    expect(out).toMatchObject({ extension: 'zip', contentType: 'application/zip' });
    const zip = new PizZip(out.file);
    expect(Object.keys(zip.files).filter(n => !zip.files[n]!.dir).sort()).toEqual(['Harbor opens.md', 'Harbor opens_images/image-1.png']);
  });
});
