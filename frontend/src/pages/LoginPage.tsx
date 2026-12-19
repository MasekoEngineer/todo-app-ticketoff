import { useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import AuthForm from "../components/AuthForm";
import { api, ApiError } from "../api";
import { useAuth } from "../context/AuthContext";
import type { Credentials } from "../types";

interface LocationState {
  registered?: boolean;
  expired?: boolean;
}

export default function LoginPage() {
  const { token, signIn, sessionExpired } = useAuth();
  const location = useLocation();
  const state = location.state as LocationState | null;

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  if (token) return <Navigate to="/protected" replace />;

  const handleSubmit = async (credentials: Credentials) => {
    setIsLoading(true);
    setError(null);
    try {
      const { token: newToken } = await api.login(credentials);
      signIn(newToken);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setIsLoading(false);
    }
  };

  return (
    <AuthForm
      title="Log in"
      submitLabel="Log in"
      alternateText="No account yet?"
      alternateLinkLabel="Create one"
      alternateTo="/register"
      isLoading={isLoading}
      error={error}
      notice={state?.registered ? "Account created. Log in to continue." : (state?.expired || sessionExpired) ? "Your session has ended. Please log in again." : null}
      onSubmit={handleSubmit}
    />
  );
}
