// Pure layer of /pc-reorg: splitting a rolling note or a folder piece into units, sharding the
// units for read-only triage agents, checking and merging what the agents return, and building
// the current view's pieces from the agent's plan. No I/O here; reorg-batch.mjs does the requests.

const DATE = /20\d\d-\d\d-\d\d/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
export const KEEP_CLASSES = new Set(['D', 'A_weak', 'E']);
export const CLASSES = ['A', 'A_weak', 'B', 'C', 'D', 'E'];
export const TEXT_MAX = 600;

/** The raw frontmatter block (with its `---` lines) and the body after it. */
export const splitFrontmatter = text => {
  if (!text.startsWith('---\n')) return {frontmatter: '', body: text};
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) return {frontmatter: '', body: text};
  return {frontmatter: text.slice(0, end + 5), body: text.slice(end + 5)};
};

/** Each line with whether it sits inside a fenced code block, the fence lines themselves included. */
const fencedLines = body => {
  let open = null;
  return body.split(/\r?\n/).map(line => {
    const m = FENCE.exec(line);
    if (open === null) {
      if (m) open = m[1];
      return {line, inside: open !== null};
    }
    if (m && m[1][0] === open[0] && m[1].length >= open.length && !line.trim().slice(m[1].length)) {
      open = null;
      return {line, inside: true};
    }
    return {line, inside: true};
  });
};

const bytesOf = text => Buffer.byteLength(text, 'utf8');

/**
 * A rolling note's units: the text before its first `## ` heading as unit 0 (when it holds more
 * than whitespace), then each `## ` section, a heading inside a code fence not counted. A unit's
 * date is the first ISO date in its heading, else in its first 600 characters, else the previous
 * unit's.
 */
export const splitNote = text => {
  const {frontmatter, body} = splitFrontmatter(text);
  const units = [];
  let current = {head: '', lines: []};
  for (const {line, inside} of fencedLines(body)) {
    if (!inside && line.startsWith('## ')) {
      units.push(current);
      current = {head: line.slice(3).trim(), lines: [line]};
    } else current.lines.push(line);
  }
  units.push(current);
  let last = null;
  const rows = [];
  units.forEach((unit, i) => {
    const text = unit.lines.join('\n').replace(/\s+$/, '');
    if (i === 0 && !text.trim()) return;
    const found = DATE.exec(unit.head) ?? DATE.exec(text.slice(0, 600));
    if (found) last = found[0];
    rows.push({
      n: i,
      head: i === 0 ? '(opening block)' : unit.head,
      date: last,
      bytes: bytesOf(text),
      text
    });
  });
  return {frontmatter, rows};
};

const tailOf = text => {
  const at = text.lastIndexOf(' *(');
  if (at >= 0 && text.endsWith(')*')) return text.slice(at + 3, -2);
  return /\((20\d\d-\d\d-\d\d[^()]*?)\.?\)\.?$/.exec(text)?.[1] ?? null;
};

const isHeadingAlone = ([first = '', ...rest]) =>
  first.startsWith('## ') && rest.every(line => !line.trim());

/**
 * A folder piece's units: each top-level `- ` bullet with its continuation lines, and each stretch
 * of text outside them, a `## ` heading opening one; a heading alone goes with what follows it, and
 * text before the first of either is unit 0. A unit's `tail` is the source citation at its end, kept
 * so a second pass keeps the lesson's provenance: a reorganization's `*(§n, date; …)*`, or the dated
 * parenthesis of the session that added it, `(2026-11-03, D568)`.
 */
export const splitPiece = text => {
  const {frontmatter, body} = splitFrontmatter(text);
  const blocks = [[]];
  for (const {line, inside} of fencedLines(body)) {
    const opens = !inside && (line.startsWith('- ') || line.startsWith('## '));
    if (opens && !isHeadingAlone(blocks.at(-1))) blocks.push([line]);
    else blocks.at(-1).push(line);
  }
  const rows = blocks.flatMap((lines, n) => {
    const text = lines.join('\n').trim();
    if (!text) return [];
    const tail = tailOf(text);
    const date = (tail && DATE.exec(tail)?.[0]) ?? DATE.exec(text)?.[0] ?? null;
    return [{n, head: `unit ${n}`, date, bytes: bytesOf(text), text, tail}];
  });
  return {frontmatter, rows};
};

/** A piece's place in its folder, which its successors keep: its order, and its body's own heading. */
export const placeOf = frontmatter => {
  const key = /^sequence_key: (\S+)$/m.exec(frontmatter)?.[1];
  return {
    ...(/^grouped: true$/m.test(frontmatter) && {grouped: true}),
    ...(key && {sequence_key: Number(key)})
  };
};

/** The largest of a note's sections when it is past the bound by itself, since a split leaves it whole. */
export const oversized = (rows, bound) => {
  const largest = rows.reduce((a, b) => (b.bytes > a.bytes ? b : a), {bytes: 0});
  return largest.bytes > bound ? largest : null;
};

/** Contiguous shards of at most maxBytes each (a unit larger than that gets a shard of its own). */
export const shardRows = (rows, maxBytes) => {
  const shards = [];
  let current = [];
  let size = 0;
  for (const row of rows) {
    if (current.length && size + row.bytes > maxBytes) {
      shards.push(current);
      current = [];
      size = 0;
    }
    current.push(row);
    size += row.bytes;
  }
  if (current.length) shards.push(current);
  return shards;
};

/** A shard's file: each unit headed by its number and date, as the triage brief reads them. */
export const shardText = (rows, unit) =>
  rows.map(r => `=== ${unit} ${r.n} (${r.date ?? 'undated'}) ===\n${r.text}\n`).join('\n');

/**
 * The units a note gained by appends alone since `plannedText`, numbered after `last` (vault-storage
 * 3e, D546): what a split planned before the appends still lacks. A RangeError when the note changed
 * otherwise, or when an append continues the last section or bullet, which only a new prepare
 * re-plans.
 */
export const tailRows = (mode, plannedText, currentText, last) => {
  const planned = splitFrontmatter(plannedText).body.replace(/\s+$/, '');
  const current = splitFrontmatter(currentText).body;
  if (!current.startsWith(planned))
    throw new RangeError('the note changed in place since prepare, not by appends alone');
  const tail = current.slice(planned.length);
  const {rows} = mode === 'piece' ? splitPiece(tail) : splitNote(tail);
  if (rows[0]?.n === 0)
    throw new RangeError(`an append continues the last ${mode === 'piece' ? 'bullet' : 'section'}`);
  return rows.map((r, i) => ({...r, n: last + i + 1}));
};

/** What is wrong with one shard's result, as messages; an empty list means it can be merged. */
export const checkResult = (result, name) => {
  const problems = [];
  const where = `${name}:`;
  if (!result || typeof result !== 'object') return [`${where} not a JSON object`];
  for (const key of ['sections', 'bullets', 'counts', 'bytes', 'keep']) {
    if (!(key in result)) problems.push(`${where} missing \`${key}\``);
  }
  if (problems.length) return problems;
  const counts = CLASSES.reduce((sum, c) => sum + (result.counts[c] ?? 0), 0);
  if (counts !== result.bullets)
    problems.push(`${where} counts sum to ${counts}, bullets say ${result.bullets}`);
  if (!Array.isArray(result.keep)) return [...problems, `${where} \`keep\` is not a list`];
  result.keep.forEach((item, i) => {
    const at = `${where} keep[${i}]`;
    if (!Number.isInteger(item.n)) problems.push(`${at} has no integer \`n\``);
    if (!KEEP_CLASSES.has(item.class))
      problems.push(`${at} class ${item.class} is not D, A_weak, or E`);
    if (typeof item.text !== 'string' || !item.text.trim()) problems.push(`${at} has no text`);
    else if (item.text.length > TEXT_MAX)
      problems.push(`${at} text is ${item.text.length} characters, over ${TEXT_MAX}`);
    if (typeof item.subject !== 'string' || !item.subject) problems.push(`${at} has no subject`);
  });
  return problems;
};

/** The shards' results summed, with every keep item numbered by its position (`id`). */
export const mergeResults = results => {
  const problems = results.flatMap(({name, result}) => checkResult(result, name));
  if (problems.length) throw new RangeError(`shard results rejected:\n${problems.join('\n')}`);
  const counts = Object.fromEntries(CLASSES.map(c => [c, 0]));
  const bytes = Object.fromEntries(CLASSES.map(c => [c, 0]));
  const keep = [];
  const defects = [];
  let sections = 0;
  let bullets = 0;
  for (const {name, result} of results) {
    sections += result.sections;
    bullets += result.bullets;
    for (const c of CLASSES) {
      counts[c] += result.counts[c] ?? 0;
      bytes[c] += result.bytes?.[c] ?? 0;
    }
    for (const item of result.keep) keep.push({...item, shard: name, id: keep.length});
    for (const defect of result.defects ?? []) defects.push({shard: name, defect});
  }
  return {sections, bullets, counts, bytes, keep, defects};
};

/** The indexes of text outside its parentheses, double quotes, and code spans. */
const outside = function* (text) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; ++i) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === '`') quote = c;
    else if (c === '(') ++depth;
    else if (c === ')') depth = Math.max(depth - 1, 0);
    else if (!depth) yield i;
  }
};

/** The text up to its first `; ` or sentence end, one inside parentheses or quotes not counted. */
const firstClause = text => {
  for (const i of outside(text))
    if (text[i + 1] === ' ' && (text[i] === ';' || (text[i] === '.' && text[i - 1] !== '.')))
      return text.slice(0, i);
  return text.replace(/\.$/, '');
};

/** The text's leading items that fit in max, at least one, so no phrase is cut open. */
const clip = (text, max) => {
  if (text.length <= max) return text;
  let end = 0;
  for (const i of outside(text)) {
    if (end && i > max) break;
    if (text.startsWith(', ', i) || text.startsWith(' and ', i)) end = i;
  }
  return end ? `${text.slice(0, end)} …` : text;
};

/** Where a half-saved lesson's only other copy lives, from its evidence. */
export const homeOf = evidence => {
  const ev = evidence.replace(/\s+/g, ' ').trim();
  const found = /[Oo]nly homes?:\s*(.*)/.exec(ev);
  return clip(firstClause(found ? found[1] : ev), 170);
};

/** What would settle an unsure lesson, from its evidence. */
export const settleOf = evidence => {
  const ev = evidence.replace(/\s+/g, ' ').trim();
  const found = /\b[Ss]ettle(?:s|d)?(?: it| this)?\s+(by|when|with)\s+(.*)/.exec(ev);
  if (found) return clip(`settled ${found[1]} ${firstClause(found[2])}`, 200);
  return clip(firstClause(ev.replace(/^Unsure (?:whether|if)\s*/, '')), 200);
};

/** The order lessons are read and written in: the oldest first, then by unit. */
export const byDate = (a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.n - b.n;

/**
 * The source part of a kept unit's tail: `§n, date`, or in piece mode the bullet's own citation
 * without its old note, else its date alone, since a bullet's number names no section.
 */
const sourceOf = (item, sources) => {
  if (!sources) return `§${item.n}, ${item.date}`;
  const [own] = (sources[item.n]?.tail ?? '').split(/(?:^|; )(?:half-saved|unsure):/);
  return own.trim() || (item.date ?? '');
};

/** The archive path a supersede in place gives a note: `<dir>/archive/<YYYY>/<name>`. */
export const archivePathOf = (path, year) => {
  const slash = path.lastIndexOf('/');
  return `${path.slice(0, slash)}/archive/${year}/${path.slice(slash + 1)}`;
};

/**
 * The current view's pieces from the agent's plan. Every keep item lands in exactly one piece or
 * is merged into another item (`merges`: `{drop, into}`); a merged item's source joins its
 * partner's tail, and `texts` rewrites an item. Throws when an item is placed twice or not at all.
 * `sources` maps a unit number to its row (piece mode keeps each bullet's own citation); `place`
 * is the old piece's, whose `grouped` opens each body with its piece's title.
 */
export const buildPieces = (keep, plan, {sources = null, place = {}} = {}) => {
  const byId = new Map(keep.map(k => [k.id, k]));
  const placed = new Map();
  const assign = (id, where) => {
    if (!byId.has(id)) throw new RangeError(`plan names item ${id}, which the keep list lacks`);
    if (placed.has(id))
      throw new RangeError(`item ${id} is placed twice: ${placed.get(id)} and ${where}`);
    placed.set(id, where);
  };
  const extra = new Map();
  for (const {drop, into} of plan.merges ?? []) {
    assign(drop, `merged into ${into}`);
    if (!byId.has(into)) throw new RangeError(`merge target ${into} is not in the keep list`);
    const list = extra.get(into) ?? [];
    list.push(sourceOf(byId.get(drop), sources));
    extra.set(into, list);
  }
  for (const piece of plan.pieces) for (const id of piece.items) assign(id, `piece ${piece.name}`);
  const missing = keep.filter(k => !placed.has(k.id)).map(k => k.id);
  if (missing.length) throw new RangeError(`items placed nowhere: ${missing.join(', ')}`);
  const texts = plan.texts ?? {};
  return plan.pieces.map(piece => {
    const items = piece.items.map(id => byId.get(id)).sort(byDate);
    const lines = items.map(item => {
      const parts = [sourceOf(item, sources), ...(extra.get(item.id) ?? [])];
      if (item.class === 'A_weak') parts.push(`half-saved: ${homeOf(item.evidence ?? '')}`);
      if (item.class === 'E') parts.push(`unsure: ${settleOf(item.evidence ?? '')}`);
      const tail = parts.filter(Boolean).join('; ');
      const text = (texts[item.id] ?? item.text).trim().replace(/\s*\n\s*/g, ' ');
      return `- ${text}${tail && ` *(${tail})*`}`;
    });
    const body = (place.grouped ? `## ${piece.title}\n\n` : '') + lines.join('\n') + '\n';
    return {name: piece.name, items: items.length, bytes: bytesOf(body), body};
  });
};

/** A piece's frontmatter, in the folder at `folder`, from its entry in the plan. */
export const frontmatterOf = (piece, {folder, archive, place = {}}) => ({
  title: piece.title,
  type: 'project',
  status: 'active',
  tags: piece.tags,
  related: piece.related ?? [`[[${folder}]]`, `[[${archive}]]`],
  ...place,
  agent: {
    summary: piece.summary,
    key_concepts: piece.keyConcepts,
    tags_suggested: [],
    related_proposed: [],
    edge_classifications: {},
    complexity: 'prose',
    derived_from_hash: 'auto'
  }
});

/**
 * A new folder's `_about.md` body: the plan's text, then how to read the pieces. The legend is here
 * alone, since a paragraph repeated in every piece makes each two of them read as duplicates.
 */
export const aboutBody = (text, {folder, archive}) => `${text.trim()}

## Reading it

List the pieces with their summaries, then read only the piece the work needs: \`list_pieces({filePrefix: "${folder}/", fields: "filePath,agentSummary"})\`. Each lesson ends with its source in the archived note ([[${archive}]]): \`§n\` is that note's nth \`##\` section, \`§0\` its opening block. A lesson cited by its date alone, or a date and a decision, was added since. A *half-saved* lesson also lives where sessions rarely read; an *unsure* one names what would settle it.
`;

// A raw note's bulk drops at a glance; each bullet of a curated piece is a lesson to search homes for.
const COST = {note: {tokensPerKb: 3300, minutes: 25}, piece: {tokensPerKb: 14300, minutes: 19}};

/** What a pass over the bytes costs: the agents' tokens, and the wall time with the shards in parallel. */
export const estimateOf = (mode, bytes) => ({
  tokens: Math.round(bytes / 1024) * COST[mode].tokensPerKb,
  wallMinutes: COST[mode].minutes
});
