import { describe, expect, it } from 'vitest';
import { spreadsheetFilename, tableToCsv, tableToXlsx, utf8 } from './tableExport';

describe('table export', () => {
  it('writes CSV with a byte order mark, CRLF lines and quoted cells', () => {
    const csv = tableToCsv({ header: ['Item', 'Note'], rows: [['Cake, lemon', 'say "hi"'], ['Tea', 'two\nlines']] });
    expect(csv).toBe('﻿Item,Note\r\n"Cake, lemon","say ""hi"""\r\nTea,"two\nlines"\r\n');
  });

  it('keeps CSV cells that start like a formula from running, but not numbers', () => {
    const csv = tableToCsv({ header: ['A'], rows: [['=1+1'], ['@SUM(A1)'], ['+44 20'], ['- item'], ['-5'], ['+3'], ['2.50']] });
    expect(csv.slice(1).split('\r\n')).toEqual(['A', "'=1+1", "'@SUM(A1)", "'+44 20", "'- item", '-5', "'+3", '2.50', '']);
  });

  it('names files safely', () => {
    expect(spreadsheetFilename('Costs: Q4/2026', 'xlsx')).toBe('Costs_ Q4_2026.xlsx');
    expect(spreadsheetFilename(' . ', 'csv')).toBe('table.csv');
  });

  it('writes a zip archive Excel recognizes', () => {
    const file = tableToXlsx({ header: ['A'], rows: [['1']] });
    expect([...file.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(String.fromCharCode(...file)).toContain('xl/worksheets/sheet1.xml');
  });

  it('encodes UTF-8 like TextEncoder', () => {
    expect([...utf8('aé€😀')]).toEqual([0x61, 0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80]);
    expect([...utf8('\uD800x')]).toEqual([0xef, 0xbf, 0xbd, 0x78]);
  });
});
