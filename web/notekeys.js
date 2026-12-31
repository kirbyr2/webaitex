// A draft that goes on under another id (draftsync.js) can give its Notes other
// uuids too. What the page keeps for a Note, its fields with the cursor in
// them and its popup's place, goes by the uuid it had first here.
const first = new Map(); // a Note's uuid now → its first one
export const noteKey = (id) => first.get(id) || id;
export function noteCalled(was, now) { first.set(now, noteKey(was)); }
