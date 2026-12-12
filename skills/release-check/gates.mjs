// The scripts a release must pass, in the order they run. release-digest.mjs lists a project's, and
// release-prep's run-gates.mjs runs them.

const GATES = ['test', 'test:bun', 'test:deno', 'test:browser', 'ts-check', 'js-check', 'lint'];

export const gatesOf = pkg => GATES.filter(name => pkg.scripts?.[name]);
