// The help articles and their images, from docs/help/, bundled at build time. Only the
// help page imports this, so it's in that page's chunk, not the main bundle.
import { buildHelpTree, helpSourcePath } from './helpTree';

const files = import.meta.glob('../../../docs/help/**/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const images = import.meta.glob('../../../docs/help/**/*.{png,jpg,jpeg,gif,webp,svg}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export const HELP_TREE = buildHelpTree(files);

// Source path under docs/help → URL, for images in articles.
export const HELP_IMAGES: Record<string, string> = Object.fromEntries(Object.entries(images).map(([key, url]) => [helpSourcePath(key), url]));
