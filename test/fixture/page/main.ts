import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { Counter } from "./Counter.ts";

const root = document.querySelector("#root");
if (root === null) throw new Error("The page has no #root.");
Effect.runFork(Layer.launch(BrowserHost.mount(Counter, {}, root)));
