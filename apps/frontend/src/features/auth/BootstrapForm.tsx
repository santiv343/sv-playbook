import type { FormEvent } from "react";

// One-use bootstrap token form (PKG-020). The token is only ever read from
// the form on submit and posted to /api/auth/bootstrap; it is never stored
// in state, rendered back, or prefilled.
export interface BootstrapFormProps {
  pending: boolean;
  errorMessage: string | null;
  onSubmitToken: (token: string) => void;
}

export function BootstrapForm({
  pending,
  errorMessage,
  onSubmitToken,
}: BootstrapFormProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const token = data.get("token");
    if (typeof token === "string" && token.length > 0) {
      onSubmitToken(token);
    }
  }

  return (
    <form data-auth-form="bootstrap" onSubmit={handleSubmit}>
      <label>
        Bootstrap token
        <input
          name="token"
          type="password"
          autoComplete="off"
          required
          disabled={pending}
        />
      </label>
      <button type="submit" disabled={pending}>
        Start session
      </button>
      {errorMessage !== null && (
        <p role="alert" data-auth-error="true">
          {errorMessage}
        </p>
      )}
    </form>
  );
}
