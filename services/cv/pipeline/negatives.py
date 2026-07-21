"""Extract negative examples from cv_evidence.json for the review-model side.

Collects the moments where the pipeline itself downgraded or abstained —
low/insufficient-evidence phases and flags, non-confirmed contacts — into
one deterministic pack. The GPT reviewer (partner's side) uses these as
grounding for when it must qualify or abstain rather than interpret.

Strictly read-only over the evidence document: every entry quotes fields the
pipeline already emitted (statuses, qualities, reasons, windows). It adds no
new observations, no narrative, and no claims about the climb.

Usage:
    python -m pipeline.negatives --evidence out/cv_evidence.json \
        --out out/negative_examples.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

# Cases that are known gaps rather than extractable examples. Facts about the
# dataset, not about any climb.
DOCUMENTED_GAPS = [
    "moved-camera example: no clip with camera motion between attempts has "
    "been recorded; the planned fallback (4 wall-anchor clicks -> planar "
    "homography) is documented in GABO_PLAN.md but undemonstrated.",
    "failed-attempt example: no failed attempt has been recorded; the failed "
    "slot in the evidence document duplicates the reference attempt.",
]

LOW_QUALITIES = ("low", "insufficient")


def build(doc: dict) -> dict:
    cases: list[dict] = []
    for attempt_key, attempt in doc.get("attempts", {}).items():
        for phase in attempt.get("phases", []):
            base = {"attempt": attempt_key, "phase_id": phase["phase_id"],
                    "window": {"start_ms": phase["start_ms"], "end_ms": phase["end_ms"]}}
            if phase.get("evidence_quality") in LOW_QUALITIES:
                cases.append({**base, "case": "low_quality_phase",
                              "evidence_quality": phase["evidence_quality"],
                              "reasons": phase.get("low_quality_reasons", [])})
            for contact in phase.get("contacts", []):
                if contact.get("status") != "confirmed":
                    cases.append({**base, "case": "non_confirmed_contact",
                                  "limb": contact.get("limb"),
                                  "hold_id": contact.get("hold_id"),
                                  "status": contact.get("status"),
                                  "confidence": contact.get("confidence")})
            for flag in phase.get("flags", []):
                if flag.get("evidence_quality") in LOW_QUALITIES:
                    cases.append({**base, "case": "low_quality_flag",
                                  "kind": flag.get("kind"),
                                  "window": flag.get("window", base["window"]),
                                  "limbs": flag.get("limbs", []),
                                  "hold_ids": flag.get("hold_ids", []),
                                  "evidence_quality": flag.get("evidence_quality"),
                                  "reasons": flag.get("quality_reasons", [])})
    return {
        "purpose": "Moments where the deterministic pipeline downgraded or "
                   "abstained; grounding for when the reviewer must qualify "
                   "or abstain instead of interpreting.",
        "pipeline_version": doc.get("pipeline_version"),
        "evidence_hash": doc.get("evidence_hash"),
        "cases": cases,
        "documented_gaps": DOCUMENTED_GAPS,
        "limitations": doc.get("limitations", []),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--evidence", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()

    doc = json.loads(args.evidence.read_text(encoding="utf-8"))
    pack = build(doc)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(pack, indent=2), encoding="utf-8")
    print(f"Negative examples: {len(pack['cases'])} cases, "
          f"{len(pack['documented_gaps'])} documented gaps -> {args.out}")


if __name__ == "__main__":
    main()
