/**
 * OBS's profile file basic.ini, read and changed in place: sections and keys keep their order, other lines, the line
 * endings and the byte-order mark OBS writes stay as they are, so OBS reads the file back as before apart from the
 * changes.
 */

const BOM = String.fromCharCode(0xfeff);

export class Ini {
  private constructor(
    private readonly bom: boolean,
    private readonly eol: string,
    private readonly lines: string[],
  ) {}

  static parse(text: string): Ini {
    const bom = text.startsWith(BOM);
    const body = bom ? text.slice(1) : text;
    return new Ini(bom, body.includes("\r\n") ? "\r\n" : "\n", body.split(/\r?\n/));
  }

  /** The line range [start, end) of a section's body, or null. */
  private section(name: string): { start: number; end: number } | null {
    const head = this.lines.findIndex((l) => l.trim() === `[${name}]`);
    if (head < 0) return null;
    let end = head + 1;
    while (end < this.lines.length && !/^\s*\[.*\]\s*$/.test(this.lines[end]!)) end++;
    return { start: head + 1, end };
  }

  get(section: string, key: string): string | undefined {
    const s = this.section(section);
    if (!s) return undefined;
    for (let i = s.start; i < s.end; i++) {
      const line = this.lines[i]!;
      const eq = line.indexOf("=");
      if (eq > 0 && line.slice(0, eq).trim() === key) return line.slice(eq + 1);
    }
    return undefined;
  }

  set(section: string, key: string, value: string | number | boolean): this {
    const v = String(value);
    const s = this.section(section);
    if (!s) {
      // A new section goes at the end, after a blank line.
      while (this.lines.length && this.lines[this.lines.length - 1] === "") this.lines.pop();
      this.lines.push("", `[${section}]`, `${key}=${v}`, "");
      return this;
    }
    for (let i = s.start; i < s.end; i++) {
      const line = this.lines[i]!;
      const eq = line.indexOf("=");
      if (eq > 0 && line.slice(0, eq).trim() === key) {
        this.lines[i] = `${key}=${v}`;
        return this;
      }
    }
    // After the section's last key (before its trailing blank lines).
    let at = s.end;
    while (at > s.start && this.lines[at - 1]!.trim() === "") at--;
    this.lines.splice(at, 0, `${key}=${v}`);
    return this;
  }

  toString(): string {
    return (this.bom ? BOM : "") + this.lines.join(this.eol);
  }
}
