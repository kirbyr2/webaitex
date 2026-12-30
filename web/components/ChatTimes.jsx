// The times shown in the chat (update43): under a bubble, between days, and
// the date floating over the messages while the reader scrolls. They are no
// part of the text: not copied, quoted or found.
import { useEffect, useRef, useState } from 'preact/hooks';
import { clockOf, dayOf, dayText, fullTime, tookText, useToday } from '../chattimes.js';
import { bubbleTime, visibleItem } from '../../shared/chattimes.js';

/** At the left end of a bubble's bottom row: when it was sent or finished, and how long the turn took. */
export function BubbleTime({ msg }) {
  const at = bubbleTime(msg);
  if (!at) return null;
  return <time class="msg-time" data-ui dateTime={new Date(at).toISOString()} data-tip={fullTime(at)}>{clockOf(at)}{msg.took != null ? ` · ${tookText(msg.took)}` : ''}</time>;
}

/** For the floating date: the bubble's time ("now" while it is being written). */
export const timeMark = (msg) => (msg.live ? 'now' : bubbleTime(msg) || undefined);

function DayLine({ day }) {
  const today = useToday();
  return <div class="chat-day" data-ui data-day={day}><span>{dayText(day, today)}</span></div>;
}

/** Adds the lines between days to a list of messages: line(message) gives the one to show before it, or null. fromStart: the list begins with the conversation. */
export function dayLines(fromStart) {
  let day = null;
  return (m) => {
    const at = m.role === 'user' || m.live || m.items.some(visibleItem) ? bubbleTime(m) : null;
    if (!at) return null;
    const d = dayOf(at);
    const line = day == null ? fromStart : d > day;
    if (day == null || d > day) day = d;
    return line ? <DayLine key={`day:${m.id}`} day={d} /> : null;
  };
}

const SHOW_MS = 1000; // after the last scroll
const NEAR_PX = 40; // a line between days this near the top says the same

/** The day of the messages at the top of the list's view, or null (not known, or a line says it there). */
function dayInView(list) {
  const { top } = list.getBoundingClientRect();
  for (const l of list.querySelectorAll(':scope > .chat-day')) { const r = l.getBoundingClientRect(); if (r.bottom > top && r.top < top + NEAR_PX) return null; }
  const all = [...list.querySelectorAll(':scope > .msg')];
  const i = all.findIndex((m) => m.getBoundingClientRect().bottom > top + 1);
  if (i < 0) return null;
  const of = (m) => (m && m.dataset.time ? dayOf(m.dataset.time === 'now' ? Date.now() : Number(m.dataset.time)) : null);
  if (all[i].dataset.time) return of(all[i]);
  // Its time is not known: the day only when those before and after it have the same.
  const before = of(all.slice(0, i).reverse().find((m) => m.dataset.time));
  const after = of(all.slice(i + 1).find((m) => m.dataset.time));
  return before && before === after ? before : null;
}

/** The floating date; control.current(): the reader has scrolled. */
export function FloatingDay({ listRef, control }) {
  const today = useToday();
  const [at, setAt] = useState(null); // { day, top }
  const [on, setOn] = useState(false);
  const timer = useRef(0);
  control.current = () => {
    const list = listRef.current;
    const day = list && dayInView(list);
    clearTimeout(timer.current);
    if (!day) { setOn(false); return; }
    const find = list.parentElement.querySelector(':scope > .chat-find');
    setAt({ day, top: find ? find.offsetTop + find.offsetHeight + 4 : 6 });
    setOn(true);
    timer.current = setTimeout(() => setOn(false), SHOW_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return at && <div class={`chat-day floating${on ? ' on' : ''}`} style={{ top: `${at.top}px` }} data-ui aria-hidden="true"><span>{dayText(at.day, today)}</span></div>;
}
