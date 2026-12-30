# Launches Opensky configured for Gemini 4 Live using the live GEMINI_API_KEY environment variable.
# No API key is stored in this file.
$ErrorActionPreference = "Stop"

if (-not $env:GEMINI_API_KEY) {
    Write-Warning "GEMINI_API_KEY is not set in this environment."
}

Set-Location -LiteralPath $PSScriptRoot
npm start
