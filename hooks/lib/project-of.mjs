// The Program Clerk project of the checkout at argv[2], found as the plugin's own session hooks find
// it: the answer kept on this machine, else the server's, by the repository's address. Prints the
// name, or nothing when there is none, so a hook leaves its project's lines out.

import process from 'node:process';
import {pluginModule} from '../../skills/pc-notes/program-clerk-plugin.mjs';

const top = process.argv[2];
const deadline = Date.now() + 1500;
try {
  const [common, checkout, project, http] = await Promise.all(
    ['lib/common.mjs', 'lib/checkout.mjs', 'lib/project.mjs', 'lib/http.mjs'].map(pluginModule)
  );
  const conn = common.connectionOf(process.env);
  if (conn && top) {
    const who = checkout.identityOf(top, deadline);
    const found =
      project.keptProject(conn, who) ??
      (await project.findProject(conn, who, (path, opts) =>
        http.call(conn, path, {...opts, deadline})
      ));
    if (found) process.stdout.write(`${found.name}\n`);
  }
} catch {
  // the hook fails open: no project, so no project lines
}
