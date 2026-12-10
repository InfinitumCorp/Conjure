// Replace a file in one step (write a temp file, then rename it over the old one).
// Writes to the same file run one at a time: they share the temp name, so two at once
// would rename it out from under each other and one would fail with ENOENT.
import fs from "node:fs/promises";

const pending = new Map(); // file -> the last write queued for it

export function writeAtomic(file, data, options) {
  const write = async () => {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, data, options);
    await fs.rename(tmp, file);
  };
  const next = (pending.get(file) ?? Promise.resolve()).then(write, write);
  pending.set(file, next);
  const forget = () => pending.get(file) === next && pending.delete(file);
  next.then(forget, forget);
  return next;
}
