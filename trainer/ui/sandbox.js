/* ---------------------------------------------------------------------------
 * The C sandbox: its starter, its buttons and share links. Running the code
 * goes through the same compiler as the problems (app.js).
 * ------------------------------------------------------------------------- */
import { $, app, downloadFile, persist, saved } from './store.js';
import { SHARE_PREFIX, decodeShare, encodeShare } from './share.js';

export const SANDBOX_FILE = 'sandbox.c';
export const SANDBOX_STARTER = `#include <stdio.h>
#include <stdint.h>

/* A scratch pad: write any C here and select Run. */
int main(void)
{
    uint32_t reg = 0x12345678u;
    printf("reg = 0x%08X, low byte = 0x%02X\\n", (unsigned)reg, (unsigned)(reg & 0xFFu));
    printf("sizeof(int) = %zu, sizeof(void *) = %zu\\n", sizeof(int), sizeof(void *));
    return 0;
}
`;

const sandboxHint = (text) => { $('sandbox-hint').textContent = text; };

/* editor is the sandbox's code editor; run compiles and runs it; clearOutput
   hides the output panel. */
export function initSandbox({ editor, run, clearOutput }) {
  editor.value = saved.sandbox ?? SANDBOX_STARTER;
  editor.addEventListener('input', () => { saved.sandbox = editor.value; persist(); });
  $('sandbox-run').addEventListener('click', run);
  $('sandbox-download').addEventListener('click', () => downloadFile(editor.value, SANDBOX_FILE));
  $('sandbox-reset').addEventListener('click', () => {
    if (editor.value !== SANDBOX_STARTER && !confirm('Replace your sandbox code with the example? Download it first if you want to keep it.')) return;
    editor.value = SANDBOX_STARTER;
    delete saved.sandbox;
    persist();
    clearOutput();
  });

  $('sandbox-share').addEventListener('click', async () => {
    try {
      const url = `${location.href.split('#')[0]}${SHARE_PREFIX}${await encodeShare(editor.value, $('sandbox-stdin').value)}`;
      try { await navigator.clipboard.writeText(url); sandboxHint('Link copied. Anyone who opens it sees this code and input.'); }
      catch (_) { window.prompt('Copy this link:', url); }
    } catch (error) {
      sandboxHint(`Could not make a link: ${error.message}`);
    }
  });

  /* Opening a shared link shows its code without saving it, so the learner's
     own draft is kept until they edit the shared code. */
  async function openSharedLink() {
    if (!location.hash.startsWith(SHARE_PREFIX)) return;
    try {
      const { code, input } = await decodeShare(location.hash.slice(SHARE_PREFIX.length));
      editor.value = code;
      $('sandbox-stdin').value = input;
      clearOutput();
      app.showView('sandbox');
      sandboxHint('Opened code from a shared link. Editing it replaces your saved sandbox draft.');
    } catch (_) {
      app.showView('sandbox');
      sandboxHint('That share link is damaged or incomplete, so your own sandbox code is shown.');
    }
    history.replaceState(null, '', location.href.split('#')[0]);
  }
  window.addEventListener('hashchange', openSharedLink);
  return openSharedLink;
}
