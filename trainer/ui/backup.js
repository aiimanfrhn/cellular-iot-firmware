/* ---------------------------------------------------------------------------
 * Export and import of progress. One JSON file holds everything this browser
 * stores for the trainer: drafts, results, plan ticks, quiz answers, review
 * schedule, hints, mock tests, behavioural notes, sandbox code and theme.
 * ------------------------------------------------------------------------- */
import { $, KEY, downloadFile, saved } from './store.js';
import { THEMES, THEME_KEY, currentTheme } from './theme.js';

const BACKUP_APP = 'embedded-c-trainer';

const backupNote = (text, error = false) => {
  $('backup-note').textContent = text;
  $('backup-note').classList.toggle('error', error);
};

export function initBackup() {
  $('export-button').addEventListener('click', () => {
    const exportedAt = new Date().toISOString();
    const backup = { app: BACKUP_APP, format: 1, exportedAt, progress: saved, theme: currentTheme() };
    downloadFile(JSON.stringify(backup, null, 2), `${BACKUP_APP}-progress-${exportedAt.slice(0, 10)}.json`, 'application/json');
    backupNote('Progress exported. Keep the file somewhere safe; Import from file restores it.');
  });

  $('import-button').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async () => {
    const file = $('import-file').files[0];
    $('import-file').value = '';   // so choosing the same file again still fires change
    if (!file) return;
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch (_) {
      backupNote('That file is not a trainer backup: it is not valid JSON.', true);
      return;
    }
    const progress = backup && backup.app === BACKUP_APP ? backup.progress : null;
    if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
      backupNote('That file is not a trainer backup. Choose a file made with Export progress.', true);
      return;
    }
    const when = backup.exportedAt ? new Date(backup.exportedAt).toLocaleString() : 'an unknown date';
    if (!confirm(`Replace the progress in this browser with the backup from ${when}? What is here now will be lost; export it first if you want to keep it.`)) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(progress));
      if (THEMES.includes(backup.theme)) localStorage.setItem(THEME_KEY, backup.theme);
    } catch (_) {
      backupNote('This browser would not save the backup. Check that site storage is allowed.', true);
      return;
    }
    location.reload();
  });
}
