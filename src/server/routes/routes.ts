import type { DevvitRouteDefinition } from "devvit-routes-helper";
import { apiRoutes, externalEndpointRoutes } from "./api";
import { triggerRoutes } from "./triggers";
import { validatorRoutes } from "./validators";
import { taskRoutes } from "./tasks";
import { menuRoutes } from "./menu";
import { formRoutes } from "./forms";

/**
 * All routes registered by devvit-routes-helper.
 * Keep this list aligned with the endpoint paths and identifiers in devvit.json.
 */
export const routes: DevvitRouteDefinition = [
    ...externalEndpointRoutes,
    ...apiRoutes,
    ...triggerRoutes,
    ...validatorRoutes,
    ...taskRoutes,
    ...menuRoutes,
    ...formRoutes,
];
