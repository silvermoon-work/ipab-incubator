import { tsc } from "./lib/tasks.mjs";

tsc(["--noEmit", "--project", "tsconfig.json"]);
