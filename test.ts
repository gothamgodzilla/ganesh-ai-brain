import { GaneshOrchestrator } from "./src/ganeshOrchestrator";

const ganesh = new GaneshOrchestrator();

(async () => {
  const run: any = await ganesh.handle("Evaluate these 3 features for Mangasm: episodic unlocks, creator tipping, offline reading");
  console.log("Ganesh run:", { id: run.id, agent: run.agent, verdict: run.verdict, error: run.error });
  console.log("Governor L3:", run.governor?.L3_uncertainty);
})();
