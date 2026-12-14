"use client";

import Modal from "@leafygreen-ui/modal";
import { palette } from "@leafygreen-ui/palette";

// Asks before a one-way action, in place of the browser's own confirm box.
// LeafyGreen's modal does the overlay, focus and Escape handling; what is inside
// is styled like the rest of the dashboard.
//
// `busy` holds the dialog open while the action runs; `error` shows the reason
// it failed and leaves the dialog up so the action can be retried.
const BUTTON = {
  borderRadius: 6,
  fontFamily: "monospace",
  fontSize: 12,
  padding: "9px 16px",
};

const TONES = {
  primary: { backgroundColor: "#166534", border: "1px solid #22c55e" },
  danger: { backgroundColor: "#7f1d1d", border: "1px solid #ef4444" },
};

export default function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = "Confirm",
  busyLabel = "Working…",
  danger = false,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal
      darkMode
      open={open}
      setOpen={(next) => { if (!next) onCancel?.(); }}
      shouldClose={() => !busy}
      size="small"
      className="confirm-dialog"
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ color: palette.white, fontFamily: "monospace", fontSize: 15, fontWeight: 700, margin: 0, paddingRight: 24, lineHeight: 1.4 }}>
          {title}
        </h2>
        <p style={{ color: palette.gray.light1, fontSize: 13, lineHeight: 1.6, margin: 0 }}>
          {children}
        </p>
        {error && (
          <div role="alert" style={{ color: palette.red.light1, fontFamily: "monospace", fontSize: 12 }}>
            ⚠ {error}
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
          <button
            onClick={onCancel}
            disabled={busy}
            style={{
              ...BUTTON,
              background: "none",
              border: `1px solid ${palette.gray.dark1}`,
              color: palette.gray.light1,
              letterSpacing: "0.04em",
              cursor: busy ? "not-allowed" : "pointer",
              opacity: busy ? 0.5 : 1,
            }}
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            style={{
              ...BUTTON,
              ...(danger ? TONES.danger : TONES.primary),
              color: palette.white,
              fontWeight: 700,
              letterSpacing: "0.06em",
              cursor: busy ? "not-allowed" : "pointer",
              opacity: busy ? 0.5 : 1,
            }}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
