import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SearchIcon from '@mui/icons-material/Search';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Breadcrumbs from '@mui/material/Breadcrumbs';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { BrandMark } from '../../components/BrandMark';
import { useAuth } from '../../contexts/AuthContext';
import { HELP_IMAGES, HELP_TREE } from '../../help/helpContent';
import { renderHelpArticle } from '../../help/helpMarkdown';
import { findHelpNode, helpArticles, searchHelp, type HelpArticle, type HelpCategory, type HelpNode } from '../../help/helpTree';
import { openedFrom, returnLink } from '../../help/returnLink';

const href = (path: string) => (path ? `/help/${path}` : '/help');

// The help site: articles from docs/help/, a category tree with search beside them.
// Opens in its own tab from the help icon; signing in isn't needed to read it. The button
// at the top right leads back to the page it was opened from (returnLink.ts).
export default function HelpPage() {
  const path = useParams()['*'] ?? '';
  const navigate = useNavigate();
  const { search } = useLocation();
  const { user, loading } = useAuth();
  // The page help was opened from, read once: links between articles leave it out of the
  // address. The tab keeps it for reloads, unless the browser blocks storage.
  const [from] = useState(() => {
    try {
      return openedFrom(search, window.sessionStorage);
    } catch {
      return openedFrom(search);
    }
  });
  const back = returnLink(from, !!user);
  const found = findHelpNode(HELP_TREE, path);
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchHelp(HELP_TREE, query), [query]);

  const node = found?.node;
  const title = node ? (node.kind === 'article' ? node.title : node.name) : 'Help page not found';
  useEffect(() => { document.title = `${title} · OpenCMS Help`; }, [title]);
  useEffect(() => { window.scrollTo(0, 0); }, [path]);

  // Links between articles stay in this tab, without reloading the page.
  function followHelpLinks(e: MouseEvent<HTMLElement>) {
    const a = (e.target as HTMLElement).closest('a');
    const target = a?.getAttribute('href');
    if (!a || !target?.startsWith('/help') || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(target);
  }

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar
        position="sticky"
        color="default"
        elevation={0}
        sx={{ bgcolor: 'background.paper', color: 'text.primary', borderBottom: 1, borderColor: 'divider' }}
      >
        <Container maxWidth="lg">
          <Toolbar disableGutters sx={{ minHeight: { xs: 56, sm: 58 }, gap: 1 }}>
            <Link
              component={RouterLink}
              to="/help"
              underline="none"
              color="text.primary"
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, fontWeight: 600, fontSize: '1.05rem', letterSpacing: '-0.02em' }}
            >
              <BrandMark size={26} />
              OpenCMS <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}>Help</Box>
            </Link>
            <Box sx={{ flexGrow: 1 }} />
            {!loading && <Button component={RouterLink} to={back.to} variant="outlined" size="small">{back.label}</Button>}
          </Toolbar>
        </Container>
      </AppBar>
      <Container maxWidth="lg" sx={{ py: 4, display: 'grid', gap: 4, alignItems: 'start', gridTemplateColumns: { xs: '1fr', md: '16.5rem 1fr' } }}>
        <Box component="nav" aria-label="Help topics" sx={{ position: { md: 'sticky' }, top: { md: 76 }, maxHeight: { md: 'calc(100vh - 96px)' }, overflowY: { md: 'auto' } }}>
          <TextField
            type="search"
            fullWidth
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search help"
            sx={{ mb: 2, bgcolor: 'background.paper' }}
            slotProps={{
              htmlInput: { 'aria-label': 'Search help' },
              input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> },
            }}
          />
          {query.trim() ? (
            <SearchResults results={results} onPick={() => setQuery('')} />
          ) : (
            <Tree category={HELP_TREE} current={path} open={new Set(found?.trail.map(c => c.path) ?? [])} />
          )}
        </Box>
        <Box component="main" onClick={followHelpLinks} sx={{ minWidth: 0 }}>
          {found && found.trail.length > 1 && (
            <Breadcrumbs sx={{ mb: 1.5, typography: 'body2' }}>
              {found.trail.slice(1).map(c => (
                <Link key={c.path} component={RouterLink} to={href(c.path)} underline="hover" color="text.secondary">{c.name}</Link>
              ))}
            </Breadcrumbs>
          )}
          {!node && (
            <Paper variant="outlined" sx={{ p: 3 }}>
              <Typography variant="h5" component="h1" sx={{ mb: 1 }}>There’s no help page here</Typography>
              <Typography color="text.secondary">It may have moved. <Link component={RouterLink} to="/help">Go to the help home page</Link>, or search on the left.</Typography>
            </Paper>
          )}
          {node?.kind === 'article' && <Article article={node} />}
          {node?.kind === 'category' && <CategoryPage category={node} />}
          {node && <PrevNext node={node} />}
        </Box>
      </Container>
    </Box>
  );
}

function Article({ article }: { article: HelpArticle }) {
  const { html } = useMemo(() => renderHelpArticle(article, HELP_TREE, HELP_IMAGES), [article]);
  // The HTML is rendered from the bundled articles with raw HTML turned off (helpMarkdown.ts).
  return <Paper variant="outlined" component="article" className="help-article" sx={{ px: { xs: 2, sm: 4 }, py: 3 }} dangerouslySetInnerHTML={{ __html: html }} />;
}

// A category: its introduction (index.md), then what's in it.
function CategoryPage({ category }: { category: HelpCategory }) {
  return (
    <Stack spacing={3}>
      {category.intro ? <Article article={category.intro} /> : <Typography variant="h4" component="h1">{category.name}</Typography>}
      {category.children.length > 0 && (
        <Paper variant="outlined" component="section" sx={{ px: { xs: 2, sm: 4 }, py: 3 }}>
          <Typography variant="overline" component="h2" color="text.secondary" sx={{ display: 'block', mb: 1 }}>{category.path ? 'In this section' : 'Topics'}</Typography>
          <Stack component="ul" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {category.children.map(child => (
              <li key={child.path}>
                <Link component={RouterLink} to={href(child.path)} underline="hover" sx={{ fontWeight: 500 }}>{child.kind === 'article' ? child.title : child.name}</Link>
                {child.kind === 'category' && <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>{countArticles(child)} articles</Typography>}
              </li>
            ))}
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}

const countArticles = (c: HelpCategory): number => c.children.reduce((n, child) => n + (child.kind === 'article' ? 1 : countArticles(child)), 0);

// The articles before and after this one, in reading order.
function PrevNext({ node }: { node: HelpNode }) {
  const all = helpArticles(HELP_TREE);
  const at = all.findIndex(a => a === (node.kind === 'article' ? node : node.intro));
  if (at === -1) return null;
  const prev = all[at - 1];
  const next = all[at + 1];
  return (
    <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', mt: 3, typography: 'body2' }}>
      {prev ? <Link component={RouterLink} to={href(prev.path)} underline="hover">← {prev.title}</Link> : <span />}
      {next && <Link component={RouterLink} to={href(next.path)} underline="hover" sx={{ textAlign: 'right' }}>{next.title} →</Link>}
    </Stack>
  );
}

function Tree({ category, current, open }: { category: HelpCategory; current: string; open: Set<string> }) {
  return (
    <List dense disablePadding>
      {category.path === '' && <TreeLink path="" label="Help home" current={current} />}
      {category.children.map(child => (child.kind === 'article'
        ? <TreeLink key={child.path} path={child.path} label={child.title} current={current} />
        : <TreeCategory key={child.path} category={child} current={current} open={open} />))}
    </List>
  );
}

// Open while the current page is in it, unless the reader toggles it.
function TreeCategory({ category, current, open }: { category: HelpCategory; current: string; open: Set<string> }) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const expanded = toggled ?? (open.has(category.path) || current === category.path);
  const label = `${expanded ? 'Collapse' : 'Expand'} ${category.name}`;
  return (
    <ListItem disablePadding sx={{ display: 'block' }}>
      <Stack direction="row" sx={{ alignItems: 'center' }}>
        <IconButton size="small" onClick={() => setToggled(!expanded)} aria-expanded={expanded} aria-label={label} title={label} sx={{ p: 0.25 }}>
          {expanded ? <ExpandMoreIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
        </IconButton>
        <ListItemButton component={RouterLink} to={href(category.path)} selected={current === category.path}
          aria-current={current === category.path ? 'page' : undefined} sx={{ borderRadius: 1, py: 0.25 }}>
          <ListItemText primary={category.name} slotProps={{ primary: { sx: { fontWeight: 500 } } }} />
        </ListItemButton>
      </Stack>
      {expanded && <Box sx={{ ml: 2.5 }}><Tree category={category} current={current} open={open} /></Box>}
    </ListItem>
  );
}

function TreeLink({ path, label, current }: { path: string; label: string; current: string }) {
  const active = current === path;
  return (
    <ListItem disablePadding>
      <ListItemButton component={RouterLink} to={href(path)} selected={active} aria-current={active ? 'page' : undefined} sx={{ borderRadius: 1, py: 0.25 }}>
        <ListItemText primary={label} slotProps={{ primary: { sx: { fontWeight: active ? 500 : undefined } } }} />
      </ListItemButton>
    </ListItem>
  );
}

function SearchResults({ results, onPick }: { results: HelpArticle[]; onPick: () => void }) {
  if (results.length === 0) return <Typography variant="body2" color="text.secondary">No articles match.</Typography>;
  return (
    <List dense disablePadding aria-label="Search results">
      {results.slice(0, 20).map(a => (
        <ListItem key={a.file} disablePadding>
          <ListItemButton component={RouterLink} to={href(a.path)} onClick={onPick} sx={{ borderRadius: 1, py: 0.25 }}>
            <ListItemText primary={a.title} />
          </ListItemButton>
        </ListItem>
      ))}
    </List>
  );
}
