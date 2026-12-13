import type { PageLoad } from "./$types";
import { projectIdFromParams } from "../../../../../../vfs/projectId";

export const load: PageLoad = ({ params }) => {
  return {
    projectId: projectIdFromParams(params),
    diagramParam: params.diagram,
  };
};
