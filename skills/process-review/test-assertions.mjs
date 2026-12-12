// What counts as a test and as an existing assertion changed: one home for `/release-check` and
// `/process-review`. The spellings come from a survey of the fleet's test lines (D55).

export const TEST_PLACES = ['tests', 'test', 'ts-test', 'ts-tests', '__tests__'];

export const TEST_PATHS = [
  ...TEST_PLACES.map(place => `:(glob)**/${place}/**`),
  ':(glob)**/*.test.*'
];

const TEST_PATH = new RegExp(`(?:^|/)(?:${TEST_PLACES.join('|')})/|\\.test\\.[^/]+$`);

export const isTestPath = path => TEST_PATH.test(path);

// A test by its own name, where `isTestPath` also takes what stands beside the tests.
const TEST_NAME = /(?:^|\/)tests?[-_.][^/]*$|[-_.](?:test|spec)\.[^/.]+$/i;

export const isTestName = path => TEST_NAME.test(path);

const ASSERTION =
  /^(?:await\s+|return\s+)?(?:t\.(?!test\b|comment\b|plan\b|skip\b|skipTest\b|end\b|todo\b|diagnostic\b)\w+\(|assert(?:\.\w+)?\(|expect\(|eval\(\s*(?:\w+\.)?TEST\b)/;

const same = text => text.trim().replace(/\s+/g, ' ');

/**
 * A diff's lines, each `{added, file, text}`, less the pairs of a removed and an added line with one
 * text: a line that only moved or was reindented. Each text comes back with its spaces normalized.
 */
export const unmovedLines = lines => {
  const opposite = {true: new Map(), false: new Map()};
  const read = lines.map(line => ({...line, text: same(line.text)}));
  for (const {added, text} of read)
    opposite[!added].set(text, (opposite[!added].get(text) ?? 0) + 1);
  return read.filter(({added, text}) => {
    const left = opposite[added].get(text) ?? 0;
    if (left) opposite[added].set(text, left - 1);
    return !left;
  });
};

/**
 * Of a diff's unmoved test lines: the existing assertions removed or rewritten, and how many
 * assertions were added.
 */
export const assertionChanges = lines => {
  const assertions = unmovedLines(lines).filter(({text}) => ASSERTION.test(text));
  return {
    rewritten: assertions.filter(({added}) => !added).map(({file, text}) => ({file, text})),
    added: assertions.filter(({added}) => added).length
  };
};
