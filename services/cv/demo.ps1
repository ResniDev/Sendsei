# One-command demo: deterministic pipeline -> negative examples -> review reel.
# Run from services\cv (requires the .venv from README setup + ffmpeg on PATH).
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$py = ".venv\Scripts\python.exe"

& $py -m pipeline.run --landmarks spike\sucessTrim_norm.landmarks.json `
    --holds data\holds.demo.json --video spike\sucessTrim_norm.mp4 --out out --self-check
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $py -m pipeline.negatives --evidence out\cv_evidence.json --out out\negative_examples.json
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $py -m pipeline.render_review --evidence out\cv_evidence.json `
    --video spike\sucessTrim_norm.mp4 --out out\review_reel.mp4 --intro
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ""
Write-Host "Demo artifacts ready:"
Write-Host "  out\cv_evidence.json        contract-valid evidence (self-checked)"
Write-Host "  out\negative_examples.json  abstain/qualify cases for the reviewer"
Write-Host "  out\review_reel.mp4         chess.com-style review reel"
