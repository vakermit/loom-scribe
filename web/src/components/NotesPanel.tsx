import { useEffect, useRef, useState } from "react";

/**
 * The player's own notes on the story in front of them: names to remember, guesses, things to come back to.
 * They are kept with the session and never sent to a model, so the narrator cannot act on a guess written here.
 */
export function NotesPanel(props: { notes: string; onSave: (notes: string) => Promise<boolean> }) {
  const [text, setText] = useState(props.notes);
  const [state, setState] = useState<"saved" | "typing" | "saving" | "failed">("saved");
  const saved = useRef(props.notes);
  const latest = useRef(props.notes);
  latest.current = text;

  const save = async () => {
    const sending = latest.current;
    if (sending === saved.current) return setState("saved");
    setState("saving");
    if (await props.onSave(sending)) {
      saved.current = sending;
      setState(latest.current === sending ? "saved" : "typing");
    } else setState("failed");
  };

  // Saved a moment after the typing stops, and again when the panel is left, so nothing waits on a button.
  useEffect(() => {
    if (text === saved.current) return;
    setState("typing");
    const timer = setTimeout(() => void save(), 900);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => () => void (latest.current !== saved.current && props.onSave(latest.current)), []);

  return (
    <div className="notes">
      <p className="field-hint">Yours alone. Notes are kept with this session and are never shown to the narrator or the reader of the record.</p>
      <textarea
        aria-label="Your notes on this story"
        value={text}
        maxLength={20000}
        placeholder="Who said what. What you suspect. What to come back to."
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void save()}
      />
      <p className="field-hint" aria-live="polite">
        {state === "saved" ? (text ? "Saved." : "") : state === "failed" ? "Not saved. Your text is still here; it will be tried again when you type." : "Saving…"}
      </p>
    </div>
  );
}
