// The rich text editor (TipTap). Loaded on demand (React.lazy in FormRenderer), so the
// editor isn't in the main bundle. It produces ProseMirror JSON; the server rebuilds
// whatever it gets from an allowlist (sanitizeRichText), so the extensions here only
// decide what the toolbar offers.
//
// `value` is read once, when the editor mounts. Re-renders can bring back an older value
// while the user keeps typing, so they must not reset the content: to replace the value
// from outside (restoring a version), remount the form (a new `key`).
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { EditorContent, Node, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState, type Editor, type ReactNodeViewProps } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { SAFE_HREF, isRichTextDoc, pastedMarkdown } from '@opencms/shared';
import { AssetLibrary } from '../assets/AssetLibrary';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import Typography from '@mui/material/Typography';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import CodeIcon from '@mui/icons-material/Code';
import FormatBoldIcon from '@mui/icons-material/FormatBold';
import FormatItalicIcon from '@mui/icons-material/FormatItalic';
import FormatListBulletedIcon from '@mui/icons-material/FormatListBulleted';
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered';
import FormatQuoteIcon from '@mui/icons-material/FormatQuote';
import FormatUnderlinedIcon from '@mui/icons-material/FormatUnderlined';
import ImageIcon from '@mui/icons-material/Image';
import LinkIcon from '@mui/icons-material/Link';
import RedoIcon from '@mui/icons-material/Redo';
import TableChartOutlinedIcon from '@mui/icons-material/TableChartOutlined';
import UndoIcon from '@mui/icons-material/Undo';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import { visuallyHidden } from '../../theme';
import type { EntryList } from '../../types/api';
import { api } from '../../utils/api';
import { Dialog } from '../ui';
import { useAssets, type AssetSource } from './assetContext';
import { DRAWIO_FILE_ACCEPT, renderDiagram, useDiagrams, type DiagramSource, type RenderedDiagram } from './diagramContext';
import { DiagramExportButton, DiagramPicture, DrawioEditor, DrawioIcon } from './drawio';
import { CaptionField } from './CaptionField';

// A picture's caption, kept in HTML (copy and paste between editors) as data-caption.
const captionAttribute = {
  default: '',
  parseHTML: (el: HTMLElement) => el.getAttribute('data-caption') ?? '',
  renderHTML: (a: Record<string, unknown>) => (a.caption ? { 'data-caption': a.caption } : {}),
};

// Events in a node view's own controls (buttons, the caption box) are theirs; ProseMirror
// handles the rest (selecting and dragging the node).
const ownControls = ({ event }: { event: Event }) => event.target instanceof Element && !!event.target.closest('[data-picture-controls]');

// An image is one of the project's assets, stored by id (with alt text and a caption); the
// editor shows it through the assets API. Pasted <img>s without an asset id aren't taken in.
const AssetImage = Node.create<{ src: (assetId: string) => string | null }>({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addOptions() {
    return { src: () => null };
  },
  addAttributes() {
    return {
      assetId: { default: null, parseHTML: el => el.getAttribute('data-asset-id'), renderHTML: a => ({ 'data-asset-id': a.assetId }) },
      alt: { default: '', parseHTML: el => el.getAttribute('alt') ?? '', renderHTML: a => ({ alt: a.alt }) },
      caption: captionAttribute,
    };
  },
  parseHTML() {
    return [{ tag: 'img[data-asset-id]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const src = this.options.src(String(node.attrs.assetId));
    return ['img', { ...HTMLAttributes, ...(src && { src }), class: 'rich-image' }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView, { stopEvent: ownControls });
  },
});

// What node views need from their editor. They render inside EditorContent (as portals),
// so they see this, and the form's diagram source, as React context.
const EditorInfo = createContext<{ label: string; editable: boolean }>({ label: '', editable: false });

// An image in the text: the picture, and its caption under it.
function ImageView({ node, updateAttributes, selected, extension }: ReactNodeViewProps) {
  const { label, editable } = useContext(EditorInfo);
  const src = (extension.options as { src: (assetId: string) => string | null }).src(String(node.attrs.assetId));
  const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
  return (
    <NodeViewWrapper>
      <Stack spacing={0.5} sx={{ my: 1, p: 0.5, borderRadius: 1, outline: selected ? '2px solid' : 'none', outlineColor: 'primary.main' }}>
        {src && <img src={src} alt={alt} className="rich-image" />}
        <Box data-picture-controls>
          <CaptionField name={`${label} image${alt ? ` “${alt}”` : ''}: caption`} value={typeof node.attrs.caption === 'string' ? node.attrs.caption : ''}
            disabled={!editable} onChange={caption => updateAttributes({ caption })} />
        </Box>
      </Stack>
    </NodeViewWrapper>
  );
}

// A draw.io diagram: its attributes are a diagram field's value ({ xml, caption, id, width, height }),
// which the server renders and checks on save like a diagram field's. In HTML (copy and
// paste between editors) it's a <div data-xml>.
const Diagram = Node.create({
  name: 'diagram',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    const number = (name: string) => ({
      default: null,
      parseHTML: (el: HTMLElement) => Number(el.getAttribute(`data-${name}`)) || null,
      renderHTML: (a: Record<string, unknown>) => (a[name] ? { [`data-${name}`]: a[name] } : {}),
    });
    return {
      xml: { default: '', parseHTML: el => el.getAttribute('data-xml') ?? '', renderHTML: a => ({ 'data-xml': a.xml }) },
      id: { default: null, parseHTML: el => el.getAttribute('data-diagram-id'), renderHTML: a => (a.id ? { 'data-diagram-id': a.id } : {}) },
      width: number('width'),
      height: number('height'),
      caption: captionAttribute,
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-xml]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', HTMLAttributes];
  },
  addNodeView() {
    return ReactNodeViewRenderer(DiagramView, { stopEvent: ownControls });
  },
});

// A diagram in the text: its picture and caption, and buttons to edit it in draw.io, replace
// it with a .drawio file, export it, or remove it (read-only editors offer the export only).
function DiagramView({ node, updateAttributes, deleteNode, selected }: ReactNodeViewProps) {
  const { label, editable } = useContext(EditorInfo);
  const source = useDiagrams();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const xml = typeof node.attrs.xml === 'string' ? node.attrs.xml : '';
  const id = typeof node.attrs.id === 'string' ? node.attrs.id : '';
  const name = `${label} diagram`;

  async function apply(next: string): Promise<string | null> {
    if (!source) return 'Diagrams are drawn when editing an entry.';
    setBusy(true);
    const r = await renderDiagram(source, next);
    setBusy(false);
    if ('error' in r) return r.error;
    updateAttributes(r.value);
    return null;
  }

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    const problem = await apply(await file.text());
    if (problem) setError(`${file.name}: ${problem}`);
  }

  const canEdit = editable && !!source;
  return (
    <NodeViewWrapper>
      <Stack spacing={1} sx={{
        my: 1, p: 0.5, borderRadius: 1, outline: selected ? '2px solid' : 'none', outlineColor: 'primary.main',
      }}>
        <DiagramPicture image={id ? source?.known[id] : undefined} alt={`${label} (diagram)`} />
        <Box data-picture-controls>
          <CaptionField name={`${name}: caption`} value={typeof node.attrs.caption === 'string' ? node.attrs.caption : ''}
            disabled={!editable} onChange={caption => updateAttributes({ caption })} />
        </Box>
        <Stack direction="row" spacing={1} useFlexGap data-picture-controls sx={{ flexWrap: 'wrap' }}>
          {canEdit && <Button size="small" variant="outlined" disabled={busy} onClick={() => { setError(''); setEditing(true); }}>Edit diagram</Button>}
          {canEdit && (
            <Button size="small" variant="outlined" component="label" disabled={busy}>
              Replace with .drawio file
              <Box component="input" type="file" accept={DRAWIO_FILE_ACCEPT} sx={visuallyHidden} aria-label={`${name}: replacement draw.io file`} onChange={e => void importFile(e)} />
            </Button>
          )}
          {xml && <DiagramExportButton size="small" name={name} xml={xml} />}
          {editable && <Button size="small" variant="outlined" color="error" disabled={busy} onClick={deleteNode}>Remove diagram</Button>}
        </Stack>
        {busy && <Typography variant="body2" color="text.secondary" role="status">Drawing the diagram…</Typography>}
        {error && <Typography role="alert" variant="body2" color="error">{error}</Typography>}
      </Stack>
      {editing && <DrawioEditor title={name} xml={xml} onSave={apply} onClose={() => setEditing(false)} />}
    </NodeViewWrapper>
  );
}

// Lightweight inline table nodes matching sanitizeRichText's table/tableRow/tableHeader/tableCell allowlist.
const RichTable = Node.create({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: () => ['table', { class: 'rich-table' }, ['tbody', 0]],
});

const RichTableRow = Node.create({
  name: 'tableRow',
  content: '(tableHeader | tableCell)+',
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: () => ['tr', 0],
});

const RichTableHeader = Node.create({
  name: 'tableHeader',
  content: 'block+',
  isolating: true,
  parseHTML: () => [{ tag: 'th' }],
  renderHTML: () => ['th', 0],
});

const RichTableCell = Node.create({
  name: 'tableCell',
  content: 'block+',
  isolating: true,
  parseHTML: () => [{ tag: 'td' }],
  renderHTML: () => ['td', 0],
});

// Embedded entry atom node: references another entry in the project by entryId.
const EmbeddedEntryNode = Node.create({
  name: 'embeddedEntry',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      entryId: { default: null, parseHTML: el => el.getAttribute('data-entry-id'), renderHTML: a => ({ 'data-entry-id': a.entryId }) },
      contentTypeUid: { default: null, parseHTML: el => el.getAttribute('data-content-type'), renderHTML: a => (a.contentTypeUid ? { 'data-content-type': a.contentTypeUid } : {}) },
      title: { default: '', parseHTML: el => el.getAttribute('data-title') ?? '', renderHTML: a => (a.title ? { 'data-title': a.title } : {}) },
    };
  },
  parseHTML: () => [{ tag: 'div[data-entry-id]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, class: 'embedded-entry' }],
  addNodeView: () => ReactNodeViewRenderer(EmbeddedEntryView, { stopEvent: ownControls }),
});

function EmbeddedEntryView({ node, deleteNode, selected }: ReactNodeViewProps) {
  const { editable } = useContext(EditorInfo);
  const title = typeof node.attrs.title === 'string' && node.attrs.title ? node.attrs.title : String(node.attrs.entryId ?? 'Entry');
  const ct = typeof node.attrs.contentTypeUid === 'string' ? node.attrs.contentTypeUid : '';
  return (
    <NodeViewWrapper>
      <Stack
        direction="row"
        spacing={1}
        sx={{
          my: 1, px: 1.5, py: 0.75, borderRadius: 1, border: 1, borderColor: selected ? 'primary.main' : 'divider',
          bgcolor: 'action.hover', alignItems: 'center', justifyContent: 'space-between',
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
          <ArticleOutlinedIcon fontSize="small" color="primary" />
          <Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>{title}</Typography>
          {ct && <Chip size="small" label={ct} />}
        </Stack>
        {editable && (
          <Box data-picture-controls>
            <Button size="small" color="error" onClick={deleteNode}>Remove</Button>
          </Box>
        )}
      </Stack>
    </NodeViewWrapper>
  );
}

interface Props {
  value: unknown;
  onChange: (v: unknown) => void;
  label: string;
  disabled?: boolean;
  invalid?: boolean;
}

export default function RichTextEditor({ value, onChange, label, disabled, invalid }: Props) {
  const assets = useAssets();
  const diagrams = useDiagrams();
  // TipTap keeps the callbacks it was created with; read the current onChange through a ref.
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  const editorRef = useRef<Editor | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: {},
        horizontalRule: false,
        heading: { levels: [2, 3, 4] },
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https', isAllowedUri: (url, ctx) => ctx.defaultValidate(url) && SAFE_HREF.test(url) },
      }),
      RichTable,
      RichTableRow,
      RichTableHeader,
      RichTableCell,
      EmbeddedEntryNode,
      AssetImage.configure({ src: id => (assets ? `/api/projects/${assets.projectId}/assets/${id}/file?w=1200&format=webp` : null) }),
      Diagram,
    ],
    content: isRichTextDoc(value) ? value : '',
    editable: !disabled,
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, class: 'rich-editor' },
      // Markdown pasted as plain text (from a text editor, a chat, a README) becomes its
      // formatting; formatted text copied from a page or a document is read as usual.
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        const doc = data && pastedMarkdown(data.getData('text/plain'), data.getData('text/html'));
        if (!doc || !editorRef.current) return false;
        editorRef.current.commands.insertContent(doc.content);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => onChangeRef.current(e.isEmpty ? null : e.getJSON()),
  });

  useEffect(() => { editorRef.current = editor; }, [editor]);

  // Without emitting an update: TipTap's setEditable does by default, which would report a
  // change nobody made, on every mount (and reach the entry editor before its saver exists).
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  const info = useMemo(() => ({ label, editable: !disabled }), [label, disabled]);

  return (
    <Box sx={{
      border: 1, borderColor: invalid ? 'error.main' : 'divider', borderRadius: 1, bgcolor: 'background.paper',
      '&:focus-within': { borderColor: 'primary.main', outline: '1px solid', outlineColor: 'primary.main' },
      '& .rich-editor': { px: 1.5, py: 1, typography: 'body2' },
    }}>
      {!disabled && editor && <Toolbar editor={editor} label={label} assets={assets} diagrams={diagrams} />}
      <EditorInfo value={info}>
        <EditorContent editor={editor} />
      </EditorInfo>
    </Box>
  );
}

// assets: where images come from, diagrams: where diagrams are drawn (no Image or Diagram
// button without them, e.g. in the builder's preview).
function Toolbar({ editor, label, assets, diagrams }: { editor: Editor; label: string; assets: AssetSource | null; diagrams: DiagramSource | null }) {
  const [pickingImage, setPickingImage] = useState(false);
  const [pickingEntry, setPickingEntry] = useState(false);
  const [entryQuery, setEntryQuery] = useState('');
  const [entryOptions, setEntryOptions] = useState<{ id: string; title: string; contentTypeUid: string }[]>([]);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'),
      h2: e.isActive('heading', { level: 2 }), h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), quote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'), codeLanguage: (e.getAttributes('codeBlock').language as string | undefined) ?? '',
      link: e.isActive('link'), canUndo: e.can().undo(), canRedo: e.can().redo(),
    }),
  });

  useEffect(() => {
    if (!pickingEntry || !assets) return;
    let active = true;
    const qs = entryQuery.trim() ? `?q=${encodeURIComponent(entryQuery.trim())}&limit=20` : '?limit=20';
    api<EntryList>(`/projects/${assets.projectId}/entries${qs}`)
      .then(res => {
        if (active) setEntryOptions(res.items.map(i => ({ id: i.id, title: i.title, contentTypeUid: i.contentType.uid })));
      })
      .catch(() => { if (active) setEntryOptions([]); });
    return () => { active = false; };
  }, [pickingEntry, entryQuery, assets]);

  function insertTable() {
    editor.chain().focus().insertContent({
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Column 1' }] }] },
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Column 2' }] }] },
          ],
        },
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', content: [{ type: 'paragraph' }] },
            { type: 'tableCell', content: [{ type: 'paragraph' }] },
          ],
        },
      ],
    }).run();
  }

  // The link address is edited in a row under the toolbar; the editor keeps its selection meanwhile.
  const [linking, setLinking] = useState<string | null>(null);
  const [linkError, setLinkError] = useState('');
  const openLink = () => { setLinkError(''); setLinking((editor.getAttributes('link').href as string | undefined) ?? 'https://'); };
  const closeLink = () => { setLinking(null); editor.chain().focus().run(); };
  function applyLink() {
    const url = (linking ?? '').trim();
    if (!SAFE_HREF.test(url)) { setLinkError('Start the address with https://, http:// or mailto:'); return; }
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    setLinking(null);
  }
  function removeLink() {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    setLinking(null);
  }

  const button: ToolbarButton = (name, content, active, run, disabled = false) => (
    <ToggleButton
      value={name}
      size="small"
      aria-label={name}
      title={name}
      selected={active}
      disabled={disabled}
      onMouseDown={e => e.preventDefault()}   // keep the selection in the editor
      onClick={e => run(e.currentTarget)}
      sx={{ minWidth: 32, py: 0.25, border: 0, typography: 'body2', fontWeight: 500, textTransform: 'none' }}
    >
      {content}
    </ToggleButton>
  );
  const chain = () => editor.chain().focus();

  return (
    <>
    <Stack direction="row" spacing={0.5} useFlexGap role="toolbar" aria-label={`${label} formatting`}
      sx={{ flexWrap: 'wrap', borderBottom: 1, borderColor: 'divider', px: 1, py: 0.5 }}>
      {button('Bold', <FormatBoldIcon fontSize="small" />, state.bold, () => chain().toggleBold().run())}
      {button('Italic', <FormatItalicIcon fontSize="small" />, state.italic, () => chain().toggleItalic().run())}
      {button('Underline', <FormatUnderlinedIcon fontSize="small" />, state.underline, () => chain().toggleUnderline().run())}
      {button('Heading 2', 'H2', state.h2, () => chain().toggleHeading({ level: 2 }).run())}
      {button('Heading 3', 'H3', state.h3, () => chain().toggleHeading({ level: 3 }).run())}
      {button('Bulleted list', <FormatListBulletedIcon fontSize="small" />, state.bullet, () => chain().toggleBulletList().run())}
      {button('Numbered list', <FormatListNumberedIcon fontSize="small" />, state.ordered, () => chain().toggleOrderedList().run())}
      {button('Quote', <FormatQuoteIcon fontSize="small" />, state.quote, () => chain().toggleBlockquote().run())}
      {button('Code block', <CodeIcon fontSize="small" />, state.codeBlock, () => chain().toggleCodeBlock().run())}
      {button('Table', <TableChartOutlinedIcon fontSize="small" />, false, insertTable)}
      {button('Link', <LinkIcon fontSize="small" />, state.link, openLink)}
      {assets && button('Image', <ImageIcon fontSize="small" />, false, () => setPickingImage(true))}
      {assets && button('Embed entry', <ArticleOutlinedIcon fontSize="small" />, false, () => { setEntryQuery(''); setPickingEntry(true); })}
      {diagrams && <NewDiagram editor={editor} label={label} source={diagrams} button={button} />}
      {button('Undo', <UndoIcon fontSize="small" />, false, () => chain().undo().run(), !state.canUndo)}
      {button('Redo', <RedoIcon fontSize="small" />, false, () => chain().redo().run(), !state.canRedo)}
    </Stack>
    {state.codeBlock && (
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', borderBottom: 1, borderColor: 'divider', bgcolor: 'action.hover', px: 1, py: 0.5 }}>
        <Typography variant="caption" color="text.secondary">Code language:</Typography>
        <TextField
          size="small"
          placeholder="e.g. typescript, json, bash"
          value={state.codeLanguage}
          onChange={e => editor.chain().updateAttributes('codeBlock', { language: e.target.value.trim() || null }).run()}
          slotProps={{ htmlInput: { 'aria-label': 'Code block language' } }}
          sx={{ width: 220, bgcolor: 'background.paper' }}
        />
      </Stack>
    )}
    {linking !== null && (
      <Stack direction="row" spacing={1} useFlexGap
        sx={{ flexWrap: 'wrap', alignItems: 'center', borderBottom: 1, borderColor: 'divider', bgcolor: 'action.hover', px: 1, py: 0.75 }}>
        <TextField
          value={linking}
          autoFocus
          sx={{ minWidth: 256, flex: 1, bgcolor: 'background.paper' }}
          slotProps={{ htmlInput: { 'aria-label': 'Link address' } }}
          onChange={e => setLinking(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); applyLink(); }
            if (e.key === 'Escape') closeLink();
          }}
        />
        <Button variant="contained" size="small" onClick={applyLink}>Apply</Button>
        {state.link && <Button size="small" color="error" onClick={removeLink}>Remove link</Button>}
        <Button size="small" onClick={closeLink}>Cancel</Button>
        {linkError && <Typography role="alert" variant="caption" color="error">{linkError}</Typography>}
      </Stack>
    )}
    {assets && (
      <Dialog open={pickingImage} title="Insert an image" onClose={() => setPickingImage(false)}
        actions={<Button variant="outlined" onClick={() => setPickingImage(false)}>Cancel</Button>}>
        {pickingImage && (
          <AssetLibrary projectId={assets.projectId} kind="image" canUpload={assets.canUpload} pickUploaded
            onPick={a => {
              assets.remember(a);
              setPickingImage(false);
              editor.chain().focus().insertContent({ type: 'image', attrs: { assetId: a.id, alt: a.alt || a.title } }).run();
            }} />
        )}
      </Dialog>
    )}
    {assets && (
      <Dialog open={pickingEntry} title="Embed an entry" onClose={() => setPickingEntry(false)}
        actions={<Button variant="outlined" onClick={() => setPickingEntry(false)}>Cancel</Button>}>
        <Stack spacing={1.5} sx={{ pt: 0.5 }}>
          <TextField
            size="small"
            label="Search entries"
            value={entryQuery}
            onChange={e => setEntryQuery(e.target.value)}
            fullWidth
          />
          <List dense sx={{ maxHeight: 300, overflowY: 'auto' }}>
            {entryOptions.map(item => (
              <ListItemButton
                key={item.id}
                onClick={() => {
                  setPickingEntry(false);
                  editor.chain().focus().insertContent({
                    type: 'embeddedEntry',
                    attrs: { entryId: item.id, contentTypeUid: item.contentTypeUid, title: item.title },
                  }).run();
                }}
              >
                <ListItemText primary={item.title} secondary={item.contentTypeUid} />
              </ListItemButton>
            ))}
            {entryOptions.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>No matching entries found.</Typography>
            )}
          </List>
        </Stack>
      </Dialog>
    )}
    </>
  );
}

// A toolbar button; `run` gets the button (to anchor a menu to).
type ToolbarButton = (name: string, content: ReactNode, active: boolean, run: (button: HTMLElement) => void, disabled?: boolean) => ReactNode;

// The toolbar's draw.io button: draw a new diagram in the draw.io editor, or import a
// .drawio file. The diagram goes where the cursor is (after a selected diagram, not over it).
function NewDiagram({ editor, label, source, button }: { editor: Editor; label: string; source: DiagramSource; button: ToolbarButton }) {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The diagram this drawing session has put in the text: later saves change it.
  const placed = useRef<PMNode | null>(null);
  const name = `${label} diagram`;

  function place(value: RenderedDiagram) {
    const { state, view } = editor;
    const before = placed.current;
    let at = -1;
    if (before) {
      state.doc.descendants((n, pos) => {
        if (at < 0 && (n === before || (n.type.name === 'diagram' && n.attrs.id === before.attrs.id && n.attrs.xml === before.attrs.xml))) at = pos;
        return at < 0;
      });
    }
    if (at >= 0) {
      view.dispatch(state.tr.setNodeMarkup(at, undefined, value));
      placed.current = editor.state.doc.nodeAt(at);
      return;
    }
    const node = state.schema.nodes.diagram!.create(value);
    const tr = state.selection instanceof NodeSelection ? state.tr.insert(state.selection.to, node) : state.tr.replaceSelectionWith(node);
    view.dispatch(tr.scrollIntoView());
    placed.current = node;
  }

  async function add(xml: string): Promise<string | null> {
    setBusy(true);
    const r = await renderDiagram(source, xml);
    setBusy(false);
    if ('error' in r) return r.error;
    place(r.value);
    return null;
  }

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    placed.current = null;
    const problem = await add(await file.text());
    if (problem) setError(`${file.name}: ${problem}`);
    else editor.commands.focus();
  }

  return (
    <>
      {button('Diagram (draw.io)', <DrawioIcon fontSize="small" />, false, setMenuAnchor, busy)}
      <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
        <MenuItem onClick={() => { setMenuAnchor(null); setError(''); placed.current = null; setDrawing(true); }}>Draw a new diagram</MenuItem>
        <MenuItem onClick={() => { setMenuAnchor(null); fileInput.current?.click(); }}>Import a .drawio file…</MenuItem>
      </Menu>
      <Box component="input" ref={fileInput} type="file" accept={DRAWIO_FILE_ACCEPT} sx={visuallyHidden} tabIndex={-1}
        aria-label={`${label}: draw.io file`} onChange={e => void importFile(e)} />
      {(busy || error) && (
        <Box sx={{ flexBasis: '100%', px: 0.5 }}>
          {busy && <Typography variant="caption" color="text.secondary" role="status">Drawing the diagram…</Typography>}
          {error && <Typography variant="caption" color="error" role="alert">{error}</Typography>}
        </Box>
      )}
      {drawing && (
        <DrawioEditor title={name} xml="" onSave={add}
          onClose={() => { setDrawing(false); placed.current = null; editor.commands.focus(); }} />
      )}
    </>
  );
}
