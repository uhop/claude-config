#!/usr/bin/env node
// Prints what a ranking of the projects to work on next needs, over every project in Program Clerk.
// Read-only, and it ranks nothing.
//
//   rank-projects.mjs

import process from 'node:process';
import {pluginModule} from '../pc-notes/program-clerk-plugin.mjs';
import {isOk, pcConnection, statusOf} from '../pc-notes/pc-connection.mjs';

const WINDOW_DAYS = 14;
const THREAD_DAYS = 90;
const STALE_DAYS = 7;
const READY_SHOWN = 3;
const CALENDAR = 'projects/blog/schedule/';

export const clip = (text, max) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line;
};

export const shiftDay = (day, n) =>
  new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

const sentenceAt = (text, at, max = 220) => {
  const start = Math.max(text.lastIndexOf('\n', at), text.lastIndexOf('. ', at) + 1, 0);
  // A long sentence is cut around the match, so the match always shows.
  if (at - start > max / 2) return clip('…' + text.slice(at - max / 2), max);
  const end = text.slice(at).search(/\.\s|\n/);
  return clip(text.slice(start, end < 0 ? text.length : at + end + 1), max);
};

const DUE_BEFORE =
  /\b(?:due|opens|from|by|on or after|not before|no earlier than)\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?\W*$/i;
const DUE_AFTER = /^\W*(?:or later|onward|at the earliest)/i;

/**
 * The days a text names within the window, each once with its sentence: every day ahead of `today`,
 * and one that has come only where the text says that something was due, or could start, then.
 */
export const datesIn = (text, today, days = WINDOW_DAYS) => {
  const [first, last] = [shiftDay(today, -days), shiftDay(today, days)];
  const found = new Map();
  for (const match of text.matchAll(/(^|[^\w/-])(20\d\d-\d\d-\d\d)(?![\w-])/g)) {
    const [, lead, day] = match;
    if (day < first || day > last || found.has(day)) continue;
    const at = match.index + lead.length;
    const after = at + day.length;
    const isDue =
      DUE_BEFORE.test(text.slice(Math.max(0, at - 40), at)) ||
      DUE_AFTER.test(text.slice(after, after + 20));
    if (day > today || isDue) found.set(day, sentenceAt(text, at));
  }
  return [...found].map(([day, said]) => ({day, said}));
};

const FIRED =
  /\btriggers?\s+(?:has\s+|have\s+)?fired\b|\bwait\s+(?:has\s+ended|is\s+over|ended)\b/gi;
const NOT_YET = /\b(?:not|once|when|until|if|whether)\b[^.\n]{0,30}$/i;

/** The sentence that says an item's wait has ended, or null. */
export const firedIn = text => {
  for (const {index} of text.matchAll(FIRED)) {
    if (!NOT_YET.test(text.slice(Math.max(0, index - 40), index))) return sentenceAt(text, index);
  }
  return null;
};

const RELEASE_WAIT =
  /\b(?:wait(?:s|ing)?\s+(?:for|on)|triggers?|when|once|until)\b(?:(?!\.\s|\n\s*\n)[\s\S]){0,140}?(?:\b(?:pre-)?releases?\b|\b(?:above|past|newer than)\s+v?\d+(?![\d-])|\b[\w.-]+\/[\w.-]+#\d+|\/issues\/\d+)/gi;
const EACH_RELEASE = /\b(?:each|every)\s+release$/i;

/** The sentence that says an item waits on a release or on an outside issue, or null. */
export const releaseWaitIn = text => {
  for (const {0: wait, index} of text.matchAll(RELEASE_WAIT)) {
    if (!EACH_RELEASE.test(wait)) return sentenceAt(text, index);
  }
  return null;
};

/** The unpublished posts of a calendar table from the day before `today` to the window's end. */
export const postsIn = (table, today, days = WINDOW_DAYS) =>
  table.split(/\r?\n/).flatMap(line => {
    const [day, , post, , state] = line
      .split('|')
      .slice(1)
      .map(cell => cell.trim());
    if (!/^20\d\d-\d\d-\d\d$/.test(day ?? '')) return [];
    if (day < shiftDay(today, -1) || day > shiftDay(today, days)) return [];
    return /^\W*published\b/i.test(state ?? '') ? [] : [{day, post, state: clip(state ?? '', 220)}];
  });

const isBot = ({author, bot}) => bot === true || /\bbot\b|\[bot\]$/i.test(author ?? '');

/** The open threads of a stored GitHub baseline whose last word is not the maintainer's. */
export const unansweredIn = (github, me) =>
  [
    ...Object.entries(github.items ?? {}).map(([n, t]) => ({
      ...t,
      n,
      kind: t.isPr ? 'PR' : 'issue'
    })),
    ...Object.entries(github.discussions ?? {})
      .filter(([, t]) => !t.answered)
      .map(([n, t]) => ({...t, n, kind: 'discussion', state: t.closed ? 'closed' : 'open'}))
  ]
    .filter(t => t.state === 'open' && !isBot(t) && t.author !== me && t.lastComment?.author !== me)
    .map(({kind, n, author, title, updatedAt, htmlUrl, url}) => ({
      kind,
      n,
      author,
      title,
      day: (updatedAt ?? '').slice(0, 10),
      url: htmlUrl ?? url
    }));

/** A log section's top-level bullets, or its paragraphs when it has none. */
export const bulletsOf = section => {
  const text = (section ?? '').trim();
  if (!text) return [];
  const parts = /^[-*] /m.test(text) ? text.split(/^[-*] /m) : text.split(/\n\s*\n/);
  return parts.map(part => part.trim()).filter(Boolean);
};

const usersOf = packages => {
  const [top] = (packages?.packages ?? [])
    .map(({name, npm}) => ({name, week: npm?.week?.downloads ?? 0}))
    .sort((a, b) => b.week - a.week);
  if (!top?.week) return null;
  const short = new Intl.NumberFormat('en', {notation: 'compact', maximumFractionDigits: 1});
  return `${top.name} ${short.format(top.week)} downloads a week`;
};

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

const waitsLine = waits => {
  if (!waits) return null;
  const parts = [
    waits.reports && plural(waits.reports, 'security report'),
    waits.handoffs && plural(waits.handoffs, 'handoff'),
    waits.threads && plural(waits.threads, 'outside thread'),
    waits.items && plural(waits.items, 'item from another project', 'items from other projects')
  ].filter(Boolean);
  return parts.length
    ? `${parts.join(', ')}, the longest since ${waits.since?.slice(0, 10)}`
    : null;
};

const countsLine = ({inbox, active, backlog, watching}, ready) =>
  [
    inbox && `inbox ${inbox}`,
    active && `active ${active}`,
    `backlog ${backlog}, ${ready} ready`,
    `watching ${watching}`
  ]
    .filter(Boolean)
    .join('; ');

const quoted = titles => titles.map(title => `"${clip(title, 110)}"`).join('; ');

const part = (title, lines) => ['', `## ${title}`, ...(lines.length ? lines : ['None.'])];

/** The digest's text, from what {@link gather} read. */
export const digestOf = ({now, today, collected, projects, posts, unread}) => {
  const others = p => p.working.filter(({mine}) => !mine);
  const isHeld = p => others(p).length > 0;
  const heldMark = p => (isHeld(p) ? ', held' : '');
  const open = projects.filter(p => p.items.length > 0 || p.waits);
  const free = open.filter(p => !isHeld(p));

  const dates = [
    ...posts.map(p => ({day: p.day, line: `the blog's calendar, "${p.post}": ${p.state}`})),
    ...open.flatMap(p =>
      p.items.flatMap(({section, title, text}) =>
        datesIn(`${title}\n${text}`, today).map(({day, said}) => ({
          day,
          line: `${p.project} (${section}${heldMark(p)}), "${clip(title, 90)}": ${said}`
        }))
      )
    )
  ].sort((a, b) => a.day.localeCompare(b.day));

  const fired = open.flatMap(p =>
    p.items
      .map(({section, title, text}) => ({section, title, said: firedIn(text)}))
      .filter(({said}) => said !== null)
      .map(
        ({section, title, said}) =>
          `- ${p.project} (${section}${heldMark(p)}), "${clip(title, 90)}": ${said}`
      )
  );

  const releases = free.flatMap(p =>
    p.items
      .filter(({section}) => section === 'watching')
      .map(({title, text}) => ({title, said: releaseWaitIn(`${title}.\n${text}`)}))
      .filter(({said}) => said !== null)
      .map(({title, said}) => `- ${p.project}, "${clip(title, 90)}": ${said}`)
  );

  const threads = projects
    .flatMap(p => p.unanswered.map(t => ({...t, project: p.project})))
    .sort((a, b) => b.day.localeCompare(a.day));
  const recent = threads.filter(({day}) => day >= shiftDay(today, -THREAD_DAYS));
  const older = threads.length - recent.length;

  const isBare = p => !p.waits && !p.log && !p.counts.inbox && !p.counts.active;
  const headOf = p => [p.users, countsLine(p.counts, p.ready.length)].filter(Boolean).join('; ');
  const titlesIn = (p, name) =>
    quoted(p.items.filter(({section}) => section === name).map(({title}) => title));

  return [
    `# The projects on ${now}`,
    '',
    `${plural(open.length, 'project')} with open work; a live session holds ${open.length - free.length}. GitHub was last collected ${collected.last}, and more than ${STALE_DAYS} days ago for ${collected.stale} of ${collected.count} repositories.`,
    ...(unread
      ? [
          `The text of ${plural(unread, 'open item')} was not read, so a date in it is missing here.`
        ]
      : []),
    ...part(
      'Held by a live session',
      projects.filter(isHeld).map(
        p =>
          `- ${p.project}: ${others(p)
            .map(({holder, since}) => `${holder}, since ${since}`)
            .join('; ')}`
      )
    ),
    ...part(
      `Dates, ${shiftDay(today, -WINDOW_DAYS)} to ${shiftDay(today, WINDOW_DAYS)}`,
      dates.map(({day, line}) => `- ${day}${day > today ? '' : ' (come)'}: ${line}`)
    ),
    ...part('Items whose text says that their wait ended', fired),
    ...part('Free projects’ Watching items that wait on a release', releases),
    ...part('Outside threads whose last word is not the maintainer’s', [
      ...recent.map(
        t =>
          `- ${t.project} ${t.kind} #${t.n} by ${t.author}, ${t.day}: "${clip(t.title, 90)}" ${t.url}`
      ),
      ...(older ? [`- ${older} with no activity in ${THREAD_DAYS} days`] : [])
    ]),
    '',
    '## Free projects',
    ...free
      .filter(p => !isBare(p))
      .flatMap(p => [
        '',
        `### ${p.project}${p.working.length ? ' (this session)' : ''}`,
        headOf(p),
        ...[
          ['Waits', waitsLine(p.waits)],
          ['Plan', p.plans.join(', ')],
          ['Ready first', quoted(p.ready.slice(0, READY_SHOWN))],
          ['Active', titlesIn(p, 'active')],
          ['Inbox', titlesIn(p, 'inbox')]
        ]
          .filter(([, value]) => value)
          .map(([name, value]) => `- ${name}: ${value}`),
        ...(p.log
          ? [
              `- Last log, ${p.log.day}: ${clip(p.log.title, 160)}`,
              ...(p.log.next ? [`  - Next: ${clip(p.log.next, 300)}`] : []),
              ...p.log.open.map(line => `  - Open: ${clip(line, 200)}`)
            ]
          : [])
      ]),
    ...part(
      'Free projects with a queue and no session log',
      free
        .filter(isBare)
        .map(p =>
          [
            `- ${p.project}: ${headOf(p)}`,
            ...p.ready.slice(0, 1).map(t => `first ${quoted([t])}`)
          ].join('; ')
        )
    ),
    ''
  ].join('\n');
};

const PAGE = 100;

/** Everything the digest shows, read through `read`, which answers a route's JSON or its text. */
export const gather = async ({read, plugin, today, session, localTime}) => {
  const {listAll, readyIn, itemResource, pool} = plugin;
  const everyNote = async filter => {
    const pageAt = offset =>
      read(
        `/sections?status=active&sort=filePath&order=asc&limit=${PAGE}&offset=${offset}&${filter}`
      );
    const {items: first, total} = await pageAt(0);
    const offsets = [];
    for (let at = PAGE; at < total; at += PAGE) offsets.push(at);
    const rest = await pool(offsets.map(at => () => pageAt(at)));
    return [...first, ...rest.flatMap(page => page.items)];
  };
  const [list, items, leases, fleet, calendar, planNotes, itemNotes] = await Promise.all([
    read('/projects'),
    listAll(),
    read('/leases?prefix=item:'),
    read('/fleet/status?runs=0'),
    read(`/notes/${CALENDAR}`),
    everyNote('filePrefix=projects/&pathWords=plans&fields=filePath'),
    everyNote('type=queue-item&fields=filePath,body')
  ]);

  const textOf = new Map(itemNotes.map(({filePath, body}) => [filePath, body]));
  const takenBy = new Map(leases.items.map(({resource, holder}) => [resource, holder]));
  const itemsOf = Map.groupBy(
    items.map(item => ({
      ...item,
      text: textOf.get(item.path) ?? '',
      takenBy: takenBy.get(itemResource(item.project, item.path))
    })),
    ({project}) => project
  );

  // A split plan is a folder of pieces, read whole by the name of the note it was split from.
  const plans = new Set(
    planNotes.flatMap(
      ({filePath}) =>
        /^projects\/[^/]+\/plans\/(?!archive\/)[^/]+/.exec(filePath)?.[0].replace(/\.md$/, '') ?? []
    )
  );
  const plansOf = Map.groupBy(plans, plan => plan.split('/')[1]);

  const baselines = new Map(fleet.baselines.map(b => [b.project, b]));
  const github = fleet.baselines.flatMap(b => b.github ?? []);
  const me = github.find(({ghUser}) => ghUser)?.ghUser;
  const collectedAt = github.map(g => localTime(g.collectedAt)).sort();
  const staleBefore = shiftDay(today, -STALE_DAYS);

  // The calendar's open piece; the others hold published posts.
  const pieces = calendar.files.filter(name => name.startsWith('calendar-from-'));
  const tables = await pool(pieces.map(name => () => read(`/notes/${CALENDAR}${name}`, 'text')));

  const projects = await pool(
    list.items.map(p => async () => {
      const own = itemsOf.get(p.project) ?? [];
      const ownPlans = plansOf.get(p.project) ?? [];
      const [overview, ...planTexts] =
        own.length || p.waits
          ? await Promise.all([
              read(`/projects/${encodeURIComponent(p.project)}/overview`),
              ...ownPlans.map(plan => read(`/notes/${plan}.md`, 'text'))
            ])
          : [];
      const [log] = overview?.sessions ?? [];
      const baseline = baselines.get(p.project);
      return {
        project: p.project,
        counts: p.counts,
        waits: p.waits,
        working: p.working.map(({holder, since}) => ({
          holder,
          since: localTime(since),
          mine: holder === session
        })),
        items: own,
        plans: ownPlans,
        ready: readyIn(own, planTexts),
        users: usersOf(baseline?.packages),
        unanswered: baseline?.github ? unansweredIn(baseline.github, me) : [],
        log: log && {
          // A log kept from before the session records has a day alone.
          day: log.at.length > 10 ? localTime(log.at).slice(0, 10) : log.at,
          title: log.title,
          next: bulletsOf(log.next).join(' '),
          open: bulletsOf(log.open)
        }
      };
    })
  );

  return {
    today,
    collected: {
      count: collectedAt.length,
      stale: collectedAt.filter(at => at < staleBefore).length,
      last: collectedAt.at(-1)
    },
    unread: items.filter(({path}) => !textOf.has(path)).length,
    projects,
    posts: tables.flatMap(table => postsIn(table, today))
  };
};

// Swedish writes a date and a time the way the digest does: 2026-12-29 11:40.
const localTime = at =>
  at ? new Date(at).toLocaleString('sv-SE', {dateStyle: 'short', timeStyle: 'short'}) : 'never';

const main = async () => {
  const {conn, problem} = await pcConnection();
  if (!conn) throw new Error(problem);
  const [{request}, {listAll}, {readyIn}, {itemResource}, {pool}, {holderOf, sessionOf}] =
    await Promise.all(
      ['http', 'queue', 'digest', 'lease', 'pool', 'common'].map(name =>
        pluginModule(`lib/${name}.mjs`)
      )
    );
  const api = (route, options = {}) => request(conn, route, options);
  const read = async (route, as = 'json') => {
    const answer = await api(route);
    if (!isOk(answer)) throw new Error(`GET ${route}: ${statusOf(answer)}`);
    return as === 'text' ? answer.text : JSON.parse(answer.text);
  };
  const id = sessionOf();
  const now = localTime(Date.now());
  const facts = await gather({
    read,
    plugin: {listAll: () => listAll(api), readyIn, itemResource, pool},
    today: now.slice(0, 10),
    session: id ? holderOf(id) : null,
    localTime
  });
  process.stdout.write(digestOf({...facts, now}));
};

if (import.meta.main) {
  try {
    await main();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
