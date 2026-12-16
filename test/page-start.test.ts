// Page start (PS-01 to PS-05): the page opens as at a first visit, however the
// browser opens it, because the browser is kept from refilling its fields
// (PS-04). PC-02 to PC-05 need a browser and are run by hand; what keeps the
// browser from it can be read from the pages and their scripts, and is checked
// here, for a site with color held back and for one with color on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

interface SiteFiles {
  PAGES: string[];
  pageText(root: string, name: string, heldBack?: boolean): string;
  reachableModules(root: string): string[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;

/** What a browser refills: inputs, selects and buttons (PS-04), and the one text area, the device check's report. */
const FIELDS = ['input', 'select', 'button', 'textarea'];

interface Tag {
  text: string;
  /** An input's type; for the others, the element's name. */
  kind: string;
  attrs: Map<string, string>;
}

/** The tags of these elements in a page, in order, with their attributes. */
function tagsOf(page: string, elements: readonly string[]): Tag[] {
  const names = elements.join('|');
  const tags = [...page.matchAll(new RegExp(`<(${names})((?:\\s+[\\w-]+(?:="[^"]*")?)*)>`, 'g'))];
  // None is written in a way that the line above would pass over.
  assert.equal(tags.length, [...page.matchAll(new RegExp(`<(?:${names})\\b`, 'gi'))].length);
  return tags.map(([text, element, rest]) => {
    const attrs = new Map([...rest.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? '']));
    return { text, kind: element === 'input' ? (attrs.get('type') ?? 'text') : element, attrs };
  });
}

// ---- PC-01: the pages.

test('PC-01, PS-04: every field and button on the site\'s pages has autocomplete="off"; the main page\'s checkboxes, radio buttons and selects, and nothing else, belong to a form that has it too, is empty and shows nothing', () => {
  const pages = site.PAGES.filter((name) => name.endsWith('.html'));
  for (const heldBack of [true, false]) {
    const seen = new Map<string, number>();
    for (const name of pages) {
      const page = site.pageText('.', name, heldBack).replace(/<!--[\s\S]*?-->/g, '');
      const fields = tagsOf(page, FIELDS);
      seen.set(name, fields.length);
      for (const { text, attrs } of fields) assert.equal(attrs.get('autocomplete'), 'off', `${name}: ${text}`);
      if (name !== 'index.html') continue;
      // One form, with nothing inside it: what belongs to it says so itself.
      assert.equal(tagsOf(page, ['form']).length, 1);
      assert.ok(page.includes('<form id="choices" autocomplete="off" hidden></form>'));
      assert.equal(page.match(/\sid="choices"/g)?.length, 1);
      const choices = fields.filter(({ kind }) => ['checkbox', 'radio', 'select'].includes(kind));
      for (const kind of ['checkbox', 'radio', 'select']) assert.ok(choices.some((f) => f.kind === kind), `the main page has a ${kind}`);
      for (const f of fields) assert.equal(f.attrs.get('form'), choices.includes(f) ? 'choices' : undefined, f.text);
      // The two color choices, held back or offered, are among them (WR-76, WR-86).
      const color = choices.filter((f) => f.attrs.get('value') === 'colour');
      assert.deepEqual(color.map((f) => [f.attrs.get('name'), f.attrs.has('disabled')]), [['shape', heldBack], ['cal-kind', heldBack]]);
    }
    assert.ok(seen.get('index.html')! > 200 && seen.get('check.html')! >= 3, `${[...seen]}`);
  }
});

// ---- PC-01: what the pages' scripts make.

/** The TypeScript source of each module the pages load. */
const sources = site.reachableModules('.').map((file) => file.replace(/^build\//, '').replace(/\.js$/, '.ts'));
const text = async (path: string) => new TextDecoder().decode(await readFile(path));

/** Whether `node` hands the variable on, rather than only setting or calling something of its own. */
function handsOn(node: ts.Node, variable: string): boolean {
  if (ts.isIdentifier(node) && node.text === variable) return !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node);
  return ts.forEachChild(node, (child) => handsOn(child, variable) || undefined) ?? false;
}

test('PC-01, PS-04: every field and button that a page\'s script makes has autocomplete="off" before it goes on the page', async () => {
  const made: string[] = [];
  for (const file of sources) {
    const source = await text(file);
    // A script makes an element with createElement and a name, and in no other way.
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createElementNS|createContextualFragment|parseFromString|cloneNode|importNode/, file);
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    let here = 0;
    const visit = (node: ts.Node): void => {
      ts.forEachChild(node, visit);
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'createElement') return;
      const where = `${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
      const element = node.arguments[0];
      assert.ok(ts.isStringLiteral(element), `${where}: which element?`);
      if (!FIELDS.includes(element.text)) return;
      here++;
      made.push(`${file}: ${element.text}`);
      // const x = document.createElement('button'); … x.setAttribute('autocomplete', 'off'); … and only then is x handed on.
      const variable = node.parent;
      assert.ok(ts.isVariableDeclaration(variable) && ts.isIdentifier(variable.name), where);
      const statement = variable.parent.parent;
      assert.ok(ts.isVariableStatement(statement) && ts.isBlock(statement.parent), where);
      const after = statement.parent.statements.slice(statement.parent.statements.indexOf(statement) + 1);
      const name = variable.name.text;
      const set = after.findIndex((s) => s.getText(sf) === `${name}.setAttribute('autocomplete', 'off');`);
      const given = after.findIndex((s) => handsOn(s, name));
      assert.ok(set >= 0 && given > set, `${where}: ${name}`);
    };
    visit(sf);
    // Nothing else in the script touches the attribute, or the form that the page's own choices belong to.
    assert.equal(source.match(/autocomplete/gi)?.length ?? 0, here, file);
    assert.doesNotMatch(source, /['"`]form['"`]|getElementById\(['"`]choices|\$\(['"`]choices/, file);
  }
  // The sliders' resets (PJ-02), the side panels' tabs (TB-01), and the saved profiles' buttons and the box for a new
  // name (SF-07, SF-11) are what they make.
  assert.deepEqual(made.sort(), ['web/main.ts: button', 'web/saved-filaments.ts: button', 'web/saved-filaments.ts: input', 'web/tabs.ts: button']);
});

test('PS-03: no script asks to be told when the page is left, which can stop a browser from keeping it whole', async () => {
  assert.ok(sources.includes('web/main.ts') && sources.includes('web/check.ts'));
  for (const file of sources) assert.doesNotMatch(await text(file), /\b(?:on)?(?:before)?unload\b/, file);
});
