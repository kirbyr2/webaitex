// A tiny global store with selector subscriptions for Preact.
import { useLayoutEffect, useReducer, useRef } from 'preact/hooks';
import { conversationsInStep } from './convtabs.js';

let state = {};
const subs = new Set();

export function getState() { return state; }

export function setState(patch) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  if (!next) return;
  state = { ...state, ...next };
  // The shown conversation always has its tab (update30): one rule for every change of the selection or the tabs.
  if ('conversations' in next) state.conversations = conversationsInStep(state.conversations);
  // A subscriber that throws is reported, but neither stops the others nor
  // fails the caller's update (a broken selector froze unrelated UI).
  for (const s of subs) {
    try { s(); } catch (e) { setTimeout(() => { throw e; }); }
  }
}

/** Update a nested map entry: update('chats', key, fn | patch). */
export function updateIn(field, key, patch) {
  setState((s) => {
    const cur = (s[field] || {})[key];
    const val = typeof patch === 'function' ? patch(cur) : { ...(cur || {}), ...patch };
    return { [field]: { ...(s[field] || {}), [key]: val } };
  });
}

export function initState(initial) { state = initial && initial.conversations ? { ...initial, conversations: conversationsInStep(initial.conversations) } : initial; }

/** Call fn after every change (outside components); returns the unsubscribe function. */
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }

function shallowEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  return false;
}

export function useStore(selector = (s) => s) {
  const [, force] = useReducer((x) => x + 1, 0);
  const selRef = useRef(selector);
  selRef.current = selector;
  const valRef = useRef();
  valRef.current = selector(state);
  // With the component on the page, not a frame later: a change right after it
  // appears (a message typed and sent at once in a new conversation) shows.
  useLayoutEffect(() => {
    const check = () => {
      const v = selRef.current(state);
      if (!shallowEqual(v, valRef.current)) { valRef.current = v; force(); }
    };
    subs.add(check);
    check();
    return () => subs.delete(check);
  }, []);
  return valRef.current;
}
