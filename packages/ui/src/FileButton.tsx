import { useRef } from "react";
import { Button, type ButtonProps } from "./Button.tsx";

export interface FileButtonProps extends Omit<ButtonProps, "onClick" | "type"> {
  /** File types the picker offers, as for `<input accept>` (".csv,.xlsx"). */
  accept: string;
  /** The file the user picked; not called when the picker is cancelled. */
  onFile: (file: File) => void;
}

/**
 * A kit Button that opens the system file picker and hands back one file. The file input stays
 * hidden: its own button shows browser text that is neither translated nor styled.
 */
export function FileButton({ accept, onFile, children, ...button }: FileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button {...button} type="button" onClick={() => input.current?.click()}>
        {children}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          // Cleared so picking the same file again still reports it.
          e.currentTarget.value = "";
          if (file !== undefined) onFile(file);
        }}
      />
    </>
  );
}
