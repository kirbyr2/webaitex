// Text as one word of a command line, read the same by sh, bash, zsh and fish
// (fish also has escapes inside '…', so a backslash stands outside them).

/** `v` as one shell word; plain text stays as it is. */
export const shq = (v) => (/^[\w./:@%+-][\w./:@%+=-]*$/.test(String(v)) ? String(v) : `'${String(v).replace(/['\\]/g, (c) => `'\\${c}'`)}'`);
