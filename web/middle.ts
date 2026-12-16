// SF-02, UI-11: the middle of the page shows the preview, or in its place the
// calibration (TB-11) or the saved filament profiles (SF-01). The one opened
// last is in front, also when it was open under the other already, and closing
// it brings back what was under it, as it was left.

/** What can take the preview's place, by its element, with the part of it that scrolls. */
const SCROLLS = { 'cal-view': 'cal-body', 'saved-view': 'saved-body' } as const;
export type MiddleView = keyof typeof SCROLLS;

const $ = (id: string) => document.getElementById(id)!;

/** Those that are open, the one in front last, each with how far it was scrolled when another went in front of it. */
let open: { view: MiddleView; scrolled: number }[] = [];

/** Puts a view in front, or takes it away. */
export function showInMiddle(view: MiddleView, show: boolean): void {
  const front = open.at(-1);
  if (front) front.scrolled = $(SCROLLS[front.view]).scrollTop;
  const own = open.find((o) => o.view === view) ?? { view, scrolled: 0 };
  open = open.filter((o) => o !== own);
  if (show) open.push(own);
  const now = open.at(-1);
  for (const id of Object.keys(SCROLLS)) $(id).hidden = id !== now?.view;
  $('centre').classList.toggle('covered', now !== undefined); // the preview's buttons, under it, take no focus
  if (now) $(SCROLLS[now.view]).scrollTop = now.scrolled;
}

/** Gives the focus to the first of these that can take it: one that is not shown, such as a button on another tab, cannot. */
export function focusFirst(...elements: HTMLElement[]): void {
  for (const el of elements) {
    el.focus();
    if (document.activeElement === el) return;
  }
}
