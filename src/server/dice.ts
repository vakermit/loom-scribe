/**
 * A die for the moves whose outcome the player does not want to choose.
 *
 * Left to itself a narrator decides whether the lock gives, and a small model mostly lets the player win or stalls.
 * A roll takes the decision away from both of them: the outcome is fixed before the reply is written, and the
 * narrator is told what it was, as the last thing it reads.
 */
import type { Roll, RollOutcome } from "../shared/types.ts";

export function outcomeOf(value: number): RollOutcome {
  if (value <= 1) return "disaster";
  if (value <= 7) return "failure";
  if (value <= 13) return "partial";
  if (value <= 19) return "success";
  return "triumph";
}

export const OUTCOME_LABEL: Record<RollOutcome, string> = {
  disaster: "the worst outcome",
  failure: "a failure",
  partial: "a partial success",
  success: "a success",
  triumph: "the best outcome",
};

/** A number from 1 to 20, each as likely as the next. */
export function rollDie(): number {
  const one = new Uint32Array(1);
  // Throw away the top sliver of the range so that 20 divides what is left evenly.
  const limit = Math.floor(0x1_0000_0000 / 20) * 20;
  do crypto.getRandomValues(one);
  while (one[0]! >= limit);
  return (one[0]! % 20) + 1;
}

/** `true` rolls a die here. A whole number from 1 to 20 is a roll the player made themselves, with real dice or to try again. */
export function cleanRoll(raw: unknown): Roll | undefined {
  const value = raw === true ? rollDie() : typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 20 ? raw : undefined;
  return value === undefined ? undefined : { value, of: 20, outcome: outcomeOf(value) };
}

/**
 * What the narrator is told. Worded without a verb in the present tense, like every other note sent with a message:
 * the narrator tends to write in the tense it is addressed in.
 */
export function ruling(roll: Roll, player?: string): string {
  const who = player || "the player's character";
  const head = `Dice, for what ${who} attempted: ${roll.value} of ${roll.of}, ${OUTCOME_LABEL[roll.outcome]}.`;
  const tail: Record<RollOutcome, string> = {
    disaster: `A failure outright, with a fresh trouble out of it. No success for ${who} in this reply, not even in part.`,
    failure: `The attempt unsuccessful, not even in part: what ${who} reached for stayed out of reach. The reply to show the failure and what followed from it.`,
    partial: `The attempt successful in part only, or at a price paid at once. The reply to show both the gain and what it cost.`,
    success: `The attempt successful, plainly and fully. The reply to show it done, and how the others took it.`,
    triumph: `The attempt successful, with something more gained besides. The reply to show it done and the extra it brought.`,
  };
  return `[${head} ${tail[roll.outcome]} This outcome stood whatever the others wanted.]`;
}
