import type { AuditStage } from "../../../shared/protocol";

const STEPS: Array<{ stage: AuditStage; label: string }> = [
  { stage: "fetch", label: "Read the page" },
  { stage: "write", label: "Write the audit" },
  { stage: "voice", label: "Finish voiceover & summary" },
];

/** Shows where the pipeline is while an audit runs. */
export function Stepper({ stage }: { stage: AuditStage }) {
  const current = STEPS.findIndex((s) => s.stage === stage);
  return (
    <ol className="stepper" aria-label="Audit progress">
      {STEPS.map((step, i) => {
        const state = i < current ? "complete" : i === current ? "active" : "pending";
        return (
          <li key={step.stage} className={`step ${state}`} aria-current={state === "active" ? "step" : undefined}>
            <span className="step-dot">{state === "complete" ? "✓" : i + 1}</span>
            <span>{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
