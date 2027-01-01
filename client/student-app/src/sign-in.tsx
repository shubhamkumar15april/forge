import { useState, type FormEvent } from "react";
import type { AppBrand } from "@/lib/student-app/config";
import { ApiError } from "./lib/api";
import { choosePassword, signIn } from "./lib/store";
import { Animation } from "./components";

export function Logo({ brand }: { brand: AppBrand | null }) {
  return brand?.logoDataUrl
    ? <img className="logo" src={brand.logoDataUrl} alt="" />
    : <span className="logo letter" aria-hidden="true">{(brand?.shortName ?? "Forge")[0]}</span>;
}

/** Sign in, and the first-time "choose your own password" step that follows it. */
export function SignIn({ brand, notice, newPassword, onCancel }: { brand: AppBrand | null; notice?: string | null; newPassword: boolean; onCancel?: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (newPassword) await choosePassword(email, password, next);
      else await signIn(email.trim(), password);
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };
  // After an app restart in the middle of this step the typed details are gone, so ask for them again.
  const askCurrent = !newPassword || !email || !password || Boolean(error);

  return (
    <main className="sign-in">
      <div className="sign-in-stage"><Animation name="spotlight" className="banner-animation" /><Logo brand={brand} /></div>
      <h1>{newPassword ? "Choose your password" : brand?.name ?? "Your dance academy"}</h1>
      <p>{newPassword ? "Replace the password the academy gave you. Use at least 12 characters." : "Sign in with your email. Your first password is your mobile number, unless the front desk gave you another."}</p>
      {notice && !error ? <p className="alert" role="status">{notice}</p> : null}
      <form onSubmit={submit}>
        {askCurrent ? <>
          <label className="field">Email
            <input type="email" name="email" autoComplete="username" autoCapitalize="none" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="field">{newPassword ? "Current password" : "Password"}
            <input type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        </> : null}
        {newPassword ? <label className="field">New password
          <input type="password" name="new-password" autoComplete="new-password" required minLength={12} value={next} onChange={(e) => setNext(e.target.value)} /></label> : null}
        {error ? <p className="alert bad" role="alert">{error}</p> : null}
        <button className="button" disabled={busy}>{busy ? "Please wait…" : newPassword ? "Save password" : "Sign in"}</button>
        {onCancel ? <button type="button" className="text-button" onClick={onCancel}>Not now</button>
          : <small>Forgot your password? The front desk can reset it.</small>}
      </form>
    </main>
  );
}
