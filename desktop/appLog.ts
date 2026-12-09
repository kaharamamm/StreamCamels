/**
 * The app's log file (camelbot.log in the data folder): CamelBot's output, the updater's lines and the app's own.
 * Writing never fails the app: a line after end() opens the file again, and a failed write (disk full, the file
 * locked) is dropped. Before 0.3.5 the log was ended before "Restart to update", the updater then wrote one more line
 * to the ended file, and Windows showed "A JavaScript error occurred in the main process" while the update installed
 * (8 Dec 2026).
 */
import { createWriteStream, existsSync, renameSync, statSync, type WriteStream } from "node:fs";

/** A log over 10 MB becomes the old log (one old log is kept) when the file is opened. */
const MAX_BYTES = 10 * 1024 * 1024;

export class AppLog {
  private stream: WriteStream | null = null;

  constructor(
    private readonly file: string,
    private readonly oldFile: string,
    private readonly maxBytes = MAX_BYTES,
  ) {}

  write(text: string | Buffer): void {
    try {
      this.open().write(text);
    } catch {
      // the file cannot be opened: the line is lost, the app goes on
    }
  }

  /** Writes what is waiting and closes the file (before quitting); a later write opens it again. */
  end(): Promise<void> {
    const s = this.stream;
    this.stream = null;
    if (!s || !s.writable) return Promise.resolve();
    return new Promise((done) => s.end(done));
  }

  private open(): WriteStream {
    if (this.stream?.writable) return this.stream;
    try {
      if (existsSync(this.file) && statSync(this.file).size > this.maxBytes) renameSync(this.file, this.oldFile);
    } catch {
      // another program has it open: keep writing to it
    }
    const s = createWriteStream(this.file, { flags: "a" });
    s.on("error", () => {
      if (this.stream === s) this.stream = null;
    });
    this.stream = s;
    return s;
  }
}
