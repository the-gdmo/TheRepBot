import { getRequestListener } from "@hono/node-server";

import { createServer, getServerPort } from "@devvit/web/server";
import { Hono } from "hono";
import { registerRoutes } from "devvit-routes-helper";
import { routes } from "./routes/routes";
import { logger } from "./core/utils/logger";

const application = new Hono();

registerRoutes(application, routes);
logger.info(`Successfully logged routes`, { routes });

const server = createServer(getRequestListener(application.fetch));
server.on("error", (err) => {
    console.error(`server error; ${err.stack}`);
});

const port = getServerPort();
server.listen(port);
