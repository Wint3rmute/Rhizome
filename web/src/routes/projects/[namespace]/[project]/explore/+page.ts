import { redirect } from "@sveltejs/kit";
import { resolve } from "$app/paths";
import {
  projectIdFromParams,
  projectParams,
} from "../../../../../vfs/projectId";
import { exploreRedirect } from "./redirect";
import type { PageLoad } from "./$types";

// Explore is gone (proposal 0008): send old links to the same view in
// Modeling. An unknown view gets Modeling's usual fallback.
export const load: PageLoad = ({ params, url }) => {
  const base = resolve("/projects/[namespace]/[project]/modeling/[...view]", {
    ...projectParams(projectIdFromParams(params)),
    view: "",
  });
  redirect(307, exploreRedirect(base, url));
};
