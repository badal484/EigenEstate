import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, type ButtonProps } from "./Button.tsx";

/** A button that asks "Are you sure?" in place before acting (no pop-up window). */
export function ConfirmButton({
  onConfirm,
  question,
  children,
  ...rest
}: ButtonProps & { onConfirm: () => void | Promise<void>; question: string }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button {...rest} onClick={() => setAsking(true)}>
        {children}
      </Button>
    );
  }
  return (
    <span role="group" aria-label={question} className="inline-flex flex-wrap items-center gap-2">
      <span className="text-sm">{question}</span>
      <Button
        size="sm"
        variant="danger"
        loading={rest.loading}
        onClick={async () => {
          await onConfirm();
          setAsking(false);
        }}
      >
        {t("common.confirmYes")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
        {t("common.cancel")}
      </Button>
    </span>
  );
}
