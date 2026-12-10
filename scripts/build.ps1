$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
& (Join-Path $PWD 'node_modules/.bin/esbuild.cmd') panel/main.src.js --bundle --platform=browser --format=iife --outfile=panel/main.js
if ($LASTEXITCODE -ne 0) { throw 'Panel build failed' }
dotnet publish user-reader-src/Xandio.UserReader.csproj -c Release -o user-reader --nologo
if ($LASTEXITCODE -ne 0) { throw 'Reader build failed' }
