// The installed Program Clerk plugin's connection: its key file first, which the plugin renews
// weekly, then PROGRAM_CLERK_KEY, whose copy a renewal leaves behind.

import process from 'node:process';
import {pluginModule} from './program-clerk-plugin.mjs';

export const vaultSettings = async (env = process.env) => {
  let common;
  try {
    common = await pluginModule('lib/common.mjs');
  } catch (err) {
    return {base: '', token: '', problem: err.message};
  }
  const conn = common.connectionOf(env);
  if (!conn) return {base: '', token: '', problem: common.NO_KEY};
  return {base: conn.base, token: conn.key, problem: ''};
};
