import { createActor } from "xstate";
import { ganeshMachine } from "./ganesh.machine";
// @ts-ignore — plain ESM module shared with brain-server
import { GaneshAgent } from "../agent/wrapper.mjs";

type GovernedRun = {
  id: string;
  agent: string | null;
  verdict: string;
  error: string | null;
  [key: string]: unknown;
};

/**
 * GaneshOrchestrator drives the hierarchical + parallel XState machine.
 * Each handle() call:
 *   1. runs one governed cycle through the agent wrapper (L1–L6 Evidence Governor)
 *   2. feeds the result through a fresh machine actor (Main / Safety / Memory / AgentOrchestrator)
 */
export class GaneshOrchestrator {
  private agent: any;
  private lastActor?: ReturnType<typeof createActor<typeof ganeshMachine>>;

  constructor(options: Record<string, unknown> = {}) {
    this.agent = new GaneshAgent(options);
  }

  async handle(input: any, opts: { agent?: string; payload?: unknown } = {}): Promise<GovernedRun | { ok: false; error: unknown }> {
    const text = typeof input === "string" ? input : input?.input ?? JSON.stringify(input);
    const run: GovernedRun = await this.agent.run({
      input: text,
      agent: opts.agent ?? input?.agent,
      payload: opts.payload ?? input?.payload,
      requestedBy: "orchestrator"
    });

    const actor = createActor(ganeshMachine);
    this.lastActor = actor;
    actor.start();

    return new Promise((resolve) => {
      const sub = actor.subscribe((state) => {
        if (state.matches({ main: "responding" })) {
          sub.unsubscribe();
          actor.stop();
          resolve(state.context.result ?? run);
        }
        if (state.matches({ main: "error" })) {
          sub.unsubscribe();
          actor.stop();
          resolve({ ok: false, error: run.error ?? state.context.error });
        }
      });
      actor.send({
        type: "INPUT",
        value: { text, intent: run.agent ?? "general", agent: run.agent ?? "GaneshCore", result: run, safe: !run.error }
      });
    });
  }

  /** Delegate straight to a named sub-agent (skips L2 routing). */
  delegate(agent: string, payload?: any, input = `Delegated task for ${agent}`) {
    return this.handle(input, { agent, payload });
  }

  decide(runId: string, decision: "approve" | "reject", note = "") {
    return this.agent.decide(runId, { decision, note, decidedBy: "orchestrator-human" });
  }

  listAgents() {
    return this.agent.listAgents();
  }

  getState() {
    return this.lastActor?.getSnapshot();
  }

  reset() {
    this.lastActor?.send({ type: "RESET" });
  }
}
