# @sendsei/contracts

Versioned contracts shared by the web product and CV worker. Version `0.1.0` is represented as TypeScript in `src/` and as portable JSON Schema in `schemas/`.

`analysis.ts` defines the phone-first, asynchronous boundary: mobile capture metadata, advisory on-device quality measurements, direct resumable uploads with validated completion receipts, job state/progress, analysis evidence input, and an atomic evidence-plus-review result. Runtime validators return path-based errors and enforce terminal-state and evidence-reference invariants.

Contract changes require both owners' approval.
