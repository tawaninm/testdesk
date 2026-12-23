import type { LocationQueryValue, RouteLocationNormalized, RouteLocationRaw, Router } from "vue-router";

/** The login page, remembering the page that was asked for. */
export function loginFor(wanted: RouteLocationNormalized): RouteLocationRaw {
  return { name: "login", query: wanted.name === "projects" ? {} : { next: wanted.fullPath } };
}

/** Where to go after logging in. `next` comes from the address bar, so only a page of this app counts. */
export function afterLogin(router: Router, next: LocationQueryValue | LocationQueryValue[] | undefined): RouteLocationRaw {
  if (typeof next === "string" && /^\/(?![/\\])/.test(next)) {
    const page = router.resolve(next);
    if (page.name !== "login" && page.name !== "not-found" && page.matched.length > 0) {
      return page.name === "verify-email" ? page.path : page.fullPath; // the hash of a mail link is its token
    }
  }
  return { name: "projects" };
}
