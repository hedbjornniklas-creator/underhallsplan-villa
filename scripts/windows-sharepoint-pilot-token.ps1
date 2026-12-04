param(
  [Parameter(Mandatory)][guid]$TenantId,
  [Parameter(Mandatory)][guid]$ClientId,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{40}$')][string]$Thumbprint
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Base64Url([byte[]]$Bytes) {
  [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}
function EncodeJson($Value) {
  Base64Url ([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $Value -Compress)))
}

try {
  $stage = 'certificate'
  $store = [Security.Cryptography.X509Certificates.X509Store]::new('My', 'CurrentUser')
  try {
    $store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
    $matches = $store.Certificates.Find('FindByThumbprint', $Thumbprint, $false)
    if ($matches.Count -ne 1) { throw 'Pilot certificate not found' }
    $cert = $matches[0]
  } finally { $store.Dispose() }
  if ($cert.Subject -ne 'CN=Gizmo filpilot' -or $cert.NotAfter -le (Get-Date) -or $cert.NotAfter -gt (Get-Date).AddDays(7)) { throw 'Unexpected pilot certificate' }
  $rsa = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    if ($rsa -isnot [Security.Cryptography.RSACng] -or $rsa.Key.IsMachineKey -or $rsa.Key.ExportPolicy -ne [Security.Cryptography.CngExportPolicies]::None) { throw 'Unexpected pilot key policy' }
    $endpoint = "https://login.microsoftonline.com/$TenantId/oauth2/v2.0/token"
    $stage = 'signature'
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $header = EncodeJson @{ alg = 'PS256'; typ = 'JWT'; 'x5t#S256' = (Base64Url ($sha.ComputeHash($cert.RawData))) }
    $claims = EncodeJson @{ aud = $endpoint; iss = "$ClientId"; sub = "$ClientId"; jti = [guid]::NewGuid().ToString(); nbf = $now - 15; iat = $now; exp = $now + 180 }
    $unsigned = "$header.$claims"
    $signature = $rsa.SignData([Text.Encoding]::ASCII.GetBytes($unsigned), [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pss)
    $assertion = "$unsigned.$(Base64Url $signature)"
  } finally { $sha.Dispose(); if ($rsa) { $rsa.Dispose() } }
  $stage = 'token-exchange'
  $result = Invoke-RestMethod -Uri $endpoint -Method Post -ContentType 'application/x-www-form-urlencoded' -MaximumRedirection 0 -TimeoutSec 20 -Body @{
    client_id = "$ClientId"; scope = 'https://graph.microsoft.com/.default'; grant_type = 'client_credentials'
    client_assertion_type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'; client_assertion = $assertion
  }
  if ($result.token_type -ne 'Bearer' -or !$result.access_token) { throw 'Unexpected token response' }
  # Stdout goes only to the loopback server's private child-process pipe.
  @{ token = $result.access_token; expiresIn = $result.expires_in } | ConvertTo-Json -Compress
} catch {
  $code = [regex]::Match([string]$_.ErrorDetails.Message, 'AADSTS[0-9]{4,8}').Value
  [Console]::Error.WriteLine("Pilot certificate authentication failed: $stage ($($_.Exception.GetType().Name)). $code")
  exit 1
}
