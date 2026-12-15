import {document, window} from './central-context.js';
// Finds the trigger's travel from its position while it is limp: squeeze it all the way and open
// it all the way, twice, and the ends are where it turned round. Pure; actuator-view.js feeds it
// the 20 Hz status and tests/dashboard/trigger-travel.test.mjs runs it in Node. A teleop controller,
// which has no page, finds its own by the same rules (src/trigger_travel.c).
import { TRIGGER_COUNTS_PER_TURN, TRIGGER_SETTINGS, travelCounts, travelEnd } from "./actuators.js";

const degrees = (counts) => (Math.abs(counts) * 360) / TRIGGER_COUNTS_PER_TURN;

export const TRAVEL_FINDER = Object.freeze({
  squeezes: 2, // alike, before the ends are believed
  turnCounts: 57, // 5 degrees back from the furthest point is a turn round, not a wobble
  alikeCounts: 57, // ends this close are the same end…
  alikeShare: 0.05, // …or within this share of the travel
  stillCounts: 6,
  stillMs: 500, // held open this long, the last opening is over
  insetShare: 0.02, // the ends sit this far inside what was reached, so a squeeze gets to 100%
  insetCounts: 12, // at least the return's deadband (TRIGGER_RETURN_DEAD_COUNTS)
  idleMs: 30000, // nothing turned round for this long: give up
});

/** Feed it add(position, atMs) until `done` or `error` is set; `text` says what to do next. */
export class TravelFinder {
  constructor() {
    this.at = null; // counts, unwrapped: the status drops whole turns
    this.seen = null;
    this.way = 0; // +1 or -1 once it moves
    this.closing = 0; // the way it was squeezed first
    this.closed = []; // where each squeeze turned round
    this.opened = []; // where each opening did
    this.done = null; // { open, closed } as ends within the turn
    this.error = null;
    this.text = "Squeeze the trigger all the way, then open it all the way. Twice.";
  }

  add(position, atMs) {
    if (this.done || this.error) return this;
    if (this.at === null) {
      this.at = position;
      this.low = this.high = this.furthest = position;
      this.movedMs = atMs;
      this.still = { at: position, sinceMs: atMs };
    } else this.at += travelCounts(travelEnd(this.seen), travelEnd(position));
    this.seen = position;
    this.low = Math.min(this.low, this.at);
    this.high = Math.max(this.high, this.at);
    if (this.high - this.low >= TRIGGER_COUNTS_PER_TURN / 2) {
      return this.fail("It turned more than half a turn: check the servo's horn moves with the trigger, then try again.");
    }
    if (Math.abs(this.at - this.still.at) > TRAVEL_FINDER.stillCounts) this.still = { at: this.at, sinceMs: atMs };
    this.follow(atMs);
    if (this.squeezed() && this.opening() && atMs - this.still.sinceMs >= TRAVEL_FINDER.stillMs) this.finish();
    if (!this.done && !this.error && atMs - this.movedMs >= TRAVEL_FINDER.idleMs) {
      this.fail(this.way ? "Stopped waiting for the next squeeze." : "The trigger never moved: is the servo powered and limp?");
    }
    return this;
  }

  /** Whether the last squeezes turned round at the same place. */
  squeezed() {
    return this.closed.length >= TRAVEL_FINDER.squeezes && this.alike(this.closed.at(-1), this.closed.at(-2));
  }

  opening() {
    return this.way === -this.closing && this.way !== 0;
  }

  alike(a, b) {
    return Math.abs(a - b) <= Math.max(TRAVEL_FINDER.alikeCounts, TRAVEL_FINDER.alikeShare * (this.high - this.low));
  }

  /** Moves the furthest point along, and notes where it was once the trigger has turned round. */
  follow(atMs) {
    const { turnCounts } = TRAVEL_FINDER;
    if (this.way === 0) {
      // From the far side of any wobble, so one that starts slightly squeezed still counts.
      if (this.at - this.low >= turnCounts) this.way = 1;
      else if (this.high - this.at >= turnCounts) this.way = -1;
      else return;
      this.closing = this.way;
      this.furthest = this.at;
      this.movedMs = atMs;
    } else if ((this.at - this.furthest) * this.way >= 0) {
      this.furthest = this.at;
      return;
    } else if ((this.furthest - this.at) * this.way >= turnCounts) {
      (this.way === this.closing ? this.closed : this.opened).push(this.furthest);
      this.way = -this.way;
      this.furthest = this.at;
      this.movedMs = atMs;
    } else return;
    this.text = this.say();
  }

  say() {
    if (this.opening()) {
      if (this.squeezed()) return "Open it all the way and hold it there.";
      return this.closed.length < TRAVEL_FINDER.squeezes ? "Now open it all the way." : "Open it all the way, then once more: those squeezes ended in different places.";
    }
    const number = this.closed.length + 1;
    return number <= TRAVEL_FINDER.squeezes ? `Squeeze ${number} of ${TRAVEL_FINDER.squeezes}: all the way.` : "Squeeze it all the way again.";
  }

  /** The last opening is held still: the ends, if it opened as far as the one before. */
  finish() {
    if (!this.alike(this.furthest, this.opened.at(-1))) {
      this.text = "Open it all the way: it opened further before.";
      return;
    }
    // Of two ends alike, the nearer one: every squeeze reaches it.
    const nearer = (a, b, way) => (way > 0 ? Math.min(a, b) : Math.max(a, b));
    const closed = nearer(this.closed.at(-1), this.closed.at(-2), this.closing);
    const open = nearer(this.furthest, this.opened.at(-1), -this.closing);
    const size = (closed - open) * this.closing;
    const inset = Math.max(TRAVEL_FINDER.insetCounts, Math.round(size * TRAVEL_FINDER.insetShare));
    if (size - 2 * inset < TRIGGER_SETTINGS.travelMinCounts) {
      const least = TRIGGER_SETTINGS.travelMinCounts + 2 * TRAVEL_FINDER.insetCounts;
      this.fail(`It only moved ${degrees(size).toFixed(0)}°, and the board needs ${degrees(least).toFixed(0)}°: squeeze it further.`);
      return;
    }
    this.done = { open: travelEnd(open + inset * this.closing), closed: travelEnd(closed - inset * this.closing) };
    this.text = `Found it: ${degrees(size - 2 * inset).toFixed(0)}°.`;
  }

  fail(why) {
    this.error = why;
    this.text = why;
    return this;
  }
}
