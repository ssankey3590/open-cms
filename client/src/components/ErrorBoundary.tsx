// Catches errors thrown while rendering a page (or in its effects), which would otherwise
// unmount the whole app and leave a blank page. It shows what happened with a way out,
// and clears itself when the address changes, so going back or following the link
// recovers without a reload. Errors in event handlers and promises don't reach it.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary pathname={pathname}>{children}</ErrorBoundary>;
}

interface Props { pathname: string; children: ReactNode }
interface State { error: unknown; pathname: string | null }

class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, pathname: null };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error };
  }

  // Remembers the page that failed; another address renders the app again.
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (state.error === null) return state.pathname === props.pathname ? null : { pathname: props.pathname };
    if (state.pathname === props.pathname) return null;
    return { error: null, pathname: props.pathname };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('The page failed to render:', error, info.componentStack);
  }

  render() {
    if (this.state.error === null) return this.props.children;
    return <ErrorPage error={this.state.error} home={this.props.pathname === '/'} />;
  }
}

// Standalone (no AppShell): the shell itself may be what failed.
// home: the home page is what failed, so a link to it wouldn't help.
function ErrorPage({ error, home }: { error: unknown; home: boolean }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default', p: 2 }}>
      <Paper variant="outlined" role="alert" sx={{ p: 5, width: '100%', maxWidth: 520 }}>
        <Typography variant="h5" component="h1" sx={{ mb: 1 }}>Something went wrong</Typography>
        <Typography variant="body2" sx={{ mb: 2 }}>
          This page ran into a problem and couldn’t be shown. Changes that were already saved are kept.
          Reloading usually fixes it.
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, fontFamily: 'monospace', wordBreak: 'break-word' }}>
          {message}
        </Typography>
        <Stack direction="row" spacing={1}>
          <Button variant="contained" onClick={() => window.location.reload()}>Reload the page</Button>
          {!home && <Button component={RouterLink} to="/">Go to the home page</Button>}
        </Stack>
      </Paper>
    </Box>
  );
}