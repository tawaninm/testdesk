const MESSAGES = new Map([
  ["cancelled", "You cancelled the login."],
  ["expired", "That login took too long or was opened twice. Please try again."],
  ["unverified", "Your email is not verified there. Verify it with Google or GitHub first, or sign up with a password."],
  ["taken", "This email belongs to an account that uses another login there. Log in the way you did before."],
  ["limited", "Too many tries. Wait a few minutes."],
]);

/** Why a login at Google or GitHub did not work. `reason` comes from the address bar and is never shown itself. */
export function oauthMessage(reason: unknown): string {
  return (typeof reason === "string" && MESSAGES.get(reason)) || "Google or GitHub did not answer. Please try again.";
}
