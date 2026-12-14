param([switch]$Check)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$utf8 = [System.Text.UTF8Encoding]::new($false)

function Set-GeneratedFile {
    param([string]$Path, [byte[]]$Bytes)

    if ($Check) {
        if (!(Test-Path -LiteralPath $Path -PathType Leaf) -or
            [Convert]::ToBase64String([IO.File]::ReadAllBytes($Path)) -ne [Convert]::ToBase64String($Bytes)) {
            throw "Generated file is missing or out of date: $Path"
        }
        return
    }

    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $Path))
    [IO.File]::WriteAllBytes($Path, $Bytes)
}

$skills = 'grill-me', 'to-spec', 'to-tickets', 'tdd', 'ponytail', 'implement', 'code-review'
foreach ($skill in $skills) {
    $source = Join-Path $root ".agents/skills/$skill"
    $destination = Join-Path $root ".claude/skills/$skill"
    if (!(Test-Path -LiteralPath (Join-Path $source 'SKILL.md') -PathType Leaf)) {
        throw "Skill source is missing: $skill"
    }
    $sourceFiles = Get-ChildItem -LiteralPath $source -File -Recurse -Force
    foreach ($file in $sourceFiles) {
        $relative = $file.FullName.Substring($source.Length + 1)
        Set-GeneratedFile (Join-Path $destination $relative) ([IO.File]::ReadAllBytes($file.FullName))
    }
    $destinationFiles = Get-ChildItem -LiteralPath $destination -File -Recurse -Force
    if (@($sourceFiles).Count -ne @($destinationFiles).Count) {
        throw "The generated copy of $skill contains extra files. Review the directory before syncing."
    }
}

$roles = Get-Content -LiteralPath (Join-Path $root 'agents/roles.json') -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($role in $roles) {
    $name = $role.name | ConvertTo-Json -Compress
    $description = $role.description | ConvertTo-Json -Compress
    $instructions = $role.instructions -join "`n"
    $tomlInstructions = $instructions | ConvertTo-Json -Compress
    $codex = "name = $name`ndescription = $description`ndeveloper_instructions = $tomlInstructions`n"
    $claude = "---`nname: $name`ndescription: $description`n---`n`n$instructions`n"
    Set-GeneratedFile (Join-Path $root ".codex/agents/$($role.name).toml") ($utf8.GetBytes($codex))
    Set-GeneratedFile (Join-Path $root ".claude/agents/$($role.name).md") ($utf8.GetBytes($claude))
}
