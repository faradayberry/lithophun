// WR-76, WR-77: the color panel and the color strip are held back until they
// have been printed and calibrated in color. The page grays both out under a
// "Coming soon" label, and opens no project or profile file that only the
// color panel uses; the Node command refuses both. Their code stays, and its
// tests keep running: the Node command builds them again under its test hook
// (LITHOPHUN_TEST=color), and the device check still builds the color panel,
// since it measures the device. A later version of the web release brings
// them back.

import { Refusal } from './refusal.js';

/** Whether the color panel and the color strip are held back. */
export const COLOR_HELD_BACK = true;

/**
 * The refusal of the color panel, of a project saved with it, and of a profile
 * file only it uses: shown as "The color panel is coming soon." The rule's ID
 * is data (RC-04): WR-76 on the page, WR-77 in the Node command.
 */
export function colorPanelSoon(rule: 'WR-76' | 'WR-77'): Refusal {
  return new Refusal(rule, 'the color panel is coming soon');
}

/** WR-77: the Node command's refusal of the color strip, shown as "The color strip is coming soon." */
export function colorStripSoon(): Refusal {
  return new Refusal('WR-77', 'the color strip is coming soon');
}
