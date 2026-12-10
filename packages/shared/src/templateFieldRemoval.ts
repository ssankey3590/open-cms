// Taking removed fields out of a block template (docs/design.md §6 "Removing fields from
// templates"). Entries keep a removed field's values, hidden, and a template that prints
// the field would go on printing them; a content type save can take them out of its
// templates instead. Fields are uid chains in the schema the template was written for
// (shared/fieldMoves.ts: through a blocks field the block type is a step of its own), so a
// block type (['sections', 'hero']) can be removed too.
//
// A template path names a field through repeat aliases, and in a blocks field's items it
// may mean that field in several block types; `if alias.$block equals X` narrows it to X.
// A path is removed when every field it can mean is (or is inside) a removed one.
import { isFilled } from './document';
import { BLOCK_KEY, type FieldDef } from './fields';
import { PATH_PATTERN, PLACEHOLDER, placeholderPath, type PageSettings, type TableBlock, type TemplateBlock } from './templates';

type Parts = { layout: TemplateBlock[]; page: PageSettings };

// A place a path can lead to: its uid chain and the fields under it.
interface Place { chain: string[]; fields: FieldDef[] | null; field?: FieldDef }
interface Scope { alias: string; places: Place[] }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const hasPlaceholder = (text: string) => new RegExp(PLACEHOLDER.source).test(text);
const startsWith = (chain: string[], prefix: string[]) => prefix.length <= chain.length && prefix.every((u, i) => chain[i] === u);

// The places of a list's items: one per block type of a blocks field.
function itemPlaces(places: Place[]): Place[] {
  return places.flatMap((p): Place[] => {
    const f = p.field;
    if (f?.type === 'blocks') return f.blocks.map(b => ({ chain: [...p.chain, b.uid], fields: b.fields }));
    return [{ chain: p.chain, fields: f?.type === 'group' ? f.fields : null, field: f }];
  });
}

// What a path names, as places (null: not a field, or no field in the schema).
function placesOf(path: string, schema: FieldDef[], scopes: Scope[]): Place[] | null {
  if (!PATH_PATTERN.test(path)) return null;
  const [first, ...rest] = path.split('.');
  const scope = [...scopes].reverse().find(s => s.alias === first);
  let places: Place[];
  let parts = rest;
  if (scope) {
    if (rest[0] === '$index') return null;
    if (rest[0] === '$block') return scope.places;
    places = scope.places;
  } else {
    places = [{ chain: [], fields: schema }];
    parts = [first!, ...rest];
  }
  for (const part of parts) {
    places = places.flatMap(p => {
      const f = p.fields?.find(x => x.uid === part);
      return f ? [{ chain: [...p.chain, part], fields: f.type === 'group' ? f.fields : null, field: f }] : [];
    });
  }
  return places.length ? places : null;
}

// The schema node (field or block type) a chain names, and the names of it and everything
// in it: the headings that go with it.
function namesAt(schema: FieldDef[], chain: string[]): string[] {
  let level: FieldDef[] = schema;
  let node: { displayName: string; fields?: FieldDef[] } | undefined;
  for (let i = 0; i < chain.length; i++) {
    const f = level.find(x => x.uid === chain[i]);
    if (!f) return [];
    node = f;
    if (f.type === 'blocks' && i < chain.length - 1) {
      const bt = f.blocks.find(b => b.uid === chain[i + 1]);
      if (!bt) return [];
      node = bt;
      level = bt.fields;
      i++;
    } else if (f.type === 'group') level = f.fields;
  }
  const out: string[] = [];
  const collect = (n: { displayName: string; fields?: FieldDef[] } | FieldDef) => {
    out.push(n.displayName);
    if (!('type' in n)) (n.fields ?? []).forEach(collect);
    else if (n.type === 'blocks') n.blocks.forEach(collect);
    else if (n.type === 'group') n.fields.forEach(collect);
  };
  if (node) collect(node);
  return out;
}

export interface FieldRemovalResult {
  template: Parts;
  used: string[][];        // the removed chains the template printed (in the order given)
}

// The template without the removed fields: blocks that print them dropped (with a plain
// heading just before that names one of them), their placeholders taken out of other text,
// table columns and rows of only removed fields dropped. `schema` is the resolved schema the
// template was written for (before the save).
export function removeFieldsFromTemplate(tpl: Parts, schema: FieldDef[], removed: string[][]): FieldRemovalResult {
  const used = new Set<number>();
  const cover = (chain: string[]) => removed.findIndex(r => startsWith(chain, r));

  // Removed: every place is in a removed field. Returns the names of what went, or null.
  const gone = (places: Place[] | null): string[] | null => {
    if (!places) return null;
    const hits = places.map(p => cover(p.chain));
    if (hits.some(h => h < 0)) return null;
    hits.forEach(h => used.add(h));
    return [...new Set(hits.flatMap(h => namesAt(schema, removed[h]!)))];
  };

  // Text without its removed placeholders. `all`: it had some, and every one went.
  const strip = (text: string, scopes: Scope[]) => {
    let total = 0;
    let dropped = 0;
    const names: string[] = [];
    const out = text.replace(PLACEHOLDER, (m, p: string) => {
      total++;
      const g = gone(placesOf(placeholderPath(p), schema, scopes));
      if (!g) return m;
      dropped++;
      names.push(...g);
      return '';
    });
    const changed = dropped > 0;
    return { text: changed ? out.replace(/[ \t]{2,}/g, ' ').trim() : text, all: total > 0 && dropped === total, changed, names };
  };

  const isPlainHeading = (b: TemplateBlock | undefined): b is Extract<TemplateBlock, { type: 'heading' }> =>
    b?.type === 'heading' && !hasPlaceholder(b.text);

  // A block's replacement: the block (perhaps changed), or the names of what went with it.
  type Outcome = { block: TemplateBlock } | { names: string[] };

  const list = (blocks: TemplateBlock[], scopes: Scope[]): { blocks: TemplateBlock[]; names: string[] } => {
    const out: TemplateBlock[] = [];
    const names: string[] = [];
    for (const b of blocks) {
      const r = one(b, scopes);
      if ('block' in r) { out.push(r.block); continue; }
      names.push(...r.names);
      const wanted = new Set(r.names.map(n => n.trim().toLowerCase()));
      while (isPlainHeading(out.at(-1)) && wanted.has((out.at(-1) as { text: string }).text.trim().toLowerCase())) out.pop();
    }
    return { blocks: out, names };
  };

  const withChildren = (b: Extract<TemplateBlock, { children: TemplateBlock[] }>, scopes: Scope[]): Outcome => {
    const inner = list(b.children, scopes);
    if (b.children.length > 0 && inner.blocks.length === 0) return { names: inner.names };
    return { block: { ...b, children: inner.blocks } };
  };

  const table = (b: TableBlock, scopes: Scope[]): Outcome => {
    let inner = scopes;
    if (b.path) {
      const places = placesOf(b.path, schema, scopes);
      const g = gone(places);
      if (g) return { names: g };
      if (places) inner = [...scopes, { alias: b.alias ?? 'row', places: itemPlaces(places) }];
    }
    const names: string[] = [];
    const columns: TableBlock['columns'] = [];
    const keep: number[] = [];
    b.columns.forEach((c, i) => {
      const t = strip(c.text, inner);
      if (b.path && t.all) { names.push(...t.names); return; }
      keep.push(i);
      columns.push({ header: strip(c.header, scopes).text, text: t.text });
    });
    if (columns.length === 0) return { names };
    const next: TableBlock = { ...b, columns };
    if (b.rows) {
      const rows = b.rows.flatMap(row => {
        const cells = row.map(cell => ({ ...strip(cell, scopes), had: hasPlaceholder(cell) }));
        const withFields = cells.filter(c => c.had);
        if (withFields.length > 0 && withFields.every(c => c.all)) { cells.forEach(c => names.push(...c.names)); return []; }
        return [cells.map(c => c.text)];
      });
      if (b.rows.length > 0 && rows.length === 0) return { names };
      next.rows = rows;
    }
    return { block: next };
  };

  const one = (b: TemplateBlock, scopes: Scope[]): Outcome => {
    switch (b.type) {
      case 'heading':
      case 'text': {
        const t = strip(b.text, scopes);
        if (t.all) return { names: t.names };
        return { block: t.changed ? { ...b, text: t.text } : b };
      }
      case 'richText':
      case 'list':
      case 'tableField': {
        const g = gone(placesOf(b.path, schema, scopes));
        return g ? { names: g } : { block: b };
      }
      case 'image': {
        const g = gone(placesOf(b.path, schema, scopes));
        if (g) return { names: g };
        if (b.caption === undefined) return { block: b };
        const c = strip(b.caption, scopes);
        return { block: c.changed ? { ...b, caption: c.text } : b };
      }
      case 'diagram': {
        const places = placesOf(b.path, schema, scopes);
        const g = gone(places);
        if (g) return { names: g };
        const items = itemPlaces(places ?? []);
        for (const end of [b.from, b.to]) {
          const ends = items.flatMap(p => (p.fields?.some(f => f.uid === end) ? [{ chain: [...p.chain, end], fields: null }] : []));
          const e = gone(ends.length ? ends : null);
          if (e) return { names: e };
        }
        if (b.caption === undefined) return { block: b };
        const c = strip(b.caption, scopes);
        return { block: c.changed ? { ...b, caption: c.text } : b };
      }
      case 'table': return table(b, scopes);
      case 'repeat': {
        const places = placesOf(b.path, schema, scopes);
        const g = gone(places);
        if (g) return { names: g };
        return withChildren(b, places ? [...scopes, { alias: b.alias, places: itemPlaces(places) }] : scopes);
      }
      case 'if': {
        let places = placesOf(b.path, schema, scopes);
        let inner = scopes;
        // A block type test: only that block type's items (or all but it).
        const [alias, step] = b.path.split('.');
        const scope = step === '$block' ? [...scopes].reverse().find(s => s.alias === alias) : undefined;
        if (scope && b.equals !== undefined) {
          const pick = (p: Place) => (p.chain.at(-1) === b.equals) !== !!b.not;
          places = scope.places.filter(pick);
          if (places.length === 0) places = null;
          inner = [...scopes, { alias: scope.alias, places: scope.places.filter(pick) }];
        }
        const g = gone(places);
        if (g) return { names: g };
        return withChildren(b, inner);
      }
      case 'cover': return withChildren(b, scopes);
      default: return { block: b };
    }
  };

  const layout = list(tpl.layout, []).blocks;
  const side = (s: { left: string; right: string }) => ({ left: strip(s.left, []).text, right: strip(s.right, []).text });
  const page = { ...tpl.page, header: side(tpl.page.header), footer: side(tpl.page.footer) };
  return { template: { layout, page }, used: removed.filter((_, i) => used.has(i)) };
}

// Whether entry values hold anything at a chain (an `if` block's test): through groups,
// lists and the items of one block type. A chain ending at a block type: any such item.
export function filledAtChain(values: unknown, schema: FieldDef[], chain: string[]): boolean {
  let level: FieldDef[] = schema;
  let found: unknown[] = [values];
  for (let i = 0; i < chain.length; i++) {
    const f = level.find(x => x.uid === chain[i]);
    if (!f) return false;
    found = found.flatMap(v => (isObj(v) ? [v[f.uid]] : []));
    if (f.type === 'blocks' && i < chain.length - 1) {
      const bt = f.blocks.find(b => b.uid === chain[i + 1]);
      if (!bt) return false;
      found = found.flatMap(v => (Array.isArray(v) ? v.filter(item => isObj(item) && item[BLOCK_KEY] === bt.uid) : []));
      if (i + 1 === chain.length - 1) return found.length > 0;
      level = bt.fields;
      i++;
    } else if (f.type === 'group' && i < chain.length - 1) {
      if (f.multiple) found = found.flatMap(v => (Array.isArray(v) ? v : []));
      level = f.fields;
    }
  }
  return found.some(isFilled);
}
