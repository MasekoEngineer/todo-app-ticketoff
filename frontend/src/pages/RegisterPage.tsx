import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import AuthForm from "../components/AuthForm";
import { api, ApiError } from "../api";
import { useAuth } from "../context/AuthContext";
import type { Credentials } from "../types";

export default function RegisterPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  if (token) return <Navigate to="/protected" replace />;

  const handleSubmit = async (credentials: Credentials) => {
    setIsLoading(true);
    setError(null);
    try {
      await api.register(credentials);
      navigate("/login", { replace: true, state: { registered: true } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setIsLoading(false);
    }
  };

  return (
    <AuthForm
      title="Create your account"
      submitLabel="Create account"
      alternateText="Already registered?"
      alternateLinkLabel="Log in"
      alternateTo="/login"
      isLoading={isLoading}
      error={error}
      confirmPassword
      onSubmit={handleSubmit}
    />
  );
}
