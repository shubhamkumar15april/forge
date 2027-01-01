"use client";

import React from "react";

/**
 * Last-resort boundary when the root layout itself throws.
 * Must render its own <html> and <body> with self-contained inline styling.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1.5rem",
          fontFamily: "system-ui, -apple-system, sans-serif",
          background: "#F4F6FB",
          color: "#0F172A",
        }}
      >
        <div
          role="alert"
          style={{
            width: "100%",
            maxWidth: "30rem",
            borderRadius: "1rem",
            border: "1px solid #E4E8F0",
            background: "#FFFFFF",
            padding: "1.5rem",
            boxShadow: "0 10px 28px -18px rgba(15, 23, 42, 0.22)",
          }}
        >
          <h1 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600 }}>Something went wrong</h1>
          <p style={{ margin: "0.5rem 0 0", fontSize: "0.875rem", lineHeight: 1.5, color: "#4F5A6E" }}>
            Forge could not finish rendering this screen. Retry loading, or return to the Studio Desk.
          </p>
          {error.digest ? (
            <p
              style={{
                margin: "0.75rem 0 0",
                fontSize: "0.75rem",
                fontFamily: "ui-monospace, monospace",
                color: "#4F5A6E",
              }}
            >
              Reference: {error.digest}
            </p>
          ) : null}
          <div style={{ marginTop: "1.25rem", display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={reset}
              style={{
                minHeight: "2.5rem",
                borderRadius: "0.6875rem",
                border: 0,
                background: "#2457E6",
                color: "#FFFFFF",
                padding: "0 1rem",
                fontSize: "0.875rem",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Try again
            </button>
            <a
              href="/overview"
              style={{
                minHeight: "2.5rem",
                display: "inline-flex",
                alignItems: "center",
                borderRadius: "0.6875rem",
                border: "1px solid #CCD3DE",
                background: "#FFFFFF",
                color: "#0F172A",
                padding: "0 1rem",
                fontSize: "0.875rem",
                fontWeight: 500,
                textDecoration: "none",
              }}
            >
              Back to Studio Desk
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
