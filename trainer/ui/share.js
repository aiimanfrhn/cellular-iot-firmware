/* ---------------------------------------------------------------------------
 * Share links carry sandbox code and stdin in the URL hash, deflated and
 * base64url-encoded, so nothing is uploaded: #sandbox=<data>. Plain
 * functions with no DOM, so Node can test them too.
 * ------------------------------------------------------------------------- */
export const SHARE_PREFIX = '#sandbox=';

async function pipeBytes(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function encodeShare(code, input) {
  const packed = await pipeBytes(new TextEncoder().encode(JSON.stringify({ code, input })), new CompressionStream('deflate-raw'));
  let text = '';
  packed.forEach((b) => { text += String.fromCharCode(b); });
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeShare(data) {
  const text = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
  const { code, input } = JSON.parse(new TextDecoder().decode(await pipeBytes(bytes, new DecompressionStream('deflate-raw'))));
  if (typeof code !== 'string') throw new Error('no code in link');
  return { code, input: typeof input === 'string' ? input : '' };
}
