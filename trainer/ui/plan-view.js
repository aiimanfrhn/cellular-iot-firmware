/* ---------------------------------------------------------------------------
 * The 14-day training plan. Each day starts with its study guide and quiz
 * (plan-guide.js), done when every question of that day has been answered
 * correctly. Problem tasks count as done when the problem is solved; study
 * tasks are ticked off by hand and stored in saved.plan under their day and
 * position.
 * ------------------------------------------------------------------------- */
import { PLAN, PLAN_INTRO } from '../plan.js';
import { $, app, persist, saved } from './store.js';
import { EXERCISES, isSolved } from './problem-state.js';
import { daySetId, idsFor, quizCorrect } from './quiz-sets.js';
import { focusQuiz, openTopic } from './quiz-view.js';
import { setTaskState, taskButton } from './task-button.js';

const studyKey = (day, index) => `d${day + 1}-${index}`;
const dayTotal = (day) => 1 + day.problems.length + day.study.length;
const PLAN_TOTAL = PLAN.reduce((n, day) => n + dayTotal(day), 0);
const dayQuizDone = (d) => idsFor(daySetId(d)).every(quizCorrect);

function dayDone(day, d) {
  return (dayQuizDone(d) ? 1 : 0) + day.problems.filter(isSolved).length + day.study.filter((_, i) => saved.plan[studyKey(d, i)]).length;
}

export function openDay(d) {
  openTopic(daySetId(d));
  app.showView('day');
  focusQuiz();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function buildPlan() {
  $('plan-intro').textContent = PLAN_INTRO;
  const firstOpen = PLAN.findIndex((day, d) => dayDone(day, d) < dayTotal(day));
  $('plan-days').replaceChildren(...PLAN.map((day, d) => {
    const li = document.createElement('li');
    const details = document.createElement('details');
    details.className = 'plan-day';
    details.open = d === firstOpen;
    const summary = document.createElement('summary');
    summary.innerHTML = '<span class="plan-day-num"></span><span class="plan-day-title"></span><span class="plan-day-count"></span>';
    summary.querySelector('.plan-day-num').textContent = `Day ${d + 1}`;
    summary.querySelector('.plan-day-title').textContent = day.title;
    const goal = document.createElement('p');
    goal.className = 'plan-goal';
    goal.textContent = day.goal;
    const tasks = document.createElement('ul');
    tasks.className = 'plan-tasks';
    const addTask = (button) => { const item = document.createElement('li'); item.append(button); tasks.append(item); return button; };
    addTask(taskButton('plan-problem plan-guide', 'Study guide and quiz', `Read the notes, then ${idsFor(daySetId(d)).length} questions`, '',
      () => openDay(d))).dataset.day = d;
    day.problems.forEach((id) => {
      const p = EXERCISES[id];
      addTask(taskButton('plan-problem', p.title, `${p.topic} · about ${p.minutes} min`, p.difficulty,
        () => { app.selectExercise(id); window.scrollTo({ top: 0, behavior: 'smooth' }); })).dataset.exercise = id;
    });
    day.study.forEach((text, i) => {
      const item = document.createElement('li');
      const label = document.createElement('label');
      label.className = 'plan-study';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.dataset.key = studyKey(d, i);
      box.addEventListener('change', () => {
        if (box.checked) saved.plan[box.dataset.key] = true;
        else delete saved.plan[box.dataset.key];
        persist();
        renderPlan();
      });
      const span = document.createElement('span');
      span.textContent = text;
      label.append(box, span);
      item.append(label);
      tasks.append(item);
    });
    details.append(summary, goal, tasks);
    li.append(details);
    return li;
  }));
}

export function renderPlan() {
  let done = 0;
  PLAN.forEach((day, d) => {
    const count = dayDone(day, d), total = dayTotal(day);
    done += count;
    const card = $('plan-days').children[d].firstElementChild;
    card.classList.toggle('complete', count === total);
    card.querySelector('.plan-day-count').textContent = count === total ? '✓ Done' : `${count} / ${total}`;
  });
  document.querySelectorAll('.plan-guide').forEach((button) => {
    const ids = idsFor(daySetId(Number(button.dataset.day)));
    const right = ids.filter(quizCorrect).length;
    const complete = right === ids.length, started = ids.some((id) => saved.quiz[id]);
    setTaskState(button, 'plan-problem plan-guide', complete ? { cls: 'solved', mark: '✓', text: 'Done' }
      : { cls: started ? 'attempted' : 'new', mark: started ? '•' : '', text: `${right} of ${ids.length} answered correctly` });
    button.querySelector('.problem-level').textContent = `${right}/${ids.length}`;
  });
  document.querySelectorAll('.plan-problem[data-exercise]').forEach((button) => {
    setTaskState(button, 'plan-problem', app.problemState(button.dataset.exercise));
  });
  document.querySelectorAll('.plan-study input').forEach((box) => { box.checked = !!saved.plan[box.dataset.key]; });
  $('plan-count').textContent = `${done} / ${PLAN_TOTAL}`;
  $('plan-fill').style.width = `${(done / PLAN_TOTAL) * 100}%`;
  $('plan-button-meta').textContent = `${done} of ${PLAN_TOTAL} tasks done`;
}
