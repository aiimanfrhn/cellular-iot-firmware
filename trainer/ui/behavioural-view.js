/* ---------------------------------------------------------------------------
 * Behavioural questions (behavioural.js). Each question opens to what the
 * interviewer is checking, tips and pitfalls, and four boxes for the
 * learner's own story in STAR form, saved as they type:
 *   saved.stories[id] = { situation, task, action, result, practised }
 * What the learner types is only ever set as a textarea's value, never as
 * HTML.
 * ------------------------------------------------------------------------- */
import { BEHAVIOURAL, BEHAVIOURAL_INTRO, STAR } from '../behavioural.js';
import { $, persist, saved } from './store.js';

const story = (id) => saved.stories[id] || {};
const written = (id) => STAR.filter((part) => (story(id)[part.key] || '').trim()).length;
const prepared = (id) => written(id) === STAR.length;

function update(id, field, value) {
  const s = { ...story(id), [field]: value };
  if (!STAR.some((part) => (s[part.key] || '').trim()) && !s.practised) delete saved.stories[id];
  else saved.stories[id] = s;
  persist();
  renderBehaviouralProgress();
}

function statusText(id) {
  const n = written(id);
  if (story(id).practised) return '✓ Practised out loud';
  if (n === STAR.length) return 'Story written · practise it out loud';
  return n ? `${n} of ${STAR.length} parts written` : 'Not started';
}

function questionCard(q) {
  const details = document.createElement('details');
  details.className = 'story';
  details.dataset.story = q.id;
  details.innerHTML = `<summary><span class="story-question"></span><small class="story-status"></small></summary>
    <div class="story-body">
      <p class="story-why"><b>What they are checking:</b> ${q.why}</p>
      <div class="story-advice">
        <div><h4>Tips</h4><ul>${q.tips.map((t) => `<li>${t}</li>`).join('')}</ul></div>
        <div><h4>Avoid</h4><ul>${q.pitfalls.map((t) => `<li>${t}</li>`).join('')}</ul></div>
      </div>
      <div class="story-star"></div>
      <label class="story-practised"><input type="checkbox"> I have practised this answer out loud, in about 2 minutes</label>
    </div>`;
  details.querySelector('.story-question').textContent = q.question;
  const star = details.querySelector('.story-star');
  STAR.forEach((part) => {
    const id = `story-${q.id}-${part.key}`;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.innerHTML = '<b></b> <span></span>';
    label.querySelector('b').textContent = part.label;
    label.querySelector('span').textContent = part.prompt;
    const box = document.createElement('textarea');
    box.id = id;
    box.rows = 3;
    box.value = story(q.id)[part.key] || '';
    box.addEventListener('input', () => {
      update(q.id, part.key, box.value);
      details.querySelector('.story-status').textContent = statusText(q.id);
    });
    star.append(label, box);
  });
  const practised = details.querySelector('.story-practised input');
  practised.checked = !!story(q.id).practised;
  practised.addEventListener('change', () => {
    update(q.id, 'practised', practised.checked);
    details.querySelector('.story-status').textContent = statusText(q.id);
  });
  details.querySelector('.story-status').textContent = statusText(q.id);
  return details;
}

export function buildBehavioural() {
  $('behavioural-intro').innerHTML = BEHAVIOURAL_INTRO;
  const groups = [...new Set(BEHAVIOURAL.map((q) => q.group))];
  $('behavioural-groups').replaceChildren(...groups.map((group) => {
    const section = document.createElement('section');
    section.className = 'story-group';
    const heading = document.createElement('h3');
    heading.textContent = group;
    section.append(heading, ...BEHAVIOURAL.filter((q) => q.group === group).map(questionCard));
    return section;
  }));
  renderBehaviouralProgress();
}

export function renderBehaviouralProgress() {
  const ready = BEHAVIOURAL.filter((q) => prepared(q.id)).length;
  const practised = BEHAVIOURAL.filter((q) => story(q.id).practised).length;
  $('behavioural-progress').textContent = `${ready} of ${BEHAVIOURAL.length} stories written · ${practised} practised out loud. Your notes stay in this browser and are included in Export progress.`;
  $('behavioural-button-meta').textContent = ready || practised ? `${ready} of ${BEHAVIOURAL.length} stories written` : `${BEHAVIOURAL.length} questions, answered in STAR form`;
}

export const BEHAVIOURAL_COUNT = BEHAVIOURAL.length;
