// Formatted text shown, not edited: the blocks a document prints (a Markdown field's
// preview). Built as React elements from the document IR, so nothing in it is ever markup,
// and links are only what the IR allows (web pages and email addresses).
import { Fragment, type ReactNode } from 'react';
import type { RichBlockIR, TextRunIR } from '@opencms/shared';
import Box from '@mui/material/Box';

function run(r: TextRunIR, key: number): ReactNode {
  let out: ReactNode = r.text === '\n' ? <br /> : r.text.split('\n').map((line, i) => <Fragment key={i}>{i > 0 && <br />}{line}</Fragment>);
  if (r.code) out = <code>{out}</code>;
  if (r.bold) out = <strong>{out}</strong>;
  if (r.italic) out = <em>{out}</em>;
  if (r.underline) out = <u>{out}</u>;
  if (r.strike) out = <s>{out}</s>;
  if (r.href) out = <a href={r.href} target="_blank" rel="noopener noreferrer">{out}</a>;
  return <Fragment key={key}>{out}</Fragment>;
}

function block(b: RichBlockIR, key: number): ReactNode {
  switch (b.type) {
    case 'paragraph': return <p key={key}>{b.runs.map(run)}</p>;
    case 'heading': {
      const H = `h${b.level}` as const;
      return <H key={key}>{b.runs.map(run)}</H>;
    }
    case 'list': {
      const items = b.items.map((item, i) => <li key={i}>{item.map(block)}</li>);
      return b.ordered ? <ol key={key} start={b.start}>{items}</ol> : <ul key={key}>{items}</ul>;
    }
    case 'quote': return <blockquote key={key}>{b.blocks.map(block)}</blockquote>;
    case 'codeBlock': return <pre key={key} data-language={b.language}><code>{b.code}</code></pre>;
    case 'table':
      return (
        <table key={key}>
          <tbody>
            {b.rows.map((r, ri) => (
              <tr key={ri}>
                {r.cells.map((c, ci) => c.header ? <th key={ci}>{c.blocks.map(block)}</th> : <td key={ci}>{c.blocks.map(block)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'embeddedEntry': return <Box key={key} sx={{ borderLeft: 3, borderColor: 'primary.main', pl: 1.5, py: 0.5, my: 0.5, fontWeight: 500 }}>{b.title || b.entryId}</Box>;
    default: return null;   // pictures: Markdown can't hold them
  }
}

export function RichTextView({ blocks, label }: { blocks: RichBlockIR[]; label: string }) {
  return (
    <Box role="region" aria-label={label} className="rich-view"
      sx={{ border: 1, borderColor: 'divider', borderRadius: 1, px: 1.5, py: 1, typography: 'body2', '& li > p': { m: 0 } }}>
      {blocks.length ? blocks.map(block) : <Box component="span" sx={{ color: 'text.secondary' }}>Nothing to preview yet.</Box>}
    </Box>
  );
}
