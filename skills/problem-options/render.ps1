<#
.SYNOPSIS
    Renders a problem-options JSON file into the standard HTML page.

.DESCRIPTION
    Reads the JSON file, checks its shape, and writes the JSON into the
    template.html placeholder. The page draws one card per problem, one
    clickable box per option, and a reply bar that builds "1B, 2A".

.PARAMETER Json
    Path to the JSON file. Shape: see example.json next to this script.

.PARAMETER Out
    Path of the HTML file to write. Default: the JSON path with .html.

.PARAMETER NoOpen
    Do not open the HTML file in the default browser.

.EXAMPLE
    .\render.ps1 -Json C:\temp\options.json
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Json,
    [string]$Out,
    [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'

$templatePath = Join-Path $PSScriptRoot 'template.html'
$placeholder = '/*__PROBLEM_DATA__*/'

$jsonPath = (Resolve-Path -LiteralPath $Json).Path
$jsonText = [System.IO.File]::ReadAllText($jsonPath, [System.Text.Encoding]::UTF8)

try {
    $data = $jsonText | ConvertFrom-Json
} catch {
    throw "The JSON file '$jsonPath' does not parse: $($_.Exception.Message)"
}

# Option letters by order: A to Z, then AA, AB and so on. There is no limit.
function Get-OptionLetter($Option, [int]$Index) {
    if ($Option.letter) { return "$($Option.letter)".ToUpper() }
    $name = ''
    for ($k = $Index + 1; $k -gt 0; $k = [int][Math]::Floor(($k - 1) / 26)) {
        $name = [string][char](65 + ($k - 1) % 26) + $name
    }
    return $name
}

# Check the shape so a bad file fails here, not as a blank page.
$errors = New-Object System.Collections.Generic.List[string]
if (-not $data.problems -or @($data.problems).Count -eq 0) {
    $errors.Add('"problems" is missing or empty.')
}
$n = 0
foreach ($p in @($data.problems)) {
    $n++
    if (-not $p.title) { $errors.Add("Problem ${n}: ""title"" is missing.") }
    $options = @($p.options | Where-Object { $null -ne $_ })
    if ($options.Count -eq 0) {
        $errors.Add("Problem ${n}: ""options"" is missing or empty.")
    }
    $letters = @()
    for ($i = 0; $i -lt $options.Count; $i++) {
        $o = $options[$i]
        if (-not $o.action) { $errors.Add("Problem ${n}, option $($i + 1): ""action"" is missing.") }
        $letter = Get-OptionLetter $o $i
        $letters += $letter
    }
    if ($p.recommended -and ($letters -notcontains "$($p.recommended)".ToUpper())) {
        $errors.Add("Problem ${n}: ""recommended"" is '$($p.recommended)', but the options are $($letters -join ', ').")
    }
}

# Problem IDs: each problem gets a stable "id" (letters, digits, '.', '_',
# '-'). The page shows it, the reply names it, and saved choices are keyed
# by it. A missing id is made from the title; ids must be unique.
function ConvertTo-Slug([string]$Text) {
    $slug = ($Text.ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-')
    $slug = $slug -replace '^(the|a|an)-', ''
    if ($slug.Length -gt 24) {
        $cut = $slug.Substring(0, 24)
        $at = $cut.LastIndexOf('-')
        $slug = if ($at -gt 8) { $cut.Substring(0, $at) } else { $cut.TrimEnd('-') }
    }
    if (-not $slug) { $slug = 'problem' }
    return $slug
}
$usedIds = @{}
$n = 0
foreach ($p in @($data.problems)) {
    $n++
    if ($p.PSObject.Properties['id'] -and "$($p.id)") {
        $id = "$($p.id)"
        if ($id -notmatch '^[A-Za-z0-9._-]{1,60}$') {
            $errors.Add("Problem ${n}: ""id"" '$id' may hold only letters, digits, '.', '_' and '-' (60 at most).")
        }
        if ($usedIds.ContainsKey($id.ToLowerInvariant())) {
            $errors.Add("Problem ${n}: ""id"" '$id' is already used by problem $($usedIds[$id.ToLowerInvariant()]).")
        }
        $usedIds[$id.ToLowerInvariant()] = $n
    }
}
$n = 0
foreach ($p in @($data.problems)) {
    $n++
    if ($p.PSObject.Properties['id'] -and "$($p.id)") { continue }
    $base = ConvertTo-Slug "$($p.title)"
    $id = $base
    $k = 2
    while ($usedIds.ContainsKey($id)) { $id = "$base-$k"; $k++ }
    $usedIds[$id] = $n
    $p | Add-Member -NotePropertyName id -NotePropertyValue $id -Force
}

if ($errors.Count -gt 0) {
    throw ("The JSON file '$jsonPath' has errors:`n - " + ($errors -join "`n - "))
}

# Page id: the key for saved choices. Use "id" from the JSON, else the title
# plus the problem ids, so a re-render of the same list keeps the choices.
if ($data.PSObject.Properties['id'] -and "$($data.id)") {
    $pageId = "$($data.id)"
} else {
    $seed = "$($data.title)|" + ((@($data.problems) | ForEach-Object { $_.id }) -join '|')
    $sha = [System.Security.Cryptography.SHA1]::Create()
    $hash = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($seed))
    $pageId = (ConvertTo-Slug "$($data.title)") + '-' + (($hash[0..3] | ForEach-Object { $_.ToString('x2') }) -join '')
}

# Images: a problem and an option can each hold "images": a list of
# { "src": "...", "caption": "..." } objects, or plain "src" strings.
# A local file (absolute, or relative to the JSON file) is embedded as a
# data: URI, so the HTML stays one self-contained file. An http(s): or
# data: src is kept as it is.
$jsonDir = Split-Path -Parent $jsonPath
$mimeTypes = @{
    '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'
    '.gif' = 'image/gif'; '.webp' = 'image/webp'; '.svg' = 'image/svg+xml'
}
$maxImageBytes = 8MB

function ConvertTo-EmbeddedImages {
    param($Images, [string]$Where)
    $result = @()
    foreach ($img in @($Images)) {
        if ($null -eq $img) { continue }
        if ($img -is [string]) { $img = [pscustomobject]@{ src = $img } }
        $src = "$($img.src)"
        if (-not $src) { $errors.Add("${Where}: an image has no ""src""."); continue }
        if ($src -notmatch '^(https?:|data:)') {
            $path = if ([System.IO.Path]::IsPathRooted($src)) { $src } else { Join-Path $jsonDir $src }
            if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
                $errors.Add("${Where}: image file '$src' does not exist."); continue
            }
            $ext = [System.IO.Path]::GetExtension($path).ToLowerInvariant()
            if (-not $mimeTypes.ContainsKey($ext)) {
                $errors.Add("${Where}: image '$src' has type '$ext'; use png, jpg, gif, webp or svg."); continue
            }
            $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $path).Path)
            if ($bytes.Length -gt $maxImageBytes) {
                $errors.Add("${Where}: image '$src' is larger than 8 MB."); continue
            }
            $src = "data:$($mimeTypes[$ext]);base64," + [Convert]::ToBase64String($bytes)
        }
        $result += [pscustomobject]@{ src = $src; caption = "$($img.caption)" }
    }
    return , $result
}

$n = 0
foreach ($p in @($data.problems)) {
    $n++
    if ($p.PSObject.Properties['images']) {
        $p.images = ConvertTo-EmbeddedImages $p.images "Problem $n"
    }
    $i = 0
    foreach ($o in @($p.options)) {
        $i++
        if ($o.PSObject.Properties['images']) {
            $o.images = ConvertTo-EmbeddedImages $o.images "Problem $n, option $i"
        }
    }
}
if ($errors.Count -gt 0) {
    throw ("The JSON file '$jsonPath' has image errors:`n - " + ($errors -join "`n - "))
}

# Re-serialise compactly and make it safe inside a <script> element.
$safe = ($data | ConvertTo-Json -Depth 20 -Compress)
$safe = $safe.Replace('</', '<\/').Replace('<0021--', '<\!--')

# Build the page as plain HTML. The page then reads correctly with scripts
# off (a static preview, an email client); the template script only adds
# choosing, the reply bar and the image viewer.
function ConvertTo-HtmlText([string]$Text) {
    return [System.Net.WebUtility]::HtmlEncode($Text)
}

# Encodes the text; `backtick` spans become <code>.
function ConvertTo-RichHtml([string]$Text) {
    $sb = New-Object System.Text.StringBuilder
    foreach ($part in [regex]::Split("$Text", '(`[^`]+`)')) {
        if ($part.Length -gt 1 -and $part.StartsWith('`') -and $part.EndsWith('`')) {
            [void]$sb.Append('<code>').Append((ConvertTo-HtmlText $part.Substring(1, $part.Length - 2))).Append('</code>')
        } elseif ($part) {
            [void]$sb.Append((ConvertTo-HtmlText $part))
        }
    }
    return $sb.ToString()
}

function ConvertTo-ImagesHtml($Images) {
    $list = @($Images | Where-Object { $_ -and "$($_.src)" -match '^(data:image/|https?:)' })
    if ($list.Count -eq 0) { return '' }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('<div class="images">')
    foreach ($img in $list) {
        $cap = "$($img.caption)"
        [void]$sb.Append('<figure><img loading="lazy" src="').Append((ConvertTo-HtmlText $img.src)).Append('" alt="').Append((ConvertTo-HtmlText $cap)).Append('">')
        if ($cap) { [void]$sb.Append('<figcaption>').Append((ConvertTo-RichHtml $cap)).Append('</figcaption>') }
        [void]$sb.Append('</figure>')
    }
    [void]$sb.Append('</div>')
    return $sb.ToString()
}

$title = if ($data.title) { "$($data.title)" } else { 'Problem options' }
$problemList = @($data.problems)

$header = New-Object System.Text.StringBuilder
if ($data.context) { [void]$header.Append('<p>').Append((ConvertTo-RichHtml $data.context)).Append('</p>') }
$meta = "$($problemList.Count) problem" + $(if ($problemList.Count -eq 1) { '' } else { 's' })
if ($data.generated) { $meta += " &middot; " + (ConvertTo-HtmlText $data.generated) }
[void]$header.Append('<div class="meta">').Append($meta).Append('</div>')

$cards = New-Object System.Text.StringBuilder
for ($pi = 0; $pi -lt $problemList.Count; $pi++) {
    $p = $problemList[$pi]
    $rec = "$($p.recommended)".ToUpper()
    [void]$cards.Append('<section class="problem" id="').Append((ConvertTo-HtmlText "p-$($p.id)")).Append('" data-id="').Append((ConvertTo-HtmlText $p.id)).Append('" data-recommended="').Append((ConvertTo-HtmlText $rec)).Append('">')
    [void]$cards.Append('<div class="problem-head"><div class="num">').Append($pi + 1).Append('</div><div class="problem-text">')
    [void]$cards.Append('<div class="pid">ID ').Append((ConvertTo-HtmlText $p.id)).Append('</div>')
    [void]$cards.Append('<h2 class="problem-title">').Append((ConvertTo-RichHtml $p.title)).Append('</h2>')
    if ($p.detail) { [void]$cards.Append('<p class="problem-detail">').Append((ConvertTo-RichHtml $p.detail)).Append('</p>') }
    $where = @($p.where | Where-Object { $_ })
    if ($where.Count -gt 0) {
        [void]$cards.Append('<div class="where">')
        foreach ($loc in $where) { [void]$cards.Append('<span class="chip">').Append((ConvertTo-HtmlText $loc)).Append('</span>') }
        [void]$cards.Append('</div>')
    }
    [void]$cards.Append((ConvertTo-ImagesHtml $p.images))
    [void]$cards.Append('</div><button class="skip-btn" type="button">Skip</button></div>')
    [void]$cards.Append('<div class="options">')
    $options = @($p.options)
    for ($oi = 0; $oi -lt $options.Count; $oi++) {
        $o = $options[$oi]
        $letter = Get-OptionLetter $o $oi
        $cls = if ($letter -eq $rec) { 'option rec' } else { 'option' }
        [void]$cards.Append('<button type="button" class="').Append($cls).Append('" data-letter="').Append((ConvertTo-HtmlText $letter)).Append('">')
        [void]$cards.Append('<span class="letter">').Append((ConvertTo-HtmlText $letter)).Append('</span>')
        if ($letter -eq $rec) { [void]$cards.Append('<span class="badge">Recommended</span>') }
        [void]$cards.Append('<span class="action">').Append((ConvertTo-RichHtml $o.action)).Append('</span>')
        if ($o.tradeoff) { [void]$cards.Append('<span class="tradeoff">').Append((ConvertTo-RichHtml $o.tradeoff)).Append('</span>') }
        [void]$cards.Append((ConvertTo-ImagesHtml $o.images))
        [void]$cards.Append('</button>')
    }
    $otherId = ConvertTo-HtmlText "other-$($p.id)"
    [void]$cards.Append('<div class="other-row"><span class="letter">&#9998;</span>')
    [void]$cards.Append('<label class="other-label" for="').Append($otherId).Append('">Other, or a note</label>')
    [void]$cards.Append('<textarea class="other-text" id="').Append($otherId).Append('" rows="1" placeholder="Type your own option. If you also chose an option above, this is a note on it."></textarea></div>')
    [void]$cards.Append('</div></section>').Append("`n")
}

$template = [System.IO.File]::ReadAllText($templatePath, [System.Text.Encoding]::UTF8)
foreach ($slot in @($placeholder, '<!--__PAGE_ID__-->', '<!--__TITLE__-->', '<!--__HEADER__-->', '<!--__PROBLEMS__-->')) {
    if (-not $template.Contains($slot)) {
        throw "The template '$templatePath' has no '$slot' placeholder."
    }
}
$html = $template.Replace('<!--__PAGE_ID__-->', (ConvertTo-HtmlText $pageId)).
    Replace('<!--__TITLE__-->', (ConvertTo-HtmlText $title)).
    Replace('<!--__HEADER__-->', $header.ToString()).
    Replace('<!--__PROBLEMS__-->', $cards.ToString()).
    Replace($placeholder, $safe)

if (-not $Out) {
    $Out = [System.IO.Path]::ChangeExtension($jsonPath, '.html')
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($Out, $html, $utf8NoBom)
$outPath = (Resolve-Path -LiteralPath $Out).Path
Write-Output $outPath

if (-not $NoOpen) {
    Start-Process $outPath
}
