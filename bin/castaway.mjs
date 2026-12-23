#!/usr/bin/env node
import { run } from "../src/launcher.mjs";

process.exitCode = await run(process.argv.slice(2));
