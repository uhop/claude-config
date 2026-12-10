// The installed Program Clerk plugin's connection: its key file first, which the plugin renews
// weekly, then PROGRAM_CLERK_KEY, whose copy a renewal leaves behind.

import process from 'node:process';
import {pluginModule} from './program-clerk-plugin.mjs';

/** Whether the plugin's `request` answered with a 2xx; it answers null when nothing answered. */
export const isOk = answer => Boolean(answer) && answer.status >= 200 && answer.status < 300;

/** What stands in for a status when nothing answered: a write cut off by a timeout may have landed. */
export const noAnswer = (method = 'GET') =>
  method === 'GET' || method === 'HEAD'
    ? 'no answer from Program Clerk'
    : 'no answer from Program Clerk; the write may have landed, so read it before repeating';

/** An answer's status for a message, or what stood in for one. */
export const statusOf = (answer, method) => (answer ? answer.status : noAnswer(method));

export const vaultSettings = async (env = process.env) => {
  let common;
  try {
    common = await pluginModule('lib/common.mjs');
  } catch (err) {
    return {conn: null, problem: err.message};
  }
  const conn = common.connectionOf(env);
  return conn ? {conn, problem: ''} : {conn: null, problem: common.NO_KEY};
};
