/**
 * The row of ways further into the section, as targets rather than as words.
 *
 * **It was a line of 12px grey words**, on two pages — the deals page and
 * Records — and on a warehouse screen that is a paragraph, not navigation:
 * nothing said any of them was clickable until the pointer was already on one,
 * and none of them was a thumb-sized target on a phone. Owner, 10 Sep 2026:
 * *"I want feedback when clicking different menu header items"* and *"I want
 * things to look fucking normal."*
 *
 * A chip on the section's own pane colour, and `press` so the tap registers
 * before the navigation does. It lives in its own file because the two rows are
 * the same navigation and the copy on the second page had already started to
 * differ from the first.
 *
 * **No text colour in here.** Two colour utilities of equal specificity are
 * settled by the order Tailwind emits them in, not by the order they are
 * written, so a caller appending `text-sky-700` would win or lose at random.
 * Every caller states its own, and the one chip that leads its row is the one
 * that carries the link blue.
 */
export const jumpCls =
  "press rounded-lg border border-pane-edge bg-pane px-2.5 py-1.5 text-xs font-medium " +
  "hover:border-slate-300 " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600";
