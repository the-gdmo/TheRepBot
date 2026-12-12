import { DevvitRouteType } from "devvit-routes-helper";
import type { TriggerRoute } from "./route-types";
import { onAppInstall, onAppUpgrade } from "../core/installEvents";
import { onCommentCreate } from "../core/clientCore/triggers/onCommentCreate";
import { onCommentUpdate } from "../core/clientCore/triggers/onCommentUpdate";
import { onPostCreate } from "../core/clientCore/triggers/onPostCreate";

/** Trigger endpoints configured in devvit.json. */
export const triggerRoutes: TriggerRoute[] = [
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onAppInstall",
        path: "/internal/triggers/on-app-install",
        handler: onAppInstall,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onAppUpgrade",
        path: "/internal/triggers/on-app-upgrade",
        handler: onAppUpgrade,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onPostCreate",
        path: "/internal/triggers/on-post-create",
        handler: onPostCreate,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onCommentCreate",
        path: "/internal/triggers/on-comment-create",
        handler: onCommentCreate,
    },
    {
        type: DevvitRouteType.Trigger,
        triggerType: "onCommentUpdate",
        path: "/internal/triggers/on-comment-update",
        handler: onCommentUpdate,
    },
];
