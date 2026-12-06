/* Automatic cloud backup, no sign-in. app.js owns the page and keeps all
   progress in localStorage; this module only copies it to Supabase.

   - Each browser makes a random backup code once and keeps it in
     localStorage. The code is the only key to the backup: the database
     stores a SHA-256 hash of it, and the table is reachable only through the
     trainer_backup_save / trainer_backup_load functions in
     supabase-schema.sql, so nobody can list or read other backups.
   - Every few seconds, and when the page is hidden, the progress is uploaded
     if it changed since the last upload. The upload uses the same shape as
     Export progress: { app, format, exportedAt, progress, theme }.
   - Restore asks for a code from another device, replaces this browser's
     progress with that backup and from then on backs up to the same code. */

const url = import.meta.env.VITE_SUPABASE_URL || '';
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';
const STORAGE_KEY = 'embedded-c-trainer-week1-v1';   // app.js progress
const THEME_KEY = 'embedded-c-trainer-theme';
const CODE_KEY = 'embedded-c-trainer-backup-code';
const LAST_KEY = 'embedded-c-trainer-backup-last';    // { hash, at } of the last upload
const BACKUP_APP = 'embedded-c-trainer';
const CHECK_EVERY_MS = 5000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  // no 0/O or 1/I

const read = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (_) { return false; } };

/* 24 characters from a 32-letter alphabet: 120 random bits. */
function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const chars = [...bytes].map((b) => ALPHABET[b % 32]).join('');
  return chars.match(/.{4}/g).join('-');
}
const normalise = (value) => value.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') || '';

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function ago(iso) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

const root = document.querySelector('.progress-card');
if (root) {
  const panel = document.createElement('section');
  panel.className = 'cloud-card';
  panel.innerHTML = `
    <div class="cloud-heading"><div><span class="eyebrow">AUTO BACKUP</span><h2>Cloud backup</h2></div><span id="cloud-state">Loading…</span></div>
    <p class="cloud-copy">Your progress is backed up automatically. To move it to another device, enter this backup code there. Keep it private: anyone with the code can load your progress.</p>
    <div class="cloud-code-row"><code id="cloud-code" class="cloud-code"></code><button id="cloud-copy" type="button">Copy</button></div>
    <form id="cloud-restore-form" class="cloud-form"><label for="cloud-restore-code">Restore from another device</label><input id="cloud-restore-code" type="text" autocomplete="off" spellcheck="false" required placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"><button type="submit">Restore backup</button></form>
    <p id="cloud-message" class="cloud-message" aria-live="polite"></p>`;
  root.insertAdjacentElement('afterend', panel);

  const $ = (id) => document.getElementById(id);
  const state = (text) => { $('cloud-state').textContent = text; };
  const message = (value, error = false) => { $('cloud-message').textContent = value; $('cloud-message').classList.toggle('error', error); };

  let code = read(CODE_KEY);
  if (!code || normalise(code).length !== 29) { code = newCode(); write(CODE_KEY, code); }
  $('cloud-code').textContent = code;

  $('cloud-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(code); message('Backup code copied.'); }
    catch (_) { message('Could not copy; select the code and copy it by hand.', true); }
  });

  if (!url || !key) {
    state('Not configured');
    $('cloud-restore-form').classList.add('hidden');
    message('Cloud backup needs the Supabase environment variables. Progress still saves in this browser.');
  } else {
    /* The Supabase library loads only when backup is configured, in its own file. */
    let db = null;
    const ready = import('@supabase/supabase-js').then(({ createClient }) => {
      db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    });
    let busy = false;
    let lastAt = null;
    try { lastAt = JSON.parse(read(LAST_KEY) || '{}').at || null; } catch (_) {}

    const showSaved = () => state(lastAt ? `Saved ${ago(lastAt)}` : 'Not saved yet');

    async function backup() {
      if (!db) return;
      if (busy || !navigator.onLine) { if (!navigator.onLine) state('Offline'); return; }
      const progressText = read(STORAGE_KEY);
      if (!progressText) { showSaved(); return; }   // nothing practised yet
      const theme = read(THEME_KEY) || 'system';
      const hash = await sha256(code + '\n' + progressText + '\n' + theme);
      let last = {};
      try { last = JSON.parse(read(LAST_KEY) || '{}'); } catch (_) {}
      if (last.hash === hash) { showSaved(); return; }
      let progress;
      try { progress = JSON.parse(progressText); } catch (_) { return; }
      busy = true;
      state('Saving…');
      const exportedAt = new Date().toISOString();
      const { error } = await db.rpc('trainer_backup_save', {
        p_code: code, p_data: { app: BACKUP_APP, format: 1, exportedAt, progress, theme },
      });
      busy = false;
      if (error) { state('Not saved'); message('Cloud backup failed: ' + error.message, true); return; }
      lastAt = exportedAt;
      write(LAST_KEY, JSON.stringify({ hash, at: exportedAt }));
      if ($('cloud-message').classList.contains('error')) message('');
      showSaved();
    }

    $('cloud-restore-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const wanted = normalise($('cloud-restore-code').value);
      if (wanted.length !== 29) { message('A backup code has 24 letters and digits, like ABCD-EFGH-JKLM-NPQR-STUV-WXYZ.', true); return; }
      if (wanted === code) { message('That is this browser\'s own code; its progress is already backed up there.'); return; }
      message('Looking up the backup…');
      await ready;
      const { data, error } = await db.rpc('trainer_backup_load', { p_code: wanted });
      if (error) { message('Could not load the backup: ' + error.message, true); return; }
      const row = Array.isArray(data) ? data[0] : data;
      const backup = row?.data;
      if (!backup || backup.app !== BACKUP_APP || typeof backup.progress !== 'object' || !backup.progress) {
        message('No backup was found for that code. Check it and try again.', true);
        return;
      }
      const when = new Date(row.updated_at || backup.exportedAt).toLocaleString();
      if (!confirm(`Replace the progress in this browser with the backup saved ${when}? What is here now will be lost; use Export progress first if you want to keep it.`)) { message(''); return; }
      const ok = write(STORAGE_KEY, JSON.stringify(backup.progress))
        && (!['system', 'light', 'dark'].includes(backup.theme) || write(THEME_KEY, backup.theme))
        && write(CODE_KEY, wanted);
      if (!ok) { message('This browser would not save the backup. Check that site storage is allowed.', true); return; }
      /* The restored copy is already in the cloud; don't upload it straight back. */
      const theme = read(THEME_KEY) || 'system';
      write(LAST_KEY, JSON.stringify({ hash: await sha256(wanted + '\n' + read(STORAGE_KEY) + '\n' + theme), at: row.updated_at || backup.exportedAt }));
      location.reload();
    });

    showSaved();
    ready.then(backup);
    setInterval(backup, CHECK_EVERY_MS);
    setInterval(() => { if (!busy && navigator.onLine) showSaved(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') backup(); });
    window.addEventListener('online', backup);
    window.addEventListener('offline', () => state('Offline'));
  }
}
