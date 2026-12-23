// The two demo accounts. Their password is public on purpose: it stands on the login page and in the README,
// and `npm run seed` puts their projects back as they were.
export const DEMO_PASSWORD = "try-the-demo";
export const DEMO_USERS = [
  { email: "nok@example.com", displayName: "Nok S." },
  { email: "mint@example.com", displayName: "Mint P." },
] as const;
