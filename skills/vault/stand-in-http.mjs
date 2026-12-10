// A stand-in for the Program Clerk plugin's `scripts/lib/http.mjs`, which the script tests copy
// into their stand-in plugin folder: `request`'s contract (a string body as text, another as
// JSON; an answer of {status, text, headers}) without its waits, so a test meets its own server.

export const request = async (
  conn,
  path,
  {method = 'GET', body, contentType, headers: extra = {}} = {}
) => {
  const headers = {...extra, authorization: `Bearer ${conn.key}`};
  let payload;
  if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    headers['content-type'] =
      contentType ?? (typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json');
  }
  const response = await fetch(conn.base + path, {method, headers, body: payload});
  return {status: response.status, text: await response.text(), headers: response.headers};
};
