// What every part of the server uses, with no imports of its own.

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

export const LOCAL_DIR = '.webaitex-local';
