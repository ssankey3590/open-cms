// What diagram fields and diagrams in rich text share: the draw.io editor, the picture, and
// exporting a .drawio file (rendering is renderDiagram in diagramContext.ts).
import { useEffect, useRef, useState } from 'react';
import { diagramXmlProblem, safeFilename } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MuiDialog from '@mui/material/Dialog';
import Paper from '@mui/material/Paper';
import SvgIcon, { type SvgIconProps } from '@mui/material/SvgIcon';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { useColorScheme } from '@mui/material/styles';
import type { DiagramImage } from '../../types/api';
import { saveFile } from '../../utils/download';

// Saves the diagram as it shows (unsaved edits included) as a .drawio file, to open in
// draw.io or diagrams.net. Other formats (PNG, SVG, PDF…) are draw.io's own File → Export
// as. Offered in read-only forms too.
export function DiagramExportButton({ name, xml, size }: { name: string; xml: string; size?: 'small' | 'medium' }) {
  return <Button variant="outlined" size={size} onClick={() => saveFile(xml, safeFilename(name, 'drawio', 'diagram'), DRAWIO_TYPE)}>Export .drawio file</Button>;
}

// A diagram's picture on a white sheet (diagrams are drawn for paper), or a note until the
// server has drawn it.
export function DiagramPicture({ image, alt }: { image: DiagramImage | undefined; alt: string }) {
  return (
    <Paper variant="outlined" sx={{ p: 1, alignSelf: 'flex-start', maxWidth: '100%', bgcolor: 'common.white' }}>
      {image
        ? <Box component="img" src={image.url} alt={alt} sx={{ display: 'block', maxWidth: '100%', maxHeight: 420, width: image.width, height: 'auto' }} />
        : <Typography variant="body2" sx={{ color: 'grey.700', p: 2 }}>The diagram’s picture is drawn when the entry is saved.</Typography>}
    </Paper>
  );
}

// draw.io's own media type for .drawio files.
const DRAWIO_TYPE = 'application/vnd.jgraph.mxfile';

// draw.io's mark (three linked shapes in a rounded square), in the current color like
// the other toolbar icons.
export function DrawioIcon(props: SvgIconProps) {
  return (
    <SvgIcon {...props}>
      <path fillRule="evenodd" d="M5 2h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3Zm0 2a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1Z" />
      <rect x="9.5" y="6" width="5" height="3.5" rx="0.6" />
      <rect x="5.5" y="14.5" width="5" height="3.5" rx="0.6" />
      <rect x="13.5" y="14.5" width="5" height="3.5" rx="0.6" />
      <path d="M12 9.5 8 14.5M12 9.5l4 5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </SvgIcon>
  );
}

// draw.io's embed mode (https://www.drawio.com/doc/faq/embed-mode), from this server's
// /drawio. stealth: no features that call other services; ui=kennedy: the shapes panel open.
const EDITOR_URL = '/drawio/index.html?embed=1&proto=json&spin=1&libraries=1&saveAndExit=1&noExitBtn=0&stealth=1&lang=en&ui=kennedy';

interface DrawioMessage { event?: string; xml?: string; exit?: boolean; modified?: boolean }

// Encodes a draw.io embed-protocol payload (only validated diagram XML and the field label,
// never credentials). The /drawio iframe is sandboxed without allow-same-origin so it has an
// opaque ("null") origin; '*' is the only targetOrigin the HTML spec accepts for postMessage
// to an opaque-origin iframe.
function encodeDrawioMessage(msg: object): string {
  return JSON.stringify(msg);
}

// The draw.io editor, full screen, in a sandboxed frame: scripts run, but in an origin of
// their own, so draw.io can't reach the app's cookies or pages. It talks to us with
// postMessage: init → we send the diagram; save → we render it; exit → we close.
// onSave returns the problem, if the diagram couldn't be kept.
export function DrawioEditor({ title, xml, onSave, onClose }: {
  title: string;
  xml: string;
  onSave: (xml: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [problem, setProblem] = useState('');
  const dark = useColorScheme().colorScheme === 'dark';
  // Read by the message handler, which is set up once.
  const current = useRef({ xml, onSave, onClose });
  useEffect(() => { current.current = { xml, onSave, onClose }; });

  useEffect(() => {
    const post = (msg: object) => frame.current?.contentWindow?.postMessage(encodeDrawioMessage(msg), '*');
    async function onMessage(e: MessageEvent) {
      if (e.source !== frame.current?.contentWindow || e.origin !== 'null' || typeof e.data !== 'string') return;
      let msg: DrawioMessage;
      try {
        msg = JSON.parse(e.data) as DrawioMessage;
      } catch {
        return;
      }
      if (msg.event === 'init') {
        const xml = current.current.xml;
        const safeXml = xml && !diagramXmlProblem(xml) ? xml : '';
        post({ action: 'load', xml: safeXml, autosave: 0, title });
      } else if (msg.event === 'save' && typeof msg.xml === 'string') {
        setProblem('');
        const failed = await current.current.onSave(msg.xml);
        if (failed) {
          setProblem(failed);
          return;
        }
        post({ action: 'status', message: 'Saved', modified: false });
        if (msg.exit) current.current.onClose();
      } else if (msg.event === 'exit') {
        if (msg.modified && !confirm('Close the editor without saving your changes?')) return;
        current.current.onClose();
      }
    }
    const listener = (e: MessageEvent) => void onMessage(e);
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [title]);

  return (
    <MuiDialog fullScreen open onClose={() => {}} aria-label={`Draw ${title}`}>
      <AppBar position="static" color="default" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar variant="dense" sx={{ gap: 2 }}>
          <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 500 }}>{title}</Typography>
          <Typography variant="body2" color="text.secondary">Save in draw.io to keep your changes; Exit to close.</Typography>
        </Toolbar>
      </AppBar>
      {problem && <Alert severity="error" sx={{ borderRadius: 0 }}>{problem}</Alert>}
      <Box
        component="iframe"
        ref={frame}
        title="draw.io editor"
        src={`${EDITOR_URL}&dark=${dark ? 1 : 0}`}
        sandbox="allow-scripts allow-downloads allow-modals allow-popups allow-forms"
        sx={{ flex: 1, width: '100%', border: 0, display: 'block' }}
      />
    </MuiDialog>
  );
}
