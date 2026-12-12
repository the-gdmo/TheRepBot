import { DevvitRouteType } from "devvit-routes-helper";
import type { DevvitRouteDefinition } from "devvit-routes-helper";

// devvit-routes-helper exports the complete route union, but not its individual
// member aliases. Derive the member types from that public union.
type Route = DevvitRouteDefinition[number];

export type TriggerRoute = Extract<Route, { type: DevvitRouteType.Trigger }>;
export type TaskRoute = Extract<Route, { type: DevvitRouteType.Task }>;
export type ValidatorRoute = Extract<
    Route,
    { type: DevvitRouteType.SettingsValidator }
>;
export type MenuRoute = Extract<Route, { type: DevvitRouteType.Menu }>;
export type FormRoute = Extract<Route, { type: DevvitRouteType.Form }>;
export type ApiRoute = Extract<Route, { type: DevvitRouteType.Api }>;
export type ExternalEndpointRoute = Extract<
    Route,
    { type: DevvitRouteType.ExternalEndpoint }
>;
