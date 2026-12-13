import { run } from "./lib/tasks.mjs";
run("typescript/bin/tsc", ["--noEmit", "--project", "tsconfig.json"]);
run("typescript/bin/tsc", ["--noEmit", "--project", "tsconfig.server.json"]);
run("typescript/bin/tsc", ["--noEmit", "--project", "tsconfig.web.json"]);
