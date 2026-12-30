import { Eye, EyeOff } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { ApiClientError, type ApiClient } from "./api.js";

export const AuthPage = ({
  apiClient,
  onRegistered,
  handoff,
}: {
  apiClient: ApiClient;
  handoff?: React.ReactNode;
  onRegistered?: (plan: "FREE" | "PRO") => void;
}) => {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"login" | "customer" | "register">("login");
  const [plan, setPlan] = useState<"FREE" | "PRO">("FREE");
  const [visible, setVisible] = useState(false);
  const signup = useQuery({
    queryKey: ["commercial-signup-status"],
    queryFn: apiClient.getCommercialSignupStatus,
    retry: false,
  });
  const [error, setError] = useState<string | null>(null);

  const authenticate = useMutation({
    mutationFn: async (form: FormData) => {
      const emailValue = form.get("email");
      const passwordValue = form.get("password");
      const displayNameValue = form.get("displayName");
      const email = typeof emailValue === "string" ? emailValue : "";
      const password = typeof passwordValue === "string" ? passwordValue : "";
      return mode === "login"
        ? apiClient.login({ email, password })
        : (mode === "customer" ? apiClient.registerCustomer : apiClient.register)({
            email,
            password,
            displayName: typeof displayNameValue === "string" ? displayNameValue : "",
          });
    },
    onSuccess: async (result) => {
      await queryClient.cancelQueries();
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== "auth-session",
      });
      queryClient.setQueryData(["auth-session"], {
        authenticated: true,
        user: result.user,
        session: result.session,
      });
      setError(null);
      if (mode !== "login") onRegistered?.(mode === "customer" ? plan : "FREE");
      await queryClient.invalidateQueries({ queryKey: ["auth-session"] });
    },
    onError: (reason) => {
      setError(
        reason instanceof ApiClientError
          ? reason.message
          : "Authentication could not be completed.",
      );
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    authenticate.mutate(new FormData(event.currentTarget));
  };

  return (
    <main className="auth-shell">
      <section className="auth-card" aria-labelledby="auth-heading">
        <div>
          <p className="product-kicker">Athena OS</p>
          <span className="product-name">Athena Control</span>
        </div>
        <div className="auth-copy">
          <p className="eyebrow">Account access</p>
          <h1 id="auth-heading">
            {mode === "login"
              ? "Sign in to Athena"
              : mode === "customer"
                ? "Create your Athena account"
                : "Create the initial private owner"}
          </h1>
          <p>
            Create a personal account or sign in. Private workspace administration
            requires separate authority.
          </p>
        </div>
        <form onSubmit={submit}>
          {mode === "customer" && (
            <fieldset className="signup-plan">
              <legend>Choose a plan</legend>
              {(["FREE", "PRO"] as const).map(item => (
                <button key={item} type="button" aria-pressed={plan === item}
                  disabled={authenticate.isPending} onClick={() => setPlan(item)}>
                  {item === "FREE" ? "Free" : "Pro"}
                </button>
              ))}
              <small>{plan === "PRO"
                ? "Confirm Pro at the end of setup. No card or payment required."
                : "Start with Free. You can upgrade later in Settings."}</small>
            </fieldset>
          )}
          {mode !== "login" ? (
            <label>
              Display name
              <input autoComplete="name" name="displayName" required type="text" />
            </label>
          ) : null}
          <label>
            Email
            <input autoComplete="email" name="email" required type="email" />
          </label>
          <label>
            Password
            <span style={{position:"relative",display:"block"}}>
            <input
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={mode !== "login" ? 12 : undefined}
              name="password"
              required
              type={visible ? "text" : "password"}
              style={{paddingRight: 48, width:"100%"}}
            />
            <button type="button" aria-label={visible ? "Hide password" : "Show password"}
              style={{position:"absolute",right:0,top:0,height:"100%",width:44,background:"transparent",color:"inherit",border:0}}
              onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={18}/> : <Eye size={18}/>}
            </button>
            </span>
          </label>
          {mode !== "login" ? (
            <p className="field-help">
              Use at least 12 characters with uppercase, lowercase, number, and symbol.
            </p>
          ) : null}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <button
            disabled={
              authenticate.isPending ||
              (mode === "customer" && signup.data?.enabled !== true)
            }
            type="submit"
          >
            {authenticate.isPending
              ? "Please wait…"
              : mode === "login"
                ? "Sign in"
                : mode === "customer"
                  ? "Create account"
                  : "Create owner"}
          </button>
        </form>
        {mode === "login" && handoff}
        {mode === "login" ? (
          <>
            <button
              className="text-button"
              type="button"
              onClick={() => {
                setError(null);
                setMode("customer");
              }}
            >
              Create an account
            </button>
            <details>
              <summary>Private workspace setup</summary>
              <button
                className="text-button"
                type="button"
                onClick={() => {
                  setError(null);
                  setMode("register");
                }}
              >
                Create the initial owner account
              </button>
            </details>
          </>
        ) : (
          <button
            className="text-button"
            type="button"
            onClick={() => {
              setError(null);
              setMode("login");
            }}
          >
            Already registered? Sign in
          </button>
        )}
        {mode === "customer" && signup.data?.enabled !== true && (
          <p role="status">
            Customer registration is currently unavailable on this server.
          </p>
        )}
        <div className="notice" role="note">
          Use a trusted device and log out when you’re finished.
        </div>
      </section>
    </main>
  );
};
