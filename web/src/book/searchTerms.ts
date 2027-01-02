/** What can be asked for by name in the search box: `tag:castle` for a tag, `has:barrel` for a block. */
export type TermKind = "tag" | "has";
export type Term = { kind: TermKind; text: string };
/** What is typed: plain words, the terms, and the last term while it is still being typed. */
export type TypedSearch = { words: string; terms: Term[]; open: Term | null };
/** Is there a tag or block called that, one with that in its name, or neither? */
export type Known = (kind: TermKind, text: string) => "whole" | "part" | "none";

const tidy = (text: string) => text.trim().replace(/\s+/g, " ");

/**
 * The name at the start of what follows `tag:` or `has:`, and the words after it. Names have spaces in them, so it is as
 * long as something is called that; quotes say where it ends.
 */
function splitName(kind: TermKind, text: string, known: Known): [name: string, rest: string] {
  const quoted = /^"([^"]*)("?)(.*)$/.exec(text);
  if (quoted) return [tidy(quoted[1]), tidy(quoted[3])];
  if (known(kind, text) !== "none") return [text, ""];
  const words = text.split(" ");
  for (let most = words.length - 1; most > 0; most -= 1) {
    const name = words.slice(0, most).join(" ");
    if (known(kind, name) === "whole") return [name, words.slice(most).join(" ")];
  }
  return [text, ""];
}

export function readSearch(typed: string, known: Known): TypedSearch {
  const [before, ...parts] = typed.split(/(?:^|\s)(tag|has):/i);
  const words = [tidy(before)];
  const terms: Term[] = [];
  let open: Term | null = null;
  for (let at = 0; at < parts.length; at += 2) {
    const kind = parts[at].toLowerCase() as TermKind;
    const [text, rest] = splitName(kind, tidy(parts[at + 1]), known);
    const term = { kind, text };
    terms.push(term);
    words.push(rest);
    open = rest ? null : term;
  }
  return { words: words.filter(Boolean).join(" "), terms, open };
}

/** The same as it would be typed, for when something is taken out of it. */
export const writeSearch = (words: string, terms: Term[]) => [words, ...terms.map(({ kind, text }) => `${kind}:${text.includes(" ") ? `"${text}"` : text}`)].filter(Boolean).join(" ");

/** How well a name answers what is typed: 0 is that name, then it starts with it, then a word in it does. */
export function nameRank(name: string, typed: string): number {
  const low = name.toLowerCase();
  const q = typed.toLowerCase();
  return low === q ? 0 : low.startsWith(q) ? 1 : low.split(/[\s-]+/).some((word) => word.startsWith(q)) ? 2 : 3;
}
