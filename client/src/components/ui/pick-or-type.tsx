"use client";

import React, { useState } from "react";

const NEW = "__new__";

/**
 * A dropdown that always shows every option, with a last entry for typing one
 * that is not there yet. A browser's own suggestion list hides all but the
 * matching option once something is chosen.
 */
export function PickOrType({ id, value, onChange, options, emptyLabel = "None", newLabel = "+ Type a new one", newFieldLabel, maxLength, placeholder, className }: {
  id: string; value: string; onChange: (value: string) => void; options: readonly string[];
  emptyLabel?: string; newLabel?: string; newFieldLabel: string; maxLength?: number; placeholder?: string; className: string;
}) {
  const [typing, setTyping] = useState(false);
  const known = !value || options.includes(value);
  return (
    <>
      <select id={id} className={className} value={typing ? NEW : value}
        onChange={(e) => {
          const next = e.target.value;
          setTyping(next === NEW);
          onChange(next === NEW ? "" : next);
        }}>
        <option value="">{emptyLabel}</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
        {!typing && !known ? <option value={value}>{value}</option> : null}
        <option value={NEW}>{newLabel}</option>
      </select>
      {typing ? (
        <input autoFocus aria-label={newFieldLabel} maxLength={maxLength} placeholder={placeholder} value={value}
          onChange={(e) => onChange(e.target.value)} className={`${className} mt-2`} />
      ) : null}
    </>
  );
}
