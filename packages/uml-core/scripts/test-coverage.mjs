import { test } from "./lib/tasks.mjs";

test(["--coverage", "--tagsFilter", "unit || mock"]);
