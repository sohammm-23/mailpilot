/**
 * Public surface of the v2 workflow engine (see docs/PLAN.md).
 *
 * Integration modules register into `createRegistry`; the runner is the only
 * entry point that executes a workflow; `undoStep` reverses one side effect.
 */
export * from "./types";
export * from "./template";
export * from "./conditions";
export * from "./registry";
export * from "./store";
export * from "./runner";
export * from "./undo";
export * from "./context";
export * from "./preconditions";
export * from "./describe";
export * from "./migrate-v1";
export * from "./app";
