param([string]$Dir)
Add-Type -AssemblyName System.Drawing

$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$limit = 270000
$plans = @(
  @{ W = 960; Q = 85 }, @{ W = 960; Q = 78 }, @{ W = 960; Q = 70 },
  @{ W = 880; Q = 78 }, @{ W = 800; Q = 80 }, @{ W = 720; Q = 82 }, @{ W = 640; Q = 82 }
)

Get-ChildItem -Path $Dir -Filter *.jpg | ForEach-Object {
  $src = $_.FullName
  $img = [System.Drawing.Image]::FromFile($src)
  $origW = $img.Width; $origH = $img.Height
  $done = $false
  foreach ($p in $plans) {
    if ($p.W -gt $origW) { $w = $origW } else { $w = $p.W }
    $h = [int][Math]::Round($origH * $w / $origW)
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($img, 0, 0, $w, $h)
    $g.Dispose()
    $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$p.Q)
    $tmp = $src + '.tmp.jpg'
    $bmp.Save($tmp, $codec, $ep)
    $bmp.Dispose()
    $size = (Get-Item $tmp).Length
    if ($size -le $limit) {
      $img.Dispose()
      Remove-Item $src -Force
      Move-Item $tmp $src
      "{0} -> {1}x{2} q{3} {4}KB" -f $_.Name, $w, $h, $p.Q, [int]($size/1KB)
      $done = $true
      break
    }
    Remove-Item $tmp -Force
  }
  if (-not $done) {
    $img.Dispose()
    "!! {0} 无法压到 120KB 以内" -f $_.Name
  }
}
