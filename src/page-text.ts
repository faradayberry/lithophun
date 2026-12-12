// RC-01 to RC-05: visible text holds no rule or test ID.
//
// A message keeps its rule's ID at its start, "DM-102: slots to 16 mm is under
// 17 mm …", as data that is never shown (RC-04): the page reads it to show the
// message beside its setting, and the tests read it to tell which rule spoke.
// plain() takes the IDs out where the text is shown, and closes the text up
// round them (RC-02):
//   - an ID, or a list of them, and its colon at the start of the text or of a
//     sentence go, and a plain word after them takes a capital;
//   - after another colon they go without the capital: "Warning: C-31: the …"
//     reads "Warning: the …";
//   - brackets that hold only IDs go, with the space before them, and an ID
//     list that ends or starts the words in brackets goes from them.
// Text the user typed or chose is never in those places, and a file name keeps
// its case (RC-05).

/** One ID: one to three capitals, a hyphen and two or three digits, as C-05, WR-31 or DM-102. SHA-256 is a hash's name. */
const ID = String.raw`(?!SHA-256\b)\b[A-Z]{1,3}-\d{2,3}\b`;
/** IDs together: "WR-40, WR-41", "C-04 to C-10", "DM-06 and DM-98". */
const LIST = String.raw`${ID}(?:(?:,[ \t]*|[ \t]+(?:and|or|to)[ \t]+|\/)${ID})*`;
/** A plain word, which takes a capital at a sentence's start; not a file name ("photo.png") or a symbol ("t_min"). */
const WORD = String.raw`[a-z][a-z']*(?=[\s,;:!?)]|\.(?![A-Za-z0-9])|$)`;

const AT_START = new RegExp(String.raw`(^|[.!?][ \t]+|\n[ \t]*)${LIST}:[ \t]+(${WORD})?`, 'g');
const AFTER_COLON = new RegExp(String.raw`(:[ \t]+)${LIST}:[ \t]+`, 'g');
const BRACKETS = new RegExp(String.raw`[ \t]*\(${LIST}\)`, 'g');
const OPENS_BRACKETS = new RegExp(String.raw`\(${LIST}:[ \t]+`, 'g');
const ENDS_BRACKETS = new RegExp(String.raw`,[ \t]*${LIST}\)`, 'g');

/** Any ID of the specification, for the tests (RC-01). RT-01's own pattern, \b[A-Z]{2}-[0-9]{2}\b, is a narrower one. */
export const RULE_ID = new RegExp(ID);

/** The text as it is shown: without its rule and test IDs (RC-02). */
export function plain(text: string): string {
  return text
    .replace(AT_START, (_m, lead: string, word: string | undefined) => lead + (word ? word[0].toUpperCase() + word.slice(1) : ''))
    .replace(AFTER_COLON, '$1')
    .replace(OPENS_BRACKETS, '(')
    .replace(ENDS_BRACKETS, ')')
    .replace(BRACKETS, '');
}
