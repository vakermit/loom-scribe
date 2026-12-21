import type { TurnDebug } from "../../../src/shared/types.ts";
import { contextUse, describeUse } from "../../../src/shared/usage.ts";

/**
 * A thin bar under the message box: how full the model's context was on the newest reply, and whether older
 * messages have started to leave it. The words behind it open on a click, for anyone who wants the breakdown.
 */
export function ContextMeter(props: { debug: TurnDebug; contextLength: number; replyReserve: number; summarised: boolean }) {
  const use = contextUse(props.debug, props, props.summarised);
  const width = (n: number) => `${Math.min(100, (n / use.length) * 100)}%`;
  const label = use.state === "full" ? "Memory full" : use.state === "tight" ? "Memory nearly full" : "Memory";
  return (
    <details className={`meter meter-${use.state}`}>
      <summary>
        <span className="meter-label">
          {label} {use.percent}%{use.leftOut > 0 ? ` \u00b7 ${use.leftOut} older message${use.leftOut === 1 ? "" : "s"} ${props.summarised ? "summarised" : "left out"}` : ""}
        </span>
        <span className="meter-bar" role="img" aria-label={`About ${use.percent}% of the model's context is in use`}>
          <span className="meter-record" style={{ width: width(use.record) }} />
          <span className="meter-story" style={{ width: width(use.story) }} />
          <span className="meter-reply" style={{ width: width(use.reply) }} />
        </span>
      </summary>
      <p>{describeUse(use, props.summarised)}</p>
      <p>
        About {use.record} tokens of record, {use.story} of story and {use.reply} for the reply, of {use.length}. These are estimates.{" "}
        {use.state !== "ok" && "To make room: raise the context length in Settings if the model is loaded with more, lower the room kept for the record, or unpin entries you no longer need in view."}
      </p>
    </details>
  );
}
