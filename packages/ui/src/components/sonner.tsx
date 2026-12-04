import { Toaster as Sonner, type ToasterProps } from "sonner";
import { Icon } from "../Icon.tsx";

const Toaster = ({ theme = "system", ...props }: ToasterProps) => {
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        success: <Icon name="success" />,
        info: <Icon name="info" />,
        warning: <Icon name="warning" />,
        error: <Icon name="error" />,
        loading: <Icon name="spinner" className="animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          // Kit type and token colours, not Sonner's system font and dimmed-opacity body.
          toast: "cn-toast border-0! font-sans! text-13! shadow-popover!",
          title: "font-medium! text-fg!",
          description: "text-12! text-muted-foreground! opacity-100!",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
