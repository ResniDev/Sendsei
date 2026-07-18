"""Local analysis worker implementing the analysis-job 0.1.0 contract.

Dev stand-in for the Modal deployment: uploads land on local disk instead of
R2 presigned PUTs, and jobs run in a background thread instead of a Modal
function. The HTTP surface is the one apps/web forwards to via
ANALYSIS_PIPELINE_URL.
"""
