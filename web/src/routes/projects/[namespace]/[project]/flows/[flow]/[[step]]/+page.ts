import { redirect } from "@sveltejs/kit";
import { resolve } from "$app/paths";
import {
  projectIdFromParams,
  projectParams,
} from "../../../../../../../vfs/projectId";
import type { PageLoad } from "./$types";

// Step links used to be `/flows/<flow>/<step>`. The player moved under
// `/flows/<flow>/play/<step>` when the editor arrived (`/flows/<flow>/edit`),
// so old links land on the same step, with the pinned revision kept.
export const load: PageLoad = ({ params, url }) => {
  const target = resolve(
    "/projects/[namespace]/[project]/flows/[flow]/play/[[step]]",
    {
      ...projectParams(projectIdFromParams(params)),
      flow: params.flow,
      step: params.step ?? "",
    },
  );
  redirect(307, `${target}${url.search}`);
};
