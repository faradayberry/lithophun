// TB-01 to TB-09 on the page: each side panel's row of tab buttons, the parts
// of the page each tab shows, the marks of warnings and refusals (TB-05), the
// keyboard (TB-07) and the choices remembered between visits (TB-06). Which
// tabs there are, and the rules for choosing among them, are src/panel-tabs.ts.
//
// A tab that a choice has emptied, such as the dome's Circle for a Map photo,
// leaves the row until its content comes back. The page watches both panels,
// so the marks and the row follow every message and choice as it happens.

import { allParts, loadTabs, openingTab, PANELS, saveTabs, tabAfterShapeChange, tabKeyTarget, tabMark, tabName, tabsFor, type ChosenTabs, type PanelName, type PanelTab, type ShapeName } from '../src/panel-tabs.js';
import type { KeyValueStore } from '../src/tone-store.js';

const TITLE: Record<PanelName, string> = { inputs: 'Inputs', outputs: 'Outputs' };
/** UI-13's warnings and refusals, wherever they show: beside a setting, among the colour filaments' messages, in the Model section. */
const MESSAGES = '.field-msg p, .messages li, #warnings li, #checks li.bad, #status.bad, #export-status.bad';
const CONTENT = 'input, select, button, canvas, table';

export class PanelTabs {
  private shape: ShapeName;
  private readonly chosen: Record<PanelName, string>;
  private readonly remembered: ChosenTabs;
  private readonly rows = new Map<PanelName, HTMLElement>();
  private scheduled = false;

  constructor(private readonly store: KeyValueStore | null, shape: ShapeName) {
    this.shape = shape;
    this.remembered = loadTabs(store);
    this.chosen = {
      inputs: openingTab('inputs', shape, this.remembered.inputs[shape]),
      outputs: openingTab('outputs', shape, this.remembered.outputs[shape]),
    };
  }

  /** TB-01: puts each panel's tab row under its title and shows the chosen tabs. */
  start(): void {
    for (const panel of PANELS) {
      const body = this.body(panel);
      const row = document.createElement('div');
      row.className = 'tabs';
      row.id = `${panel}-tabs`;
      row.setAttribute('role', 'tablist');
      row.setAttribute('aria-label', TITLE[panel]);
      row.addEventListener('keydown', (event) => this.key(panel, event));
      body.before(row);
      body.setAttribute('role', 'tabpanel');
      this.rows.set(panel, row);
      new MutationObserver(() => this.schedule()).observe(body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });
    }
    this.update();
  }

  /** TB-04: the shape changed. A tab the new shape also has stays chosen; otherwise the first of its own. */
  setShape(shape: ShapeName): void {
    if (shape === this.shape) return;
    for (const panel of PANELS) this.chosen[panel] = tabAfterShapeChange(panel, this.chosen[panel], shape);
    this.shape = shape;
    this.update();
  }

  private body(panel: PanelName): HTMLElement {
    return document.getElementById(`${panel}-body`)!;
  }

  private buttonId(panel: PanelName, id: string): string {
    return `tab-${panel}-${id}`;
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => this.update());
  }

  /** Not hidden by the page's own choices, between `el` and the panel's body. */
  private shown(el: HTMLElement, panel: PanelName): boolean {
    const body = this.body(panel);
    for (let e: HTMLElement | null = el; e && e !== body; e = e.parentElement) if (e.hidden) return false;
    return true;
  }

  /** A part with something in it to see or use. */
  private hasContent(id: string, panel: PanelName): boolean {
    const el = document.getElementById(id);
    return !!el && this.shown(el, panel) && ((el.textContent ?? '').trim() !== '' || el.querySelector(CONTENT) !== null);
  }

  private update(): void {
    this.scheduled = false;
    for (const panel of PANELS) {
      const tabs = tabsFor(panel, this.shape);
      const present = new Set(allParts(panel).filter((id) => this.hasContent(id, panel)));
      const showing = tabs.filter((t) => t.parts.some((id) => present.has(id)));
      // A tab whose content a choice has emptied: the nearest one before it, or the first.
      if (!showing.some((t) => t.id === this.chosen[panel])) {
        const at = tabs.findIndex((t) => t.id === this.chosen[panel]);
        const earlier = tabs.slice(0, Math.max(at, 0)).reverse().find((t) => showing.includes(t));
        this.chosen[panel] = (earlier ?? showing[0] ?? tabs[0]).id;
      }
      // TB-06: the choice for this shape, kept between visits.
      if (this.remembered[panel][this.shape] !== this.chosen[panel]) {
        this.remembered[panel][this.shape] = this.chosen[panel];
        saveTabs(this.store, this.remembered);
      }
      this.render(panel, showing);
      this.apply(panel);
    }
  }

  /** The row of buttons, rebuilt only when its tabs change; the chosen one, the roving tab stop and the marks. */
  private render(panel: PanelName, showing: readonly PanelTab[]): void {
    const row = this.rows.get(panel)!;
    const ids = showing.map((t) => t.id).join(' ');
    if (row.dataset.tabs !== ids) {
      row.replaceChildren(...showing.map((t) => this.button(panel, t)));
      row.dataset.tabs = ids;
    }
    for (const t of showing) {
      const button = document.getElementById(this.buttonId(panel, t.id)) as HTMLButtonElement;
      const selected = t.id === this.chosen[panel];
      if (button.getAttribute('aria-selected') !== String(selected)) button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      // TB-05: a mark coloured as the message, and the button's name says so.
      const mark = this.mark(panel, t);
      const dot = button.querySelector<HTMLElement>('.mark')!;
      dot.hidden = mark === null;
      dot.classList.toggle('bad', mark === 'bad');
      dot.classList.toggle('warn', mark === 'warn');
      const name = tabName(t.label, mark);
      if (button.getAttribute('aria-label') !== name) button.setAttribute('aria-label', name);
    }
    // TB-07: the content is labelled by its button.
    this.body(panel).setAttribute('aria-labelledby', this.buttonId(panel, this.chosen[panel]));
  }

  private button(panel: PanelName, t: PanelTab): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('autocomplete', 'off'); // PS-04
    b.id = this.buttonId(panel, t.id);
    b.dataset.tab = t.id;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', `${panel}-body`);
    const dot = document.createElement('span');
    dot.className = 'mark';
    dot.hidden = true;
    dot.setAttribute('aria-hidden', 'true');
    b.append(t.label, dot);
    b.addEventListener('click', () => this.choose(panel, t.id, false));
    return b;
  }

  /** TB-05: the warnings and refusals in the tab's content, shown or not. */
  private mark(panel: PanelName, t: PanelTab): ReturnType<typeof tabMark> {
    const messages: { bad: boolean }[] = [];
    for (const id of t.parts) {
      const el = document.getElementById(id);
      if (!el) continue;
      const found = el.matches(MESSAGES) ? [el, ...el.querySelectorAll<HTMLElement>(MESSAGES)] : [...el.querySelectorAll<HTMLElement>(MESSAGES)];
      for (const m of found) if ((m.textContent ?? '').trim() && this.shown(m, panel)) messages.push({ bad: m.classList.contains('bad') });
    }
    return tabMark(messages);
  }

  /** Shows the chosen tab's parts and hides the rest, with any section or box that holds only hidden parts. */
  private apply(panel: PanelName): void {
    const body = this.body(panel);
    const tab = tabsFor(panel, this.shape).find((t) => t.id === this.chosen[panel])!;
    const on = new Set(tab.parts);
    const parts = new Set(allParts(panel));
    const holders = new Map<HTMLElement, boolean>();
    for (const id of parts) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.classList.toggle('tab-off', !on.has(id));
      for (let p = el.parentElement; p && p !== body; p = p.parentElement) holders.set(p, (holders.get(p) ?? false) || on.has(id));
    }
    for (const [el, holdsChosen] of holders) if (!parts.has(el.id)) el.classList.toggle('tab-off', !holdsChosen);
  }

  private choose(panel: PanelName, id: string, focus: boolean): void {
    this.chosen[panel] = id;
    this.update();
    if (focus) document.getElementById(this.buttonId(panel, id))?.focus();
  }

  /** TB-07: the arrows move along the row and choose, Home and End go to the ends. */
  private key(panel: PanelName, event: KeyboardEvent): void {
    const buttons = [...this.rows.get(panel)!.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const target = tabKeyTarget(event.key, index, buttons.length);
    if (target === null) return;
    event.preventDefault();
    this.choose(panel, buttons[target].dataset.tab!, true);
  }
}
