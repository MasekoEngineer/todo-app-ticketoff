import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

const TOKEN_KEY = "todo_token";

interface AuthContextValue {
  token: string | null;
  signIn: (token: string) => void;
  signOut: (expired?: boolean) => void;
  sessionExpired: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(readStoredToken);
  const [sessionExpired, setSessionExpired] = useState(false);

  const signIn = useCallback((value: string) => {
    try {
      localStorage.setItem(TOKEN_KEY, value);
    } catch {
      // Storage unavailable: the session lasts until the page reloads.
    }
    setSessionExpired(false);
    setToken(value);
  }, []);

  const signOut = useCallback((expired = false) => {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Ignore.
    }
    setSessionExpired(expired);
    setToken(null);
  }, []);

  const value = useMemo(() => ({ token, signIn, signOut, sessionExpired }), [token, signIn, signOut, sessionExpired]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
