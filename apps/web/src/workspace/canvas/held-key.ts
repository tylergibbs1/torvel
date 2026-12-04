/**
 * Whether one key is held down right now, for modifiers a canvas reads during a drag (Space to
 * pan). The window can lose focus while the key is down, and then its keyup never arrives: the
 * key counts as released on blur, so a canvas cannot stay stuck in pan mode.
 *
 * `onChange` runs only when the held state flips. A press that starts in a text field does not
 * count. Returns the function that stops listening.
 */
export function watchHeldKey(
  code: string,
  onChange: (held: boolean) => void,
  target: EventTarget = window,
): () => void {
  let held = false;
  const set = (next: boolean) => {
    if (next === held) return;
    held = next;
    onChange(next);
  };
  const down = (e: Event) => {
    const key = e as KeyboardEvent;
    if (key.code === code && !isEditable(key.target)) set(true);
  };
  const up = (e: Event) => {
    if ((e as KeyboardEvent).code === code) set(false);
  };
  const blur = () => set(false);
  target.addEventListener("keydown", down);
  target.addEventListener("keyup", up);
  target.addEventListener("blur", blur);
  return () => {
    target.removeEventListener("keydown", down);
    target.removeEventListener("keyup", up);
    target.removeEventListener("blur", blur);
  };
}

function isEditable(target: EventTarget | null): boolean {
  return (
    typeof HTMLElement !== "undefined" &&
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}
