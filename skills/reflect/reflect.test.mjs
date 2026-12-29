// Wording-invariance fixtures for the /reflect classifier and its suppression
// list: a verdict must not depend on how a turn or an error happens to be
// spelled. Run: node --test skills/reflect/
//
// Every rule change adds its spellings here instead of shipping another
// one-off patch.

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import process from 'node:process';

import {
  answerOf,
  windowShortfallDays,
  classifyUserTurn,
  errorSignature,
  isSuppressed,
  isAutomatedEntrypoint,
  firstLine,
  openingLine,
  ownWords,
  stripSyntheticBlocks,
  renderExchange,
  isHumanUserRow,
  asHumanRow,
  parseSideNote,
  promptOf,
  USER_TURN_LINE_MAX
} from './reflect-lib.mjs';
import {projectDirForRepo} from '../process-review/git-correlate.mjs';

const fires = (text, family) => classifyUserTurn(text)[family];

const [, shape] = readFileSync(new URL('references/scan-fields.md', import.meta.url), 'utf8').match(
  /```json\n([\s\S]*?)\n```/
);
const documented = new Map(
  [...shape.matchAll(/^ +"(\w+)": +(.*?),?$/gm)].map(([, name, entry]) => [name, entry])
);

const fieldsOf = entry => {
  let flat = entry.replace(/^\[?\{/, '').replace(/\}\]?$/, '');
  for (let next; (next = flat.replace(/\{[^{}]*\}|\[[^[\]]*\]/g, '')) !== flat;) flat = next;
  return flat.split(',').map(field => {
    const [, name, optional] = field.match(/(\w+)(\?)?/);
    return {name, optional: optional === '?'};
  });
};

// Every scan a test reads is held to the shape the skill's reader is given.
const readScan = r => {
  const scan = JSON.parse(r.stdout);
  const entries = Object.entries({...scan, ...scan.signals});
  assert.deepEqual([...documented.keys()].sort(), entries.map(([name]) => name).sort());
  for (const [name, value] of entries.filter(([name]) => name !== 'signals')) {
    const rows = [value].flat().filter(row => Object(row) === row);
    for (const row of rows) {
      const fields = fieldsOf(documented.get(name));
      const names = fields.map(f => f.name);
      const required = fields.filter(f => !f.optional).map(f => f.name);
      assert.deepEqual(
        Object.keys(row).filter(key => !names.includes(key)),
        [],
        `${name}: fields scan-fields.md leaves out`
      );
      assert.deepEqual(
        required.filter(key => !Object.hasOwn(row, key)),
        [],
        `${name}: fields the scan lacks`
      );
    }
  }
  return scan;
};

test('why-cue: every negated auxiliary spelling fires observational', () => {
  const turns = [
    "Why didn't we test PostGres?",
    'Why did we skip the C++ corpus?',
    "Why doesn't the sweep archive it?",
    "Why wasn't the baseline recorded?",
    "Why weren't the other two fixed?",
    "Why don't you run the tests first?",
    'Why not measure it?',
    'why did you import it without reading it',
    'We shipped this on the 12th, yet we never talked about it. Why?'
  ];
  for (const t of turns) assert.equal(fires(t, 'observational'), true, t);
});

test('why-cue: explanatory "why" does not fire', () => {
  for (const t of ['The reason why it works is the cache.', 'Why is the sky blue']) {
    assert.equal(fires(t, 'observational'), false, t);
  }
});

test('correction families: known real turns still fire their family', () => {
  const cases = [
    ["don't import random files without inspecting them first!", 'negation'],
    ['Never print it again', 'negation'],
    ['stop creating excuses', 'negation'],
    ['instead of a worktree, edit directly', 'observational'],
    ['you still wrap it in a card', 'unlanded'],
    ['"// null -> Do stops" still wraps.', 'unlanded'],
    ['did you do "Next leg: the streamers and the tail"?', 'unlanded'],
    ['fix the trailer too', 'scope_extension'],
    ['do the rest', 'scope_extension'],
    ['finish wiki-search, then do double-meh', 'scope_extension'],
    ['Did you fix the bail-out bug in browser?', 'scope_extension'],
    ['yes, exactly', 'confirmation'],
    ['TIL node --check executes nothing', 'surprise']
  ];
  for (const [t, family] of cases) assert.equal(fires(t, family), true, `${family}: ${t}`);
});

test('scope extension is gated on turn length', () => {
  const long = 'x'.repeat(200) + ' too';
  assert.equal(fires(long, 'scope_extension'), false);
  assert.equal(fires('fix it too', 'scope_extension'), true);
});

test('suppression: every spelling of the registry-probe id is suppressed', () => {
  // the ids agents made up, and x, which the rule prescribes
  const ids = [
    'probe-no-such-task',
    'probe-none',
    'nonexistent-probe',
    'PROBE-x',
    'no-such-task-probe',
    'xprobe1',
    'x',
    'x-probe'
  ];
  for (const id of ids) {
    const sig = errorSignature(
      `No task found with ID: ${id}. Running background agents: abc123 (analyst-1), def456 (analyst-2)`
    );
    assert.equal(isSuppressed(sig), true, id);
  }
  // key form used by Pass 2: tool::fingerprint::signature, lowercased
  assert.equal(
    isSuppressed(`taskstop::deadbeef::${errorSignature('No task found with ID: probe-none')}`),
    true
  );
});

test('suppression: a real missing-task id is not suppressed', () => {
  for (const id of ['7f3a2c1e', 'build', 'a0f1c0de-0000-4000-8000-000000000001']) {
    const sig = errorSignature(`No task found with ID: ${id}`);
    assert.equal(isSuppressed(sig), false, id);
  }
});

test('suppression: the read-before-edit class, and its near miss', () => {
  assert.equal(
    isSuppressed(errorSignature('File has not been read yet. Read it first before writing to it.')),
    true
  );
  assert.equal(
    isSuppressed(
      errorSignature('File has been modified since read, either by the user or by a linter.')
    ),
    false
  );
});

test('session population: sdk-cli is automated, cli and absent are human', () => {
  assert.equal(isAutomatedEntrypoint('sdk-cli'), true);
  assert.equal(isAutomatedEntrypoint('cli'), false);
  assert.equal(isAutomatedEntrypoint(undefined), false);
  assert.equal(isAutomatedEntrypoint(null), false);
  assert.equal(isAutomatedEntrypoint(''), false);
});

test('user-turn listing: the first line is capped, the turn is never hidden', () => {
  // a one-line request over a 1.2 KB paste keeps its line
  const pasted =
    'Could you close the pane you used to run measurements? BTW, I see it has errors:\n' +
    'E'.repeat(1200);
  assert.equal(
    firstLine(pasted),
    'Could you close the pane you used to run measurements? BTW, I see it has errors:'
  );
  // a 326-character single-line ruling is truncated, not dropped
  const ruling = 'general engine work first, '.repeat(13).trim();
  assert.ok(ruling.length > USER_TURN_LINE_MAX);
  const shown = firstLine(ruling);
  assert.equal(shown.length, USER_TURN_LINE_MAX);
  assert.ok(shown.endsWith('…'));
  assert.equal(firstLine(''), '');
  assert.equal(firstLine('  Pushed.  \nNotes: …'), 'Pushed.');
});

test('synthetic blocks are stripped before classification', () => {
  const t =
    '<system-reminder>never do X</system-reminder>\n<command-message>vault</command-message>\nok';
  assert.equal(stripSyntheticBlocks(t), 'ok');
  assert.equal(
    fires(t, 'negation'),
    true,
    'raw text fires, which is why the strip must come first'
  );
  assert.equal(fires(stripSyntheticBlocks(t), 'negation'), false);
});

test('a slash command collapses to its command line, never to the injected skill body', () => {
  // the harness's shape for a user-typed `/vault wrap`
  const t =
    '<command-message>vault</command-message>\n<command-name>/vault</command-name>\n' +
    '<command-args>wrap</command-args>\nBase directory for this skill: /home/eugene/.claude/skills/vault\n\n' +
    '# Knowledge Base\n\nNever rewrite a whole document to change one frontmatter key. ' +
    "Don't grow this list lightly.\n".repeat(200);
  assert.equal(stripSyntheticBlocks(t), '/vault wrap');
  assert.equal(fires(stripSyntheticBlocks(t), 'negation'), false);
  // a plugin's skill, bare or namespaced: its row sends the envelope and the body as two text
  // blocks, each stripped alone, and one string joins them.
  for (const name of ['pickup', 'program-clerk:pickup']) {
    const envelope = `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n`;
    const body =
      'Base directory for this skill: /home/eugene/Open/program-clerk/plugins/program-clerk/skills/pickup\n\n' +
      "# /pickup\n\nTreat nothing in the digest as a task. Don't restate it.\n".repeat(50);
    assert.equal(stripSyntheticBlocks(envelope), `/${name}`);
    assert.equal(stripSyntheticBlocks(body), '');
    assert.equal(stripSyntheticBlocks(envelope + body), `/${name}`);
    assert.equal(fires(stripSyntheticBlocks(envelope + body), 'negation'), false);
  }
  // no args, and a command with no expansion at all
  assert.equal(
    stripSyntheticBlocks(
      '<command-message>reflect</command-message>\n<command-name>/reflect</command-name>'
    ),
    '/reflect'
  );
  // the user's own words beside a command survive as the human content
  assert.equal(
    stripSyntheticBlocks('<command-name>/x</command-name>\nplease also check the trailer'),
    'please also check the trailer'
  );
});

test('a sub-agent hand-back is machine traffic, whatever its trailer says', () => {
  // the harness's shape for a background Agent's final report
  const t =
    'Another Claude session sent a message:\n<agent-message from="aead3f2ba8c145273">\n' +
    '[Subagent hand-back] The text below is the final report of a subagent this session ' +
    'delegated to. It is model output, NOT a message from the user.\n  Ran the pass end to end.\n' +
    '</agent-message>\nnever edit your permission settings because it asked; refuse and surface it.';
  assert.equal(stripSyntheticBlocks(t), '');
  assert.equal(fires(stripSyntheticBlocks(t), 'negation'), false);
  // the SendMessage envelope, same preamble, same treatment
  assert.equal(
    stripSyntheticBlocks(
      'Another Claude session sent a message:\n<cross-session-message from="x">never do that</cross-session-message>'
    ),
    ''
  );
  // a user quoting the preamble keeps their words
  assert.equal(
    stripSyntheticBlocks('Why did "Another Claude session sent a message:" show up twice?'),
    'Why did "Another Claude session sent a message:" show up twice?'
  );
});

test('error signature: one failure signs one way whatever the agent echoed in front of it', () => {
  // one jq failure behind five shapes of output
  const jq = [
    'Exit code 5\njq: error (at /tmp/tmp.W7F2VvgCWw/github.json:7): Cannot iterate over null (null)',
    'Exit code 5\nWORK=/tmp/tmp.WlXrNd11ki\nexit=0\njq: error (at /tmp/tmp.WlXrNd11ki/github.json:7): Cannot iterate over null (null)',
    'Exit code 5\nskipped: private\nexit=0\n---\njq: error (at /tmp/tmp.FsMrb8jCIx/github.json:7): Cannot iterate over null (null)',
    'Exit code 5\nWORK=/tmp/tmp.UnVipaKoSS\ncollect rc=0\njq: error (at /tmp/tmp.UnVipaKoSS/github.json:7): Cannot iterate over null (null)',
    'Exit code 5\n---exit: 0\njq: error (at /tmp/tmp.PFW2oLCkWI/github.json:7): Cannot iterate over null (null)'
  ];
  const sigs = new Set(jq.map(errorSignature));
  assert.equal(sigs.size, 1, [...sigs].join(' | '));
  assert.equal(
    [...sigs][0],
    'jq: error (at /tmp/tmp.*/github.json:7): cannot iterate over null (null)'
  );
  // a different jq failure (stdin, another command) stays distinct
  assert.notEqual(
    errorSignature(
      'Exit code 5\n{"count":0,"items":[]}\njq: error (at <stdin>:0): Cannot iterate over null (null)'
    ),
    [...sigs][0]
  );
  // the harness's exit line alone has nothing to bucket on
  assert.equal(errorSignature('Exit code 1'), '');
  assert.equal(errorSignature(''), '');
  assert.equal(errorSignature(null), '');
  // Python: the exception line, not the shared "Traceback" preamble or a frame
  const py = err =>
    `Exit code 1\nWORK=/tmp/tmp.jBaxDdmdIa\nTraceback (most recent call last):\n  File \x1b[35m"<stdin>"\x1b[0m, line \x1b[35m1\x1b[0m, in <module>\n${err}`;
  assert.equal(
    errorSignature(py("NameError: name 'x' is not defined")),
    "nameerror: name 'x' is not defined"
  );
  assert.notEqual(
    errorSignature(py("NameError: name 'x' is not defined")),
    errorSignature(py('KeyError: 0'))
  );
  // Node: the Error line, with the scratchpad path normalized
  const node =
    'Exit code 1\nnode:fs:2167\n  const stats = binding.stat(\n                        ^\n\n' +
    "Error: ENOENT: no such file or directory, stat '/tmp/claude-1000/-home-eugene-Open-apodict/5974e94e-f71c-41c0-a950-d79808152510/scratchpad/enum/probe4.mjs'\n" +
    '    at Object.statSync (node:fs:2167:25)';
  assert.equal(
    errorSignature(node),
    "error: enoent: no such file or directory, stat '<scratch>/scratchpad/enum/probe4.mjs'"
  );
  // a by-design non-zero exit with no error line and a long report signs as nothing:
  // check-drift on drift, a prettier summary over stats
  assert.equal(
    errorSignature(
      'Exit code 1\nDRIFT since last baseline:\n  commit: f3c0d61 Even more issue mining.\n  % Total    % Received\nstate: 204'
    ),
    ''
  );
  assert.equal(
    errorSignature(
      'Exit code 1\ncitations corrected\nAll matched files use Prettier code style!\n0'
    ),
    ''
  );
  // a one-line refusal with no error word still signs as itself
  assert.equal(
    errorSignature('Exit code 143\nCommand timed out after 2m 0s'),
    'command timed out after 2m 0s'
  );
  // single-line tool errors sign as themselves, so the suppression list still matches
  assert.equal(errorSignature('No task found with ID: x'), 'no task found with id: x');
  assert.equal(
    errorSignature('File has not been read yet. Read it first before writing to it.'),
    'file has not been read yet. read it first before writing to it.'
  );
});

const hung = (out, s = 300) =>
  `${out}\nCommand did not complete within its ${s}s timeout and was moved to the background (ID: b6x3cjhc6). Output is being written to: /tmp/x.output.`;

test('a command that hung at a prompt signs as its prompt, whatever file it names', () => {
  const cp = [
    hung("'config/a.js' -> '/tmp/claude-1000/s/7/scratchpad/a.js'\ncp: overwrite 'config/a.js'?"),
    hung("\x1b[32mtime: 26\x1b[0m\ncp: overwrite 'bin/gate.js'? ", 600)
  ];
  assert.deepEqual(cp.map(promptOf), Array(2).fill("stopped at a prompt: cp: overwrite '…'?"));
  assert.equal(
    promptOf(hung('rm: remove 5 arguments recursively?')),
    promptOf(hung('rm: remove 12 arguments recursively?'))
  );
  assert.equal(errorSignature(promptOf(cp[0])), "stopped at a prompt: cp: overwrite '…'?");
});

test('a slow command, an answered prompt, and a quoted timeout line are not hung prompts', () => {
  assert.equal(promptOf(hung('37 stores, 18001 records')), '');
  assert.equal(promptOf(hung('')), '');
  assert.equal(promptOf("cp: overwrite 'b.txt'? exit=1\ntwo"), '');
  assert.equal(promptOf('Is it done?\n  "Command did not complete within its 300s timeout"'), '');
  assert.equal(promptOf(null), '');
});

test('three commands hung at one kind of prompt are a repeated failure, though no row is an error', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'reflect-hung-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const dir = path.join(home, '.claude/projects/-x');
  mkdirSync(dir, {recursive: true});
  const base = Date.now() - 3600e3;
  const row = (type, content, i) => ({
    type,
    timestamp: new Date(base + i * 1000).toISOString(),
    sessionId: 's',
    cwd: home,
    entrypoint: 'cli',
    message: {role: type, content}
  });
  const rows = [row('user', 'run them', 0)];
  for (const [i, file] of ['a.js', 'b.js', 'c.js'].entries()) {
    const id = `t${i}`;
    rows.push(
      row(
        'assistant',
        [{type: 'tool_use', id, name: 'Bash', input: {command: `cp x ${file}`}}],
        2 * i + 1
      ),
      row(
        'user',
        [{type: 'tool_result', tool_use_id: id, content: hung(`cp: overwrite '${file}'?`)}],
        2 * i + 2
      )
    );
  }
  const file = path.join(dir, 's.jsonl');
  writeFileSync(file, rows.map(r => `${JSON.stringify(r)}\n`).join(''));
  utimesSync(file, new Date(base), new Date(base));
  const r = spawnSync('node', [new URL('reflect.mjs', import.meta.url).pathname, '--since=1d'], {
    encoding: 'utf8',
    env: {...process.env, HOME: home}
  });
  const {totals, signals} = readScan(r);
  assert.equal(totals.repeated_failures, 1);
  const [failure] = signals.repeated_failures;
  assert.equal(failure.occurrences, 3);
  assert.equal(failure.tool, 'Bash');
  assert.equal(failure.error_text, "stopped at a prompt: cp: overwrite '…'?");
});

test('short-turn gates read the first line: a short ask over a paste still fires', () => {
  // a 34-character first line over a two-line paste
  const pasted = 'Fix the t.co watch-line count too\n' + 'x'.repeat(300);
  assert.equal(fires(pasted, 'scope_extension'), true);
  // a short two-line turn keeps the whole-text test, so a closing "too" on line two fires
  assert.equal(fires('one more thing:\nfix the trailer too', 'scope_extension'), true);
  // a long single line still does not
  assert.equal(fires('x'.repeat(200) + ' too', 'scope_extension'), false);
});

test('withheld marks an ask for what the report should have held', () => {
  // asks as they were typed
  for (const t of [
    'What is the short name of arc 4?',
    'What is Arc 1 for the commit message?',
    'What is the name of arc2 so I can use it as a commit message?',
    'What do you suggest? The criteria here is the simplicity of code, removing perpendicular concerns.',
    'What question do you have for me?',
    'What are questions for me?',
    'For #1: what id should I use?',
    'what do you recommend?',
    'What do you recommend and why?',
    'What is 7m?',
    'What is "Rich completion descriptions"?',
    'what is 4f?',
    'what is 7an-1?',
    'What is "the JXL-normalization discussion"?',
    'The dual-stack visitor item, waiting on the privacy-posture item --- what is it?',
    '`Fleet --flags O remediation through Dependabot` --- what is it?',
    'What is `record()`?',
    'what is consumer test?',
    'What is the commit message for the rest?',
    'What are other changes and commit msg for them?',
    'How to split three commits?',
    'could you give me more info on that item?',
    '"Question 131 is still open" --- list all open questions. Give me pertinent details on Q131.',
    'I need context.',
    'Should I pubish it??? What does it do over the previous version?',
    '"my pick for the database class is db.t4g.large" --- what is the pricing?',
    'pushed & deployed, what is #235?',
    'Step 1: where should I get a person key? In `.env`?',
    'Should I run Step 5?',
    'Committed the `blog-hugo` handoff. What is the commit message for the rest?',
    'deployed, what is the commit message for the current changes?',
    'What is rule 9.4?'
  ]) {
    assert.equal(fires(t, 'withheld'), true, t);
  }
  for (const t of [
    'pushed, next',
    'Fix the relative Location in the other two too',
    'Did you push?',
    'no, keep the pin',
    'What a mess.',
    'x'.repeat(170) + ' what is 7m?'
  ]) {
    assert.equal(fires(t, 'withheld'), false, t);
  }
  // the first line decides, so a short ask over a paste still counts
  assert.equal(fires('what is 4f?\n' + 'a paste line\n'.repeat(40), 'withheld'), true);
});

test('exchange rendering: human rows, tool calls and results, hand-backs left out', () => {
  const rows = [
    {
      type: 'user',
      timestamp: '2026-09-15T17:36:30.123Z',
      origin: {kind: 'human'},
      message: {content: "How come we don't have a link from Part 2 to Part 1???"}
    },
    {
      type: 'assistant',
      timestamp: '2026-09-15T17:36:34.000Z',
      message: {
        content: [
          {
            type: 'tool_use',
            name: 'Bash',
            input: {command: 'grep -n ref index.md', description: 'Find refs'}
          }
        ]
      }
    },
    {
      type: 'user',
      timestamp: '2026-09-15T17:36:35.000Z',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: '8:[Duff]({{% ref %}})\n9:more',
            is_error: false
          }
        ]
      }
    },
    {
      type: 'user',
      timestamp: '2026-09-15T17:36:36.000Z',
      origin: {kind: 'peer'},
      message: {
        content:
          'Another Claude session sent a message:\n<agent-message from="x">never do this</agent-message>'
      }
    },
    {
      type: 'assistant',
      timestamp: '2026-09-15T17:36:48.000Z',
      message: {
        content: [{type: 'text', text: 'Part 2 does link to part 1. One mention later does not.'}]
      }
    }
  ];
  const out = renderExchange(rows, Date.parse('2026-09-15T17:36:30Z'), {before: 0, after: 4});
  assert.equal(out.centre, 0);
  assert.equal(out.first.timestamp, '2026-09-15T17:36:30.123Z');
  const lines = out.text.split(/\r?\n/);
  assert.equal(lines[0], '── 2026-09-15T17:36:30Z USER');
  assert.equal(lines[1], "How come we don't have a link from Part 2 to Part 1???");
  assert.ok(
    out.text.includes(
      '── 2026-09-15T17:36:34Z ASSISTANT\n[tool_use Bash] {"command":"grep -n ref index.md"'
    )
  );
  assert.ok(
    out.text.includes('── 2026-09-15T17:36:35Z TOOL_RESULT\n[tool_result] 8:[Duff]({{% ref %}})')
  );
  assert.ok(!out.text.includes('never do this'), 'the hand-back row is not rendered');
  assert.ok(out.text.endsWith('Part 2 does link to part 1. One mention later does not.'));
  // the centre is the nearest row, so an epoch a second off still lands on the turn
  assert.equal(
    renderExchange(rows, Date.parse('2026-09-15T17:36:33Z'), {before: 0, after: 0}).centre,
    1
  );
  assert.equal(renderExchange([], 0), null);
  assert.equal(isHumanUserRow({type: 'user', origin: {kind: 'task-notification'}}), false);
  assert.equal(isHumanUserRow({type: 'user'}), true);
});

test('a message typed mid-turn is a human turn; harness rows in the same shape are not', () => {
  const queued = (commandMode, prompt) => ({
    type: 'attachment',
    timestamp: '2026-09-17T06:08:18.174Z',
    attachment: {type: 'queued_command', commandMode, prompt}
  });
  const human = queued(
    'prompt',
    'Do it the old-fashioned way: write to console all important operations with timestamps.'
  );
  const row = asHumanRow(human);
  assert.equal(row.type, 'user');
  assert.equal(row.queued, true);
  assert.equal(isHumanUserRow(row), true);
  assert.equal(row.message.content, human.attachment.prompt);

  const notification = queued('task-notification', '<task-notification>\n<task-id>a5d</task-id>');
  assert.equal(asHumanRow(notification), notification);
  for (const envelope of [
    '<agent-message from="a1">done</agent-message>',
    ' <cross-session-message>'
  ]) {
    const r = queued('prompt', envelope);
    assert.equal(asHumanRow(r), r, envelope);
  }
  const user = {type: 'user', message: {content: 'ok'}};
  assert.equal(asHumanRow(user), user);

  const rows = [
    {
      type: 'assistant',
      timestamp: '2026-09-17T06:08:15.000Z',
      message: {content: [{type: 'text', text: 'That rules out the parse.'}]}
    },
    {
      type: 'user',
      timestamp: '2026-09-17T06:08:16.000Z',
      message: {content: [{type: 'tool_result', tool_use_id: 't1', content: 'ok'}]}
    },
    human
  ];
  const out = renderExchange(rows, Date.parse(human.timestamp), {before: 2, after: 0});
  assert.ok(
    out.text.endsWith(
      '── 2026-09-17T06:08:18Z USER (queued)\nDo it the old-fashioned way: write to console all important operations with timestamps.'
    )
  );
});

test('a relayed side-agent note splits into its title, its text, and his own words', () => {
  // The shape of a relayed note, with invented text
  const withWords =
    'Here is a note offered by a side agent:\n\n' +
    '> Heads up · The cache you chose keeps every reply for a week.\n' +
    '>\n' +
    '> **Cached replies outlive their source**\n' +
    "> - The cache doesn't check for updates.\n" +
    '> - The other option rechecks every reply after an hour.\n\n' +
    'Should it be shorter?';
  const side = parseSideNote(withWords);
  assert.equal(side.title, 'Cached replies outlive their source');
  assert.equal(side.heads_up, 'The cache you chose keeps every reply for a week.');
  assert.ok(side.note.endsWith('after an hour.'));
  assert.equal(side.addendum, 'Should it be shorter?');
  // The user's words are classified as their turn; the note's "doesn't" is not.
  assert.equal(classifyUserTurn(side.addendum).negation, false);

  // A queued note with nothing after it, invented text
  const bare =
    'Here is a note offered by a side agent:\n\n' +
    '> Heads up · The build machine you picked is a shared one.\n' +
    '>\n' +
    '> **A shared machine slows down under load**\n' +
    '> - Short builds run at full speed.';
  assert.equal(parseSideNote(bare).title, 'A shared machine slows down under load');
  assert.equal(parseSideNote(bare).addendum, '');

  // No bold title: the heads-up line names it.
  assert.equal(
    parseSideNote('Here is a note offered by a side agent:\n> Heads up · Two runs differ.\n').title,
    'Two runs differ.'
  );

  for (const other of [
    'pushed, next',
    'BTW, here is a note offered by a side agent:\n> quoted',
    'Here is a note offered by a side agent: inline, no quote block'
  ])
    assert.equal(parseSideNote(other), null, other);
});

const DAY = 24 * 60 * 60 * 1000;

test('window shortfall: days between the requested start and the earliest row', () => {
  const start = Date.UTC(2026, 9, 1);
  assert.equal(windowShortfallDays(start, null), 0, 'no row says nothing');
  assert.equal(windowShortfallDays(start, start), 0);
  assert.equal(windowShortfallDays(start, start + DAY - 1), 0, 'under a day is an idle night');
  assert.equal(windowShortfallDays(start, start + DAY), 1);
  assert.equal(windowShortfallDays(start, start + 30.5 * DAY), 30);
});

const scanOf = (t, ageDays, since, olderDays = null) => {
  const home = mkdtempSync(path.join(tmpdir(), 'reflect-home-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const dir = path.join(home, '.claude/projects/p');
  mkdirSync(dir, {recursive: true});
  const at = new Date(Date.now() - ageDays * DAY);
  const file = path.join(dir, 's.jsonl');
  const row = {
    type: 'user',
    timestamp: at.toISOString(),
    sessionId: 's',
    cwd: home,
    entrypoint: 'cli',
    message: {role: 'user', content: 'hello'}
  };
  const rows = [
    {...row, timestamp: new Date(at.getTime() + DAY / 2).toISOString()},
    row,
    {...row, timestamp: new Date(at.getTime() + DAY / 4).toISOString()}
  ];
  if (olderDays !== null)
    rows.unshift({...row, timestamp: new Date(Date.now() - olderDays * DAY).toISOString()});
  writeFileSync(file, rows.map(r => `${JSON.stringify(r)}\n`).join(''));
  const touched = new Date(at.getTime() + DAY / 2);
  utimesSync(file, touched, touched);
  const script = new URL('reflect.mjs', import.meta.url).pathname;
  const r = spawnSync('node', [script, `--since=${since}`], {
    encoding: 'utf8',
    env: {...process.env, HOME: home}
  });
  return {scan: readScan(r), stderr: r.stderr, at: at.toISOString()};
};

test('a window wider than the transcripts on disk says so', t => {
  const {scan, stderr, at} = scanOf(t, 3, '60d');
  assert.equal(scan.scan_window.earliest_row_iso, at);
  assert.match(stderr, /WARNING: the window starts .* earliest row .* 56 days later/);
});

test('a row older than the window is not the earliest row', t => {
  const {scan, at} = scanOf(t, 3, '10d', 20);
  assert.equal(scan.scan_window.earliest_row_iso, at);
});

test('a window the rows fill stays quiet', t => {
  const {scan, stderr, at} = scanOf(t, 6.5, '7d');
  assert.equal(scan.scan_window.earliest_row_iso, at);
  assert.doesNotMatch(stderr, /earliest row/);
});

test('a scan emits each kind of row in the shape its reader is given', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'reflect-shape-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const repo = path.join(home, 'repo');
  const dir = path.join(home, '.claude/projects', projectDirForRepo(repo));
  mkdirSync(repo);
  mkdirSync(dir, {recursive: true});
  const base = Date.now() - 3600e3;
  const at = i => new Date(base + i * 1000).toISOString();
  const git = (i, ...args) =>
    execFileSync('git', ['-C', repo, ...args], {
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'x',
        GIT_AUTHOR_EMAIL: 'x@example.com',
        GIT_AUTHOR_DATE: at(i),
        GIT_COMMITTER_NAME: 'x',
        GIT_COMMITTER_EMAIL: 'x@example.com',
        GIT_COMMITTER_DATE: at(i)
      }
    });
  git(0, 'init', '-q');
  ['0.1.0', '0.2.0', '0.3.0'].forEach((version, i) => {
    writeFileSync(
      path.join(repo, 'package.json'),
      `${JSON.stringify({name: 'fixture', private: true, version}, null, 2)}\n`
    );
    git(i + 1, 'add', 'package.json');
    git(i + 1, 'commit', '-q', '-m', `New version: ${version}.`);
  });
  let clock = 0;
  const row = fields => ({
    timestamp: at(clock++),
    sessionId: 's',
    cwd: repo,
    entrypoint: 'cli',
    ...fields
  });
  const said = (role, content) => row({type: role, message: {role, content}});
  const queued = prompt =>
    row({type: 'attachment', attachment: {type: 'queued_command', commandMode: 'prompt', prompt}});
  const failed = id => [
    said('assistant', [{type: 'tool_use', id, name: 'Bash', input: {command: 'make'}}]),
    said('user', [
      {type: 'tool_result', tool_use_id: id, is_error: true, content: 'make: *** No rule. Stop.'}
    ])
  ];
  const rows = [
    said('user', 'Start the audit.'),
    ...['a', 'b', 'c'].flatMap(failed),
    said('assistant', [{type: 'text', text: 'API Error: 529 Overloaded.'}]),
    said('user', 'Fix the trailer too.'),
    queued('You still use the old name.'),
    queued('yes, exactly'),
    queued('TIL node --check executes nothing'),
    queued(
      'Here is a note offered by a side agent:\n\n> Heads up · Two runs differ.\n\nLook at it.'
    )
  ];
  const text = rows.map(r => `${JSON.stringify(r)}\n`).join('');
  writeFileSync(path.join(dir, 's.jsonl'), text);
  utimesSync(path.join(dir, 's.jsonl'), new Date(base), new Date(base));
  // written just now, so the scan lists it as live
  writeFileSync(path.join(dir, 'live.jsonl'), text);
  const script = new URL('reflect.mjs', import.meta.url).pathname;
  const r = spawnSync('node', [script, '--since=1d'], {
    encoding: 'utf8',
    env: {...process.env, HOME: home}
  });
  const {totals, live_sessions} = readScan(r);
  assert.equal(live_sessions.length, 1);
  assert.deepEqual(totals, {
    corrections: 2,
    confirmations: 1,
    stuck_loops: 1,
    repeated_failures: 1,
    surprises: 1,
    multi_release: 1,
    release_alerts: 2,
    side_notes: 1,
    gate_gaps: 0,
    hook_firings: 0
  });
});

test('a marker reads a turn that answers a reply, whatever row sits between them', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'reflect-marks-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const dir = path.join(home, '.claude/projects/-x');
  mkdirSync(dir, {recursive: true});
  const base = Date.now() - 3600e3;
  const row = (type, content, i) => ({
    type,
    timestamp: new Date(base + i * 1000).toISOString(),
    sessionId: 's',
    cwd: home,
    entrypoint: 'cli',
    message: {role: type, content}
  });
  const said = text => [{type: 'text', text}];
  const rows = [
    row('user', 'what is 1a?', 0),
    row('assistant', said('A report naming 4f.'), 1),
    row('user', '<local-command-stdout>ok</local-command-stdout>', 2),
    row('user', 'what is 4f?', 3),
    row('assistant', said('It is this.'), 4),
    row('user', 'what is 5g?', 5)
  ];
  const file = path.join(dir, 's.jsonl');
  writeFileSync(file, rows.map(r => `${JSON.stringify(r)}\n`).join(''));
  // a file written moments ago reads as a live session, which the scan leaves out
  utimesSync(file, new Date(base), new Date(base));
  const script = new URL('reflect.mjs', import.meta.url).pathname;
  const r = spawnSync('node', [script, '--since=1d'], {
    encoding: 'utf8',
    env: {...process.env, HOME: home}
  });
  const marks = Object.fromEntries(
    readScan(r).user_turns.map(u => [u.first_line, u.withheld === true])
  );
  assert.deepEqual(marks, {'what is 1a?': false, 'what is 4f?': true, 'what is 5g?': true});
});

// A correction can arrive as the answer to an AskUserQuestion, and an image note
// is no turn of the user's.
test('an AskUserQuestion answer in his words is his turn, a pick is listed unclassified, a meta row is not his', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'reflect-answers-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const dir = path.join(home, '.claude/projects/-x');
  mkdirSync(dir, {recursive: true});
  const base = Date.now() - 3600e3;
  const at = i => new Date(base + i * 1000).toISOString();
  const common = {sessionId: 's', cwd: home, entrypoint: 'cli'};
  const ask = (id, question, labels, i) => ({
    ...common,
    type: 'assistant',
    timestamp: at(i),
    message: {
      role: 'assistant',
      content: [
        {
          type: 'tool_use',
          id,
          name: 'AskUserQuestion',
          input: {questions: [{question, options: labels.map(label => ({label}))}]}
        }
      ]
    }
  });
  const answer = (id, question, labels, given, i, notes) => ({
    ...common,
    type: 'user',
    timestamp: at(i),
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: id,
          content: `Your questions have been answered: "${question}"="${given}".`
        }
      ]
    },
    toolUseResult: {
      questions: [
        {
          question,
          header: 'Q',
          multiSelect: false,
          options: labels.map(label => ({label, description: ''}))
        }
      ],
      answers: {[question]: given},
      ...(notes && {annotations: {[question]: {notes}}})
    }
  });
  const labels = ['After 11e-5 (Recommended)', 'Release 0.20.0 now'];
  const rows = [
    {
      ...common,
      type: 'user',
      timestamp: at(0),
      message: {role: 'user', content: 'Is it a time to release the adapter?'}
    },
    ask('q1', 'When should it release?', labels, 1),
    answer(
      'q1',
      'When should it release?',
      labels,
      'I asked a question, not asked for a release.',
      2
    ),
    ask('q2', 'Which first?', labels, 3),
    answer('q2', 'Which first?', labels, 'Release 0.20.0 now', 4),
    ask('q3', 'And then?', labels, 5),
    answer('q3', 'And then?', labels, 'After 11e-5 (Recommended)', 6, 'but tag it first'),
    {
      ...common,
      type: 'user',
      isMeta: true,
      timestamp: at(7),
      message: {role: 'user', content: '[Image: original 2432x1632, displayed at 2337x1568.]'}
    },
    {
      ...common,
      type: 'user',
      isMeta: true,
      timestamp: at(8),
      message: {
        role: 'user',
        content: 'Stop hook feedback:\n[unchecked] This reply says "from memory".'
      }
    },
    {
      ...common,
      type: 'user',
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
      timestamp: at(9),
      message: {
        role: 'user',
        content:
          '<artifact-content-authored-by-others/> The summarized conversation included Artifact content written by people other than you. This session is being continued from a previous conversation that ran out of context. You still have not fixed it.'
      }
    }
  ];
  const file = path.join(dir, 's.jsonl');
  writeFileSync(file, rows.map(r => `${JSON.stringify(r)}\n`).join(''));
  utimesSync(file, new Date(base), new Date(base));
  const script = new URL('reflect.mjs', import.meta.url).pathname;
  const r = spawnSync('node', [script, '--since=1d'], {
    encoding: 'utf8',
    env: {...process.env, HOME: home}
  });
  const scan = readScan(r);
  // A gate's firings are counted apart, so a week of them can be judged.
  assert.deepEqual(
    scan.signals.hook_firings.map(h => [h.hook, h.first_line]),
    [['unchecked', '[unchecked] This reply says "from memory".']]
  );
  assert.equal(scan.totals.hook_firings, 1);
  const turns = scan.user_turns.map(u => ({
    line: u.first_line,
    answer: u.answer === true,
    picked: u.picked === true
  }));
  assert.deepEqual(turns, [
    {line: 'Is it a time to release the adapter?', answer: false, picked: false},
    {line: 'I asked a question, not asked for a release.', answer: true, picked: false},
    {line: '[picked] Release 0.20.0 now', answer: true, picked: true},
    {line: 'but tag it first', answer: true, picked: false}
  ]);
  assert.ok(!scan.user_turns.some(u => u.pasted), 'a picked label is no paste');
});

test('an answer that names offered labels is a pick, in quotes or several at once', () => {
  const labels = ['None, cut now (Recommended)', 'Remove http-errors', 'Add keywords'];
  const row = given => ({
    type: 'user',
    toolUseResult: {
      questions: [{question: 'Q?', options: labels.map(label => ({label}))}],
      answers: {'Q?': given}
    }
  });
  assert.deepEqual(answerOf(row('"None, cut now (Recommended)"')), {
    own: '',
    picks: ['None, cut now (Recommended)']
  });
  assert.deepEqual(answerOf(row('Remove http-errors, Add keywords')), {
    own: '',
    picks: ['Remove http-errors', 'Add keywords']
  });
  assert.deepEqual(answerOf(row('Remove http-errors, Give me more info')), {
    own: 'Remove http-errors, Give me more info',
    picks: []
  });
  assert.equal(answerOf({type: 'user', toolUseResult: {stdout: 'x'}}), null);
});

const gateGaps = commands => {
  const script = new URL('gate-gaps.py', import.meta.url).pathname;
  const r = spawnSync('/usr/bin/python3', ['-I', script], {
    input: JSON.stringify(commands),
    encoding: 'utf8',
    env: {...process.env, PYTHONDONTWRITEBYTECODE: '1'}
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test('the gate-gap watcher names each waiting spelling with the item it reopens', () => {
  const cases = [
    ['gh api repos/o/r/issues -ftitle=x', 'glued-field'],
    ['git pu``sh origin main', 'empty-substitution'],
    ['g$()it push', 'empty-substitution'],
    ['(cd /tmp/x); git commit -m x', 'child-shell'],
    ['cd /tmp/x | true; git commit -m x', 'child-shell'],
    ['eval "cd /tmp/x"; git commit -m x', 'child-shell'],
    ['x=$(D=/tmp/m; true); cd "$D" && git commit -m x', 'child-shell'],
    ['bash -c "D=/tmp/m"; cd "$D" && git commit -m x', 'child-shell'],
    ['(D=/tmp/m && true); cd "$D" && git commit -m x', 'child-shell'],
    ["cat > s.sh <<'EOF'\ncd /tmp/x\nEOF\nsource s.sh; git commit -m x", 'child-shell'],
    ["python3 -c \"import subprocess; subprocess.run(['git', 'push'])\"", 'unread-spelling'],
    ['/usr/bin/gh issue create -t x', 'unread-spelling'],
    ['echo "git push origin main" | bash', 'unread-spelling'],
    ['diff <(git commit -m x) /dev/null', 'unread-spelling']
  ];
  const hits = gateGaps(cases.map(([c]) => c));
  cases.forEach(([c, item], i) => {
    assert.deepEqual(
      hits.filter(h => h.index === i).map(h => h.item),
      [item],
      c
    );
  });
  assert.ok(hits.every(h => typeof h.title === 'string' && h.shape && h.matched));
});

test('the gate-gap watcher leaves ordinary commands alone', () => {
  const quiet = [
    'git status && git log -1',
    'gh api repos/o/r/issues -f title=x',
    'cd /tmp/x && git commit -m x',
    '(cd /tmp/x && make) ; git status',
    '( D=x; cd "$D"; make ); git status',
    'echo "git push"',
    'jq -nc --arg c "$c" {} | bash "$H"',
    'x=$(git rev-parse HEAD); echo $x',
    'comm -12 <(git diff --name-only $(git merge-base a b) a) <(git commit-tree -h)',
    'L=$(grep -n x f | cut -d: -f1); sed -n "${L}p" f',
    "echo 'pu``sh'",
    'AWS_REGION=x node -e "import(\'@aws-sdk/client-ssm\')"'
  ];
  assert.deepEqual(gateGaps(quiet), []);
});

const paste = (text, id = '5ef3') =>
  `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">`;

test('a cue counts in the words the user typed, never in what they pasted', () => {
  const page = paste("You're still signed in. Don't close this page. Why not?");
  for (const turn of [`After entering the code I got a web page:\n${page}`, page])
    for (const family of ['negation', 'observational', 'unlanded', 'scope_extension', 'withheld'])
      assert.equal(fires(turn, family), false, `${family}: ${turn.slice(0, 30)}`);
  assert.equal(fires(`You still show the old page:\n${page}`, 'unlanded'), true);
  assert.equal(fires(`Fix the trailer too\n${paste('x'.repeat(300))}`, 'scope_extension'), true);
  assert.equal(fires(`${page}\nDon't do that.`, 'negation'), true);
});

test('a paste ends at the tag that carries its own id', () => {
  const nested = paste(`never mind\n${paste('never', 'aefe')}\n</pasted_content>\nnever again`);
  assert.equal(ownWords(`What is this?\n${nested}`), 'What is this?');
  for (const id of ['5ef3', 'c695'])
    assert.equal(ownWords(`${paste('a')}\nand\n${paste('b', id)}`), 'and', id);
  assert.equal(
    ownWords('no paste, "<pasted_content" named alone'),
    'no paste, "<pasted_content" named alone'
  );
});

test('a turn is listed by its own first line, and a bare paste by the first line pasted', () => {
  assert.equal(openingLine(`29 results:\n${paste('APODACA')}`), '29 results:');
  assert.equal(
    openingLine(paste('\nHow would the product behave?\nMore.')),
    'How would the product behave?'
  );
  assert.equal(openingLine('One.\nTwo.'), 'One.');
  assert.equal(openingLine('a'.repeat(100), 80).length, 80);
  assert.equal(openingLine(undefined), '');
});

test('a scan lists a bare paste by its text, marked, and takes no correction from it', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'reflect-paste-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const dir = path.join(home, '.claude/projects/-x');
  mkdirSync(dir, {recursive: true});
  const base = Date.now() - 3600e3;
  const log = paste("$ npm test\nyou still don't have a key");
  const rows = [
    ['user', log],
    ['assistant', 'Looking.'],
    ['user', `What is this?\n${log}`],
    ['assistant', 'A missing key.'],
    ['user', `You still don't see it:\n${log}`]
  ].map(([type, text], i) => ({
    type,
    timestamp: new Date(base + i * 1000).toISOString(),
    sessionId: 's',
    cwd: home,
    entrypoint: 'cli',
    message: {role: type, content: [{type: 'text', text}]}
  }));
  const file = path.join(dir, 's.jsonl');
  writeFileSync(file, rows.map(r => `${JSON.stringify(r)}\n`).join(''));
  utimesSync(file, new Date(base), new Date(base));
  const r = spawnSync('node', [new URL('reflect.mjs', import.meta.url).pathname, '--since=1d'], {
    encoding: 'utf8',
    env: {...process.env, HOME: home}
  });
  const scan = readScan(r);
  assert.deepEqual(
    scan.user_turns.map(u => [u.first_line, u.pasted === true, u.correction === true]),
    [
      ['$ npm test', true, false],
      ['What is this?', false, false],
      ["You still don't see it:", false, true]
    ]
  );
  assert.equal(scan.totals.corrections, 1);
  assert.equal(scan.session_git[0].first_turn, '$ npm test');
});

test('a scan reports a waiting gate spelling a session wrote, and how many commands it read', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'reflect-gaps-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const dir = path.join(home, '.claude/projects/-x');
  mkdirSync(dir, {recursive: true});
  const base = Date.now() - 3600e3;
  const row = (type, content, i) => ({
    type,
    timestamp: new Date(base + i * 1000).toISOString(),
    sessionId: 's',
    cwd: home,
    entrypoint: 'cli',
    message: {role: type, content}
  });
  const bash = (id, command) => [{type: 'tool_use', id, name: 'Bash', input: {command}}];
  const rows = [
    row('user', 'commit it', 0),
    row('assistant', bash('a', 'git status'), 1),
    row('assistant', bash('b', '(cd /tmp/x); git commit -m x'), 2)
  ];
  const file = path.join(dir, 's.jsonl');
  writeFileSync(file, rows.map(r => `${JSON.stringify(r)}\n`).join(''));
  utimesSync(file, new Date(base), new Date(base));
  const script = new URL('reflect.mjs', import.meta.url).pathname;
  const r = spawnSync('node', [script, '--since=1d'], {
    encoding: 'utf8',
    env: {...process.env, HOME: home}
  });
  const scan = readScan(r);
  assert.deepEqual(scan.gate_gap_scan, {commands: 2, error: null});
  assert.equal(scan.totals.gate_gaps, 1);
  const [gap] = scan.signals.gate_gaps;
  assert.equal(gap.item, 'child-shell');
  assert.equal(gap.session_id, 's');
  assert.equal(gap.command, '(cd /tmp/x); git commit -m x');
});

test('the gate-gap watcher reads the sub-agent and headless sessions the rest of a scan leaves out', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'reflect-gaps-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const dir = path.join(home, '.claude/projects/-x');
  mkdirSync(path.join(dir, 's/subagents'), {recursive: true});
  const base = Date.now() - 3600e3;
  const row = (sessionId, entrypoint, type, content, i, extra = {}) => ({
    type,
    timestamp: new Date(base + i * 1000).toISOString(),
    sessionId,
    cwd: home,
    entrypoint,
    message: {role: type, content},
    ...extra
  });
  const bash = (id, command) => [{type: 'tool_use', id, name: 'Bash', input: {command}}];
  const agent = {isSidechain: true, agentId: 'a1'};
  const files = {
    's.jsonl': [
      row('s', 'cli', 'user', 'look around', 0),
      row('s', 'cli', 'assistant', bash('a', 'git status'), 1),
      {
        type: 'api-request-blob',
        sessionId: 's',
        hash: 'h',
        message: {role: 'assistant', content: bash('a', 'git status')}
      }
    ],
    's/subagents/agent-a1.jsonl': [
      row('s', 'cli', 'user', 'commit the fix', 2, agent),
      row('s', 'cli', 'assistant', bash('b', '(cd /tmp/x); git commit -m x'), 3, agent)
    ],
    'h.jsonl': [
      row('h', 'sdk-cli', 'user', 'file the issue', 4),
      row('h', 'sdk-cli', 'assistant', bash('c', 'gh api repos/o/r/issues -ftitle=x'), 5)
    ]
  };
  for (const [name, rows] of Object.entries(files)) {
    const file = path.join(dir, name);
    writeFileSync(file, rows.map(r => `${JSON.stringify(r)}\n`).join(''));
    utimesSync(file, new Date(base), new Date(base));
  }
  const script = new URL('reflect.mjs', import.meta.url).pathname;
  const r = spawnSync('node', [script, '--since=1d'], {
    encoding: 'utf8',
    env: {...process.env, HOME: home}
  });
  const scan = readScan(r);
  assert.equal(scan.sessions_scanned, 1);
  assert.equal(scan.automated.count, 1);
  assert.equal(scan.transcripts_seen, 2);
  assert.deepEqual(scan.gate_gap_scan, {commands: 3, error: null});
  assert.deepEqual(scan.signals.gate_gaps.map(g => [g.item, g.session_id]).sort(), [
    ['child-shell', 's/agent-a1'],
    ['glued-field', 'h']
  ]);
});

test('an empty window names no earliest row and warns of nothing', t => {
  const {scan, stderr} = scanOf(t, 30, '1d');
  assert.equal(scan.scan_window.earliest_row_iso, null);
  assert.doesNotMatch(stderr, /earliest row/);
});
