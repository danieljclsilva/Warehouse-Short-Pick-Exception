"use client";

import { useEffect, useId, useRef } from "react";

type Props = {
  title: string;
  message: string;
  cancelLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmDialog({ title, message, cancelLabel, onCancel, onConfirm }: Props) {
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const respond = (callback: () => void) => {
    dialogRef.current?.close();
    callback();
  };

  return (
    <dialog
      ref={dialogRef}
      className="profile-dialog confirm-dialog"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onCancel={(event) => { event.preventDefault(); respond(onCancel); }}
    >
      <h2 id={titleId}>{title}</h2>
      <p id={messageId}>{message}</p>
      <div className="dialog-actions">
        <button type="button" className="secondary-button" onClick={() => respond(onCancel)}>{cancelLabel}</button>
        <button type="button" className="primary-button" onClick={() => respond(onConfirm)}>{title}</button>
      </div>
    </dialog>
  );
}
