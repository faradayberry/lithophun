// WR-76, WR-77: the color panel and the color strip are held back until they
// have been printed and calibrated in color. The page grays both out under a
// "Coming soon" label, and opens no project or profile file that only the
// color panel uses; the Node command refuses both. Their code stays, and its
// tests keep running: the Node command builds them again under its test hook
// (LITHOPHUN_TEST=color), and the device check still builds the color panel,
// since it measures the device. A later version of the web release brings
// them back.
//
// WR-85: COLOR_HELD_BACK is the one switch for color. The page's code and the
// Node command read it here, and tools/site-files.mjs reads it in the built
// module for what the main page and the About page say and offer (WR-86), so
// that no page offers color while another holds it back.

import { Refusal } from './refusal.js';

/** Whether the color panel and the color strip are held back, everywhere (WR-85): true or false, set here alone. */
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
