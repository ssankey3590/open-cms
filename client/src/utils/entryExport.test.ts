import { describe, expect, it } from 'vitest';
import { spreadsheetRequest, type ExportSelection } from './entryExport';

const all = (filters: object): ExportSelection => ({ kind: 'all', contentTypes: [{ uid: 'product', title: 'Product' }], contentType: 'product', filters });

describe('the spreadsheet export request', () => {
  it('sends the list\'s filters as the API takes them, without the stage\'s name', () => {
    const body = spreadsheetRequest(all({ stage: 'stage:legal', stageName: 'Legal review', mine: true, q: 'mug' }), 'product', { columns: ['title'], format: 'xlsx' });
    expect(body).toEqual({ contentType: 'product', stage: 'stage:legal', mine: true, q: 'mug', columns: ['title'], format: 'xlsx' });
  });

  it('sends only the filters that are set', () => {
    expect(spreadsheetRequest(all({}), 'product', { columns: ['title'], format: 'csv' }))
      .toEqual({ contentType: 'product', columns: ['title'], format: 'csv' });
  });

  it('sends the picked entries, and a language other than the default', () => {
    const picked: ExportSelection = { kind: 'picked', contentType: { uid: 'product', title: 'Product' }, entryIds: ['a', 'b'] };
    expect(spreadsheetRequest(picked, 'product', { columns: ['title'], format: 'xlsx', locale: 'fr-fr' }))
      .toEqual({ contentType: 'product', entryIds: ['a', 'b'], columns: ['title'], format: 'xlsx', locale: 'fr-fr' });
  });
});
