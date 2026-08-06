import { homedir } from "node:os";
import { stdin, stdout } from "node:process";
import {
  cancel,
  confirm,
  intro,
  isCancel,
  log,
  multiselect,
  note,
  outro,
  select,
  spinner,
} from "@clack/prompts";
import pc from "picocolors";

export { pc };

/** Badge printed at the top of every interactive run. */
export const badge = pc.bgCyan(pc.black(pc.bold(" bisquit ")));

/** Thrown when a prompt is dismissed with Ctrl+C or Escape. */
export class CancelledError extends Error {
  constructor(message = "Cancelled") {
    super(message);
    this.name = "CancelledError";
  }
}

/** Thrown for bad invocations so the CLI can print usage instead of a stack trace. */
export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

/**
 * Binds every @clack/prompts helper to one input/output pair so call sites stay
 * terse and tests can drive the flow through streams other than the real TTY.
 */
export function createUi({ input = stdin, output = stdout } = {}) {
  const answer = (value) => {
    if (isCancel(value)) throw new CancelledError();
    return value;
  };

  const ui = {
    input,
    output,
    /** True once intro() opened the guide, so errors can close it instead of breaking it. */
    started: false,
    intro(title = badge) {
      ui.started = true;
      intro(title, { output });
    },
    outro: (message) => outro(message, { output }),
    cancel: (message) => cancel(message, { output }),
    note: (message, title) => note(message, title, { output }),
    spinner: () => spinner({ output }),
    write: (text) => output.write(text),
    log: {
      info: (message) => log.info(message, { output }),
      step: (message) => log.step(message, { output }),
      success: (message) => log.success(message, { output }),
      warn: (message) => log.warn(message, { output }),
      error: (message) => log.error(message, { output }),
      message: (message) => log.message(message, { output }),
    },
    async select(options) {
      return answer(await select({ ...options, input, output }));
    },
    async multiselect(options) {
      return answer(await multiselect({ ...options, input, output }));
    },
    async confirm(options) {
      return answer(await confirm({ ...options, input, output }));
    },
  };

  return ui;
}

/**
 * Renders aligned `label   value` rows for note() bodies. Values may span lines;
 * continuation lines are indented under the first column.
 */
export function definitionList(rows) {
  const width = Math.max(...rows.map(([label]) => label.length));
  return rows
    .map(([label, value]) => {
      const [first, ...rest] = String(value).split("\n");
      const gutter = " ".repeat(width + 2);
      return [`${pc.dim(label.padEnd(width))}  ${first}`, ...rest.map((line) => `${gutter}${line}`)].join("\n");
    })
    .join("\n");
}

/** Shortens a path for display so note() boxes are not blown open by long home directories. */
export function shortPath(path) {
  const home = homedir();
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** Wraps text to a column so long descriptions stay readable in narrow terminals. */
export function wrap(text, width, indent = "") {
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";

  for (const word of words) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.map((entry, index) => (index === 0 ? entry : `${indent}${entry}`)).join("\n");
}
