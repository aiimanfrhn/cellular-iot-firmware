/* Problem lists and plan tasks share one button layout: status mark, title
   and subtitle, a badge, and a status for screen readers. */
import { DIFFICULTIES } from './problem-state.js';

export function taskButton(className, title, subtitle, badge, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.innerHTML = '<span class="problem-mark" aria-hidden="true"></span><span class="problem-text"><b></b><small></small></span><span class="problem-level"></span><span class="visually-hidden problem-state"></span>';
  button.querySelector('b').textContent = title;
  button.querySelector('small').textContent = subtitle;
  const level = button.querySelector('.problem-level');
  level.textContent = badge;
  if (DIFFICULTIES.includes(badge)) level.dataset.level = badge;
  button.addEventListener('click', onClick);
  return button;
}

export function setTaskState(button, className, { cls, mark, text }) {
  button.className = `${className} ${cls}`;
  button.querySelector('.problem-mark').textContent = mark;
  button.querySelector('.problem-state').textContent = text;
}
