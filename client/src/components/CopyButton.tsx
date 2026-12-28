import { useEffect, useState } from "react";

interface CopyButtonProps {
  value: string;
  label: string;
  variant?: "primary" | "secondary";
}

export function CopyButton({
  value,
  label,
  variant = "secondary",
}: CopyButtonProps) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  useEffect(() => {
    if (status === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("error");
    }
  };

  const buttonText =
    status === "copied" ? "Copied" : status === "error" ? "Copy failed" : label;

  return (
    <button
      type="button"
      className={variant === "primary" ? "btn btn-primary" : "btn btn-secondary"}
      onClick={() => void handleCopy()}
      aria-live="polite"
    >
      {buttonText}
    </button>
  );
}
