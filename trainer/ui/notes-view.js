/* ---------------------------------------------------------------------------
 * The learning guide: one page summarising every area as "remember" and
 * "understand" lists (notes.js), with links into the full guides and quizzes.
 * ------------------------------------------------------------------------- */
import { NOTES, NOTES_INTRO } from '../notes.js';
import { PLAN } from '../plan.js';
import { $, persist, saved } from './store.js';
import { daySetId, setFor } from './quiz-sets.js';
import { openGuide } from './quiz-view.js';

export function buildNotes() {
  $('notes-intro').innerHTML = NOTES_INTRO;
  $('notes-jump').replaceChildren(...NOTES.map((area) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiz-topic notes-jump-link';
    button.textContent = area.title;
    button.addEventListener('click', () => $(`notes-${area.id}`).scrollIntoView({ behavior: 'smooth', block: 'start' }));
    return button;
  }));
  $('notes-areas').replaceChildren(...NOTES.map((area) => {
    const section = document.createElement('section');
    section.className = 'notes-area';
    section.id = `notes-${area.id}`;
    section.innerHTML = `<div class="notes-area-head"><h3></h3><p></p></div>
      <div class="notes-cols">
        <div class="notes-col notes-remember"><h4>What to remember</h4><ul>${area.remember.map((r) => `<li>${r}</li>`).join('')}</ul></div>
        <div class="notes-col notes-understand"><h4>What to understand</h4><ul>${area.understand.map((u) => `<li><b>${u.title}.</b> ${u.body}</li>`).join('')}</ul></div>
      </div>
      <div class="notes-links"><span>Go deeper:</span></div>`;
    section.querySelector('h3').textContent = area.title;
    section.querySelector('.notes-area-head p').textContent = area.summary;
    const links = section.querySelector('.notes-links');
    const link = (label, setId) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text-button';
      button.textContent = label;
      button.addEventListener('click', () => openGuide(setId));
      links.append(button);
    };
    area.topics.forEach((id) => link(`${setFor(id).title} guide and quiz`, id));
    area.days.forEach((n) => link(`Day ${n}: ${PLAN[n - 1].title}`, daySetId(n - 1)));
    return section;
  }));
  document.querySelectorAll('.notes-show').forEach((button) => button.addEventListener('click', () => {
    saved.notesShow = button.dataset.show;
    persist();
    renderNotesFilter();
  }));
  renderNotesFilter();
}

function renderNotesFilter() {
  const show = ['remember', 'understand'].includes(saved.notesShow) ? saved.notesShow : 'all';
  $('notes-panel').dataset.show = show;
  document.querySelectorAll('.notes-show').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.show === show)));
}
