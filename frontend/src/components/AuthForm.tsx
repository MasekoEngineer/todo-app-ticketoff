import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import Spinner from "./Spinner";
import Brand from "./Brand";
import type { Credentials } from "../types";

interface AuthFormProps {
  title: string;
  submitLabel: string;
  alternateText: string;
  alternateLinkLabel: string;
  alternateTo: string;
  isLoading: boolean;
  error: string | null;
  notice?: string | null;
  confirmPassword?: boolean;
  onSubmit: (credentials: Credentials) => void;
}

export default function AuthForm(props: AuthFormProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (props.isLoading) return;
    if (!username.trim() || !password) {
      setLocalError("Enter your username and password.");
      return;
    }
    if (props.confirmPassword && !/^[A-Za-z0-9_.-]{3,32}$/.test(username.trim())) {
      setLocalError("Use 3–32 letters, numbers, dots, underscores or hyphens.");
      return;
    }
    if (props.confirmPassword && (password.length < 8 || password.length > 256)) {
      setLocalError("Your password must be 8–256 characters.");
      return;
    }
    if (props.confirmPassword && password !== confirm) {
      setLocalError("Passwords do not match.");
      return;
    }
    setLocalError(null);
    props.onSubmit({ username: username.trim(), password });
  };

  const error = localError ?? props.error;

  return (
    <main className="auth-layout">
      <aside className="auth-aside">
        <Brand />
        <div>
          <h1>Organize your day.</h1>
          <p>A private workspace to capture what matters, finish what you start, and keep track of your day.</p>
        </div>
      </aside>
      <section className="auth-main">
        <div className="mobile-brand"><Brand /></div>
        <form className="auth-panel" onSubmit={handleSubmit} noValidate aria-busy={props.isLoading}>
          <h2>{props.title}</h2>
          <p className="muted auth-subtitle">{props.confirmPassword ? "Create an account to start your personal task list." : "Welcome back. Sign in to see your tasks."}</p>
          {props.notice && <p className="alert alert-ok" role="status">{props.notice}</p>}
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          <label htmlFor="username">Username</label>
          <input id="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
            value={username} onChange={(e) => {setUsername(e.target.value); setLocalError(null);}}
            disabled={props.isLoading} required maxLength={100}
            placeholder="e.g. alex" aria-describedby={props.confirmPassword ? "username-hint" : undefined}/>
          {props.confirmPassword && <small id="username-hint">3–32 letters, numbers, dots, underscores or hyphens.</small>}
          <label htmlFor="password">Password</label>
          <div className="password-wrap">
            <input id="password" type={showPassword ? "text" : "password"}
              autoComplete={props.confirmPassword ? "new-password" : "current-password"}
              value={password} onChange={(e) => {setPassword(e.target.value); setLocalError(null);}}
              disabled={props.isLoading} required maxLength={256}
              placeholder="Enter password" aria-describedby={props.confirmPassword ? "password-hint" : undefined}/>
            <button type="button" className="text-button show-password" onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}
              disabled={props.isLoading}>{showPassword ? "Hide" : "Show"}</button>
          </div>
          {props.confirmPassword && <small id="password-hint">At least 8 characters.</small>}
          {props.confirmPassword && <>
            <label htmlFor="confirm">Confirm password</label>
            <input id="confirm" type={showPassword ? "text" : "password"} autoComplete="new-password"
              value={confirm} onChange={(e) => {setConfirm(e.target.value); setLocalError(null);}}
              disabled={props.isLoading} required maxLength={256} placeholder="Repeat password"/>
          </>}
          <button type="submit" className="btn btn-primary auth-submit" disabled={props.isLoading}>
            {props.isLoading ? <><Spinner label="Submitting" /> Please wait…</> : props.submitLabel}
          </button>
          <p className="alt">{props.alternateText} <Link to={props.alternateTo}>{props.alternateLinkLabel}</Link></p>
        </form>
      </section>
    </main>
  );
}
