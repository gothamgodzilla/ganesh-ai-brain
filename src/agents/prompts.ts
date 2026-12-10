// Prompts live in agent/prompts.mjs so the Express brain-server, MCP server and this
// TypeScript orchestrator share one source of truth.
// @ts-ignore — plain ESM module
export { AGENT_PROMPTS, OUTPUT_CONTRACT, CRITIC_PROMPT, ROUTER_PROMPT } from "../../agent/prompts.mjs";
