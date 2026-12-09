import { useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import Drawer from '@mui/material/Drawer';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';
import { COMMENT_LIMITS, commentProblem, mentionOf, type FieldDef, type Mentionable } from '@opencms/shared';
import { ErrorText, Muted } from '../../components/ui';
import type { CommentList, CommentThread, EntryComment } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { useApi } from '../../utils/useApi';
import { formatWhen } from '../../utils/scheduleTime';

// A text box for a comment, with "Mention…" to put a project member's @name in it.
function CommentBox({ label, initial = '', submitLabel, people, fields, onSubmit, onCancel }: {
  label: string;
  initial?: string;
  submitLabel: string;
  people: Mentionable[];
  fields?: FieldDef[];
  onSubmit: (text: string, field: string | null) => Promise<void>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(initial);
  const [field, setField] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const mention = (p: Mentionable) => {
    setMenu(null);
    const at = input.current?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const insert = `${before && !/\s$/.test(before) ? ' ' : ''}${mentionOf(p)} `;
    setText(before + insert + text.slice(at));
    input.current?.focus();
  };

  const submit = async () => {
    const problem = commentProblem(text);
    if (problem) { setError(problem); return; }
    setBusy(true);
    try {
      await onSubmit(text, field || null);
      setText('');
      setField('');
      setError('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={1}>
      <TextField
        label={label} multiline minRows={2} value={text} inputRef={input}
        onChange={e => setText(e.target.value)}
        slotProps={{ htmlInput: { maxLength: COMMENT_LIMITS.maxLength } }}
      />
      {fields && (
        <TextField select size="small" label="About" value={field} onChange={e => setField(e.target.value)}>
          <MenuItem value="">The whole entry</MenuItem>
          {fields.map(f => <MenuItem key={f.uid} value={f.uid}>{f.displayName}</MenuItem>)}
        </TextField>
      )}
      <ErrorText>{error}</ErrorText>
      <Stack direction="row" spacing={1}>
        <Button variant="contained" size="small" disabled={busy} onClick={() => void submit()}>{submitLabel}</Button>
        <Button size="small" aria-haspopup="menu" onClick={e => setMenu(e.currentTarget)}>Mention…</Button>
        {onCancel && <Button size="small" onClick={onCancel}>Cancel</Button>}
      </Stack>
      <Menu anchorEl={menu} open={menu !== null} onClose={() => setMenu(null)}>
        {people.map(p => <MenuItem key={p.id} onClick={() => mention(p)}>{p.name}</MenuItem>)}
      </Menu>
    </Stack>
  );
}

function CommentView({ comment, people, onSave, onDelete }: {
  comment: EntryComment;
  people: Mentionable[];
  onSave: (text: string) => Promise<void>;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  if (comment.deleted) return <Muted>Comment deleted</Muted>;
  return (
    <Box>
      <Typography variant="subtitle2" component="p">
        {comment.author.name ?? 'Someone'}{' '}
        <Typography component="span" variant="caption" color="text.secondary">
          {formatWhen(comment.createdAt)}{comment.editedAt ? ' (edited)' : ''}
        </Typography>
      </Typography>
      {editing ? (
        <CommentBox
          label="Edit comment" initial={comment.body} submitLabel="Save" people={people}
          onSubmit={async text => { await onSave(text); setEditing(false); }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{comment.body}</Typography>
          {comment.mine && (
            <Stack direction="row" spacing={1}>
              <Button size="small" onClick={() => setEditing(true)}>Edit</Button>
              <Button size="small" color="error" onClick={onDelete}>Delete</Button>
            </Stack>
          )}
        </>
      )}
    </Box>
  );
}

function ThreadView({ thread, people, path, onChange }: {
  thread: CommentThread;
  people: Mentionable[];
  path: string;
  onChange: () => void;
}) {
  const [replying, setReplying] = useState(false);
  const [error, setError] = useState('');
  const act = (run: () => Promise<unknown>) => run().then(onChange, e => setError(errorMessage(e)));
  const first = thread.comments[0]!;
  return (
    <Paper variant="outlined" component="article" aria-label={`Thread: ${first.deleted ? 'deleted comment' : first.body.slice(0, 60)}`} sx={{ p: 1.5 }}>
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          {thread.fieldName && <Chip size="small" label={thread.fieldName} />}
          {thread.resolved && <Chip size="small" color="success" label={`Resolved${thread.resolvedBy?.name ? ` by ${thread.resolvedBy.name}` : ''}`} />}
        </Stack>
        {thread.comments.map((c, i) => (
          <Box key={c.id} sx={i > 0 ? { pl: 2, borderLeft: 2, borderColor: 'divider' } : undefined}>
            <CommentView
              comment={c} people={people}
              onSave={async text => { await api(`${path}/${c.id}`, 'PATCH', { body: text }); onChange(); }}
              onDelete={() => { if (window.confirm('Delete this comment?')) void act(() => api(`${path}/${c.id}`, 'DELETE')); }}
            />
          </Box>
        ))}
        <ErrorText>{error}</ErrorText>
        {replying ? (
          <CommentBox
            label="Reply" submitLabel="Reply" people={people}
            onSubmit={async text => { await api(path, 'POST', { body: text, replyTo: thread.id }); setReplying(false); onChange(); }}
            onCancel={() => setReplying(false)}
          />
        ) : (
          <Stack direction="row" spacing={1}>
            <Button size="small" onClick={() => setReplying(true)}>Reply</Button>
            <Button size="small" onClick={() => void act(() => api(`${path}/${thread.id}/${thread.resolved ? 'reopen' : 'resolve'}`, 'POST'))}>
              {thread.resolved ? 'Reopen' : 'Resolve'}
            </Button>
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

// The editor's Comments button (with the number of open threads) and its drawer.
export function EntryComments({ projectId, entryId, fields, initiallyOpen }: {
  projectId: string;
  entryId: string;
  fields: FieldDef[];
  initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [showResolved, setShowResolved] = useState(false);
  const path = `/projects/${projectId}/entries/${entryId}/comments`;
  const list = useApi<CommentList>(path);
  const people = useApi<Mentionable[]>(open ? `${path}/people` : null);
  const threads = (list.data?.threads ?? []).filter(t => showResolved || !t.resolved);
  const resolvedCount = (list.data?.total ?? 0) - (list.data?.open ?? 0);

  return (
    <>
      <Button variant="outlined" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Comments{list.data?.open ? ` (${list.data.open})` : ''}
      </Button>
      <Drawer
        anchor="right" open={open} onClose={() => setOpen(false)}
        slotProps={{ paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'comments-title', sx: { width: { xs: '100%', sm: 440 } } } }}
      >
        <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}>
          <Typography id="comments-title" variant="h6" component="h2">Comments</Typography>
          <IconButton aria-label="Close comments" title="Close" onClick={() => setOpen(false)}><CloseIcon /></IconButton>
        </Stack>
        <Stack spacing={2} sx={{ p: 2, overflowY: 'auto' }}>
          <CommentBox
            label="New comment" submitLabel="Comment" people={people.data ?? []} fields={fields}
            onSubmit={async (text, field) => { await api(path, 'POST', { body: text, ...(field && { field }) }); list.reload(); }}
          />
          <Divider />
          <ErrorText>{list.error}</ErrorText>
          {resolvedCount > 0 && (
            <FormControlLabel
              control={<Switch checked={showResolved} onChange={e => setShowResolved(e.target.checked)} />}
              label={`Show resolved (${resolvedCount})`}
            />
          )}
          {list.data && !threads.length && <Muted>{list.data.total ? 'Every thread is resolved.' : 'No comments yet.'}</Muted>}
          {threads.map(t => <ThreadView key={t.id} thread={t} people={people.data ?? []} path={path} onChange={list.reload} />)}
        </Stack>
      </Drawer>
    </>
  );
}
